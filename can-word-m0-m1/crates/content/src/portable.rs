use crate::{
    store::{begin, keys, load_node, verify_connection, DB, SCHEMA_VERSION},
    BlobId, ChunkSize, Error, Result, Store,
};
use rusqlite::{
    params_from_iter,
    types::{Value, ValueRef},
    Connection,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs::{self, File},
    io::{BufRead, BufReader, BufWriter, Read, Write},
    path::Path,
};
use tempfile::{NamedTempFile, TempDir};
use uuid::Uuid;

const FORMAT: &str = "can.workspace/v1";
const MAX_LINE: u64 = 64 * 1024 * 1024;

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct PackReport {
    pub workspace: Uuid,
    pub records: u64,
    pub digest: String,
    pub bytes: u64,
    pub external_sources: usize,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct GcPreview {
    pub retained_versions: usize,
    pub orphan_nodes: Vec<String>,
    pub orphan_blobs: Vec<String>,
    pub orphan_attachment_blobs: Vec<String>,
    pub reclaimable_object_bytes: u64,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    format: String,
    sqlite_schema: u32,
    workspace: Uuid,
    chunk_size: u32,
    external_sources: Vec<Uuid>,
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
enum Entry {
    Manifest { workspace: Manifest },
    Row { table: String, fields: Vec<Cell> },
    End { records: u64, blake3: String },
}

#[derive(Deserialize, Serialize)]
#[serde(untagged)]
enum Cell {
    Null,
    Integer(i64),
    Bytes { hex: String },
    Text(String),
}

struct Table {
    name: &'static str,
    columns: &'static str,
    order: &'static str,
}

const TABLES: &[Table] = &[
    Table { name: "blobs", columns: "hash,bytes,size,codec", order: "hash" },
    Table { name: "nodes", columns: "hash,encoding", order: "hash" },
    Table { name: "revisions", columns: "seq,id,parent,root", order: "seq" },
    Table { name: "branches", columns: "name,head", order: "name" },
    Table { name: "checkpoints", columns: "name,revision", order: "name" },
    Table { name: "branch_keys", columns: "id,name", order: "id" },
    Table { name: "changes", columns: "revision,start,end,inserted,destination", order: "revision" },
    Table { name: "sources", columns: "id,kind,label,fingerprint,parent_revision,start,end", order: "id" },
    Table { name: "origins", columns: "occurrence,source,revision", order: "occurrence" },
    Table { name: "links", columns: "id,name,mode,revision,occurrence,start,end,branch,source,fingerprint,exact,prefix,suffix", order: "id" },
    Table { name: "embeds", columns: "revision,slot,position,ordinal,link,status,source_revision,source_start,source_end,external_hash,external_text,external_quote_hash", order: "revision,slot" },
    Table { name: "relations", columns: "id,subject,predicate,object,context,author,evidence,previous", order: "id" },
    Table { name: "managed_documents", columns: "occurrence,initial_revision,format,original_name,layout", order: "occurrence" },
    Table { name: "asset_versions", columns: "revision", order: "revision" },
    Table { name: "attachment_blobs", columns: "hash,bytes", order: "hash" },
    Table { name: "revision_files", columns: "revision,role,path,hash,size", order: "revision,role,path" },
    Table { name: "file_chunks", columns: "revision,role,path,ordinal,blob", order: "revision,role,path,ordinal" },
    Table { name: "mapped_objects", columns: "id,kind,link,writable", order: "id" },
    Table { name: "form_layouts", columns: "branch,version,revision,items", order: "branch,version" },
    Table { name: "sheet_layouts", columns: "branch,version,revision,items", order: "branch,version" },
];

impl Store {
    /// Writes a consistent, checksummed authority-only snapshot without replacing an existing file.
    pub fn pack(&self, output: &Path) -> Result<PackReport> {
        if fs::symlink_metadata(output).is_ok() {
            return Err(Error::Input("pack output already exists".into()));
        }
        let mut file = NamedTempFile::new_in(parent(output))?;
        let mut writer = BufWriter::new(file.as_file_mut());
        let mut hasher = blake3::Hasher::new();
        let mut records = 0;
        let tx = self.connection.unchecked_transaction()?;
        verify_connection(&tx, self.workspace)?;
        let external_sources = external_ids(&tx)?;
        let external_count = external_sources.len();
        let manifest = Manifest {
            format: FORMAT.into(),
            sqlite_schema: SCHEMA_VERSION,
            workspace: self.workspace,
            chunk_size: self.chunks as u32,
            external_sources,
        };
        write_line(
            &mut writer,
            &Entry::Manifest {
                workspace: manifest,
            },
            Some(&mut hasher),
        )?;
        for table in TABLES {
            let mut select = tx.prepare(&format!(
                "SELECT {} FROM {} ORDER BY {}",
                table.columns, table.name, table.order
            ))?;
            let count = select.column_count();
            let mut rows = select.query([])?;
            while let Some(row) = rows.next()? {
                let fields = (0..count)
                    .map(|i| Cell::from_sql(row.get_ref(i)?))
                    .collect::<Result<Vec<_>>>()?;
                write_line(
                    &mut writer,
                    &Entry::Row {
                        table: table.name.into(),
                        fields,
                    },
                    Some(&mut hasher),
                )?;
                records += 1;
            }
        }
        let digest = hasher.finalize().to_hex().to_string();
        write_line(
            &mut writer,
            &Entry::End {
                records,
                blake3: digest.clone(),
            },
            None,
        )?;
        writer.flush()?;
        drop(writer);
        drop(tx);
        file.as_file().sync_all()?;
        let bytes = file.as_file().metadata()?.len();
        file.persist_noclobber(output).map_err(|error| {
            if error.error.kind() == std::io::ErrorKind::AlreadyExists {
                Error::Input("pack output already exists".into())
            } else {
                error.error.into()
            }
        })?;
        Ok(PackReport {
            workspace: self.workspace,
            records,
            digest,
            bytes,
            external_sources: external_count,
        })
    }

    /// Verifies an archive without granting its external sources any filesystem permissions.
    pub fn verify_pack(input: &Path) -> Result<PackReport> {
        let staging = TempDir::new()?;
        import_pack(input, &staging.path().join("workspace"))
    }

    /// Restores a checked archive into a new or empty directory. The database is published atomically.
    pub fn restore(input: &Path, output: &Path) -> Result<PackReport> {
        check_empty(output)?;
        let temporary = TempDir::new_in(parent(output))?;
        let stage = temporary.path().join("workspace");
        let report = import_pack(input, &stage)?;
        check_empty(output)?;
        match crate::store::create_workspace_dir(output) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => check_empty(output)?,
            Err(error) => return Err(error.into()),
        }
        // A same-filesystem hard link publishes the complete database without clobbering a competing writer.
        fs::hard_link(stage.join(DB), output.join(DB)).map_err(|error| {
            if error.kind() == std::io::ErrorKind::AlreadyExists {
                Error::Input("restore output already contains a workspace".into())
            } else {
                error.into()
            }
        })?;
        Ok(report)
    }

    pub fn gc_preview(&self) -> Result<GcPreview> {
        let tx = self.connection.unchecked_transaction()?;
        let roots = keys::<32>(&tx, "SELECT DISTINCT root FROM revisions")?;
        let retained_versions =
            tx.query_row("SELECT count(*) FROM revisions", [], |r| r.get::<_, i64>(0))? as usize;
        let mut blobs = HashSet::new();
        for key in &roots {
            blobs.extend(
                load_node(&tx, *key)?
                    .spans
                    .into_iter()
                    .map(|span| span.blob),
            );
        }
        let roots: HashSet<_> = roots.into_iter().collect();
        let mut report = GcPreview {
            retained_versions,
            orphan_nodes: Vec::new(),
            orphan_blobs: Vec::new(),
            orphan_attachment_blobs: Vec::new(),
            reclaimable_object_bytes: 0,
        };
        let mut sql = tx.prepare("SELECT hash,length(encoding) FROM nodes ORDER BY hash")?;
        let rows = sql.query_map([], |r| Ok((r.get::<_, [u8; 32]>(0)?, r.get::<_, i64>(1)?)))?;
        for row in rows {
            let (key, len) = row?;
            if !roots.contains(&key) {
                report.orphan_nodes.push(hex(&key));
                report.reclaimable_object_bytes += len as u64;
            }
        }
        let mut sql = tx.prepare("SELECT hash,size FROM blobs ORDER BY hash")?;
        let rows = sql.query_map([], |r| Ok((r.get::<_, [u8; 32]>(0)?, r.get::<_, i64>(1)?)))?;
        for row in rows {
            let (key, len) = row?;
            if !blobs.contains(&BlobId(key)) {
                report.orphan_blobs.push(hex(&key));
                report.reclaimable_object_bytes += len as u64;
            }
        }
        let mut sql = tx.prepare(
            "SELECT hash,length(bytes) FROM attachment_blobs
             WHERE hash NOT IN (SELECT blob FROM file_chunks) ORDER BY hash",
        )?;
        let rows = sql.query_map([], |r| Ok((r.get::<_, [u8; 32]>(0)?, r.get::<_, i64>(1)?)))?;
        for row in rows {
            let (key, len) = row?;
            report.orphan_attachment_blobs.push(hex(&key));
            report.reclaimable_object_bytes += len as u64;
        }
        Ok(report)
    }
}

fn parent(path: &Path) -> &Path {
    path.parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."))
}

fn check_empty(path: &Path) -> Result<()> {
    match fs::symlink_metadata(path) {
        Ok(m) if m.is_dir() && fs::read_dir(path)?.next().is_none() => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
        _ => Err(Error::Input(
            "restore output must be a new or empty real directory".into(),
        )),
    }
}

fn external_ids(conn: &Connection) -> Result<Vec<Uuid>> {
    Ok(keys::<16>(
        conn,
        "SELECT id FROM sources WHERE kind='external' ORDER BY id",
    )?
    .into_iter()
    .map(Uuid::from_bytes)
    .collect())
}

fn import_pack(input: &Path, stage: &Path) -> Result<PackReport> {
    let file = File::open(input)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() {
        return Err(Error::Input("pack input must be a regular file".into()));
    }
    let mut reader = BufReader::new(file);
    let mut line = Vec::new();
    let mut digest = blake3::Hasher::new();
    let Entry::Manifest { workspace } = read_line(&mut reader, &mut line)? else {
        return Err(Error::Corrupt("pack must start with its manifest".into()));
    };
    if workspace.format != FORMAT || !matches!(workspace.sqlite_schema, 2..=SCHEMA_VERSION) {
        return Err(Error::Unsupported(
            "unsupported CAN CONTENT pack version".into(),
        ));
    }
    let chunks = ChunkSize::try_from(workspace.chunk_size)?;
    digest.update(&line);
    let mut store = Store::init_with_chunk_size(stage, chunks)?;
    let tx = begin(&mut store.connection)?;
    tx.pragma_update(None, "defer_foreign_keys", true)?;
    tx.execute(
        "UPDATE workspace SET id=?1 WHERE singleton=1",
        [workspace.workspace.as_bytes()],
    )?;
    let mut records = 0;
    let expected = loop {
        match read_line(&mut reader, &mut line)? {
            Entry::Row { table, fields } => {
                restore_row(&tx, &table, fields, workspace.sqlite_schema)?;
                digest.update(&line);
                records += 1;
            }
            Entry::End {
                records: count,
                blake3,
            } if records == count => break blake3,
            _ => {
                return Err(Error::Corrupt(
                    "invalid pack manifest, row count or trailer".into(),
                ))
            }
        }
    };
    let actual = digest.finalize().to_hex().to_string();
    if expected != actual || !reader.fill_buf()?.is_empty() {
        return Err(Error::Corrupt(
            "pack hash mismatch or unexpected trailing data".into(),
        ));
    }
    if workspace.external_sources != external_ids(&tx)? {
        return Err(Error::Corrupt(
            "pack external dependency manifest mismatch".into(),
        ));
    }
    verify_connection(&tx, workspace.workspace)?;
    tx.commit()?;
    let busy: i64 = store
        .connection
        .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| r.get(0))?;
    if busy != 0 {
        return Err(Error::Corrupt(
            "staged backup could not be checkpointed".into(),
        ));
    }
    drop(store);
    // Windows returns access denied when flushing a read-only handle.
    fs::OpenOptions::new()
        .write(true)
        .open(stage.join(DB))?
        .sync_all()?;
    Ok(PackReport {
        workspace: workspace.workspace,
        records,
        digest: actual,
        bytes: metadata.len(),
        external_sources: workspace.external_sources.len(),
    })
}

fn restore_row(conn: &Connection, name: &str, fields: Vec<Cell>, schema: u32) -> Result<()> {
    let introduced = match name {
        "form_layouts" => 5,
        "sheet_layouts" => 6,
        "mapped_objects" => 4,
        "managed_documents" | "asset_versions" | "attachment_blobs" | "revision_files"
        | "file_chunks" => 3,
        _ => 2,
    };
    if schema < introduced {
        return Err(Error::Corrupt(format!(
            "table {name} is not valid for schema {schema}"
        )));
    }
    let table = TABLES
        .iter()
        .find(|table| table.name == name)
        .ok_or_else(|| Error::Corrupt(format!("unrecognized pack record table: {name}")))?;
    if table.columns.split(',').count() != fields.len() {
        return Err(Error::Corrupt(format!("invalid field count for {name}")));
    }
    let placeholders = vec!["?"; fields.len()].join(",");
    let values = fields
        .into_iter()
        .map(Cell::into_sql)
        .collect::<Result<Vec<_>>>()?;
    conn.prepare(&format!(
        "INSERT INTO {} ({}) VALUES ({placeholders})",
        table.name, table.columns
    ))?
    .execute(params_from_iter(values))?;
    Ok(())
}

fn read_line(reader: &mut impl BufRead, line: &mut Vec<u8>) -> Result<Entry> {
    line.clear();
    reader.take(MAX_LINE + 1).read_until(b'\n', line)?;
    if line.is_empty() || line.len() as u64 > MAX_LINE || line.last() != Some(&b'\n') {
        return Err(Error::Corrupt(
            "missing, truncated or oversized pack record".into(),
        ));
    }
    serde_json::from_slice(line).map_err(|e| Error::Corrupt(format!("invalid pack JSON: {e}")))
}

fn write_line(
    out: &mut impl Write,
    entry: &Entry,
    digest: Option<&mut blake3::Hasher>,
) -> Result<()> {
    let mut bytes = serde_json::to_vec(entry)
        .map_err(|e| Error::Input(format!("cannot encode pack record: {e}")))?;
    bytes.push(b'\n');
    if bytes.len() as u64 > MAX_LINE {
        return Err(Error::Unsupported(
            "encoded pack record exceeds 64 MiB".into(),
        ));
    }
    out.write_all(&bytes)?;
    if let Some(digest) = digest {
        digest.update(&bytes);
    }
    Ok(())
}

impl Cell {
    fn from_sql(value: ValueRef<'_>) -> Result<Self> {
        Ok(match value {
            ValueRef::Null => Self::Null,
            ValueRef::Integer(v) => Self::Integer(v),
            ValueRef::Blob(v) => Self::Bytes { hex: hex(v) },
            ValueRef::Text(v) => Self::Text(
                std::str::from_utf8(v)
                    .map_err(|_| Error::Corrupt("invalid TEXT in authority database".into()))?
                    .into(),
            ),
            ValueRef::Real(_) => {
                return Err(Error::Corrupt(
                    "unexpected number type in authority database".into(),
                ))
            }
        })
    }

    fn into_sql(self) -> Result<Value> {
        Ok(match self {
            Self::Null => Value::Null,
            Self::Integer(v) => Value::Integer(v),
            Self::Text(v) => Value::Text(v),
            Self::Bytes { hex } => Value::Blob(unhex(&hex)?),
        })
    }
}

fn hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8] = b"0123456789abcdef";
    let mut encoded = String::with_capacity(bytes.len() * 2);
    for &byte in bytes {
        encoded.push(DIGITS[(byte >> 4) as usize] as char);
        encoded.push(DIGITS[(byte & 15) as usize] as char);
    }
    encoded
}

fn unhex(text: &str) -> Result<Vec<u8>> {
    let mut chunks = text.as_bytes().chunks_exact(2);
    let digit = |v| match v {
        b'0'..=b'9' => Ok(v - b'0'),
        b'a'..=b'f' => Ok(v - b'a' + 10),
        _ => Err(Error::Corrupt("invalid hexadecimal pack object".into())),
    };
    let bytes = chunks
        .by_ref()
        .map(|p| Ok(digit(p[0])? * 16 + digit(p[1])?))
        .collect::<Result<_>>()?;
    if !chunks.remainder().is_empty() {
        return Err(Error::Corrupt("odd-length hexadecimal pack object".into()));
    }
    Ok(bytes)
}
