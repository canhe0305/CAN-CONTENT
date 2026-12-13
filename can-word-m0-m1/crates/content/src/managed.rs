//! Native version ownership and lossless legacy attachments. Office decoding stays in the adapter.
use crate::{
    diff,
    edit::Change,
    embeds::freeze,
    sources,
    store::{
        begin, check_head, create_workspace_dir, id, insert_branch, revision_row, save, set_head,
        snapshot, validate_name,
    },
    EditPlan, Error, OccurrenceId, Result, Revision, RevisionId, Store,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeSet,
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
};
use uuid::Uuid;

pub const MAX_ATTACHMENT_BYTES: usize = 64 * 1024 * 1024;
pub const MAX_CAPTURE_BYTES: usize = 256 * 1024 * 1024;
const CHUNK: usize = 65_536;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum DocumentFormat {
    Markdown,
    Docx,
    LegacyProject,
}

impl DocumentFormat {
    fn name(self) -> &'static str {
        match self {
            Self::Markdown => "markdown",
            Self::Docx => "docx",
            Self::LegacyProject => "legacy-project",
        }
    }
}

#[derive(Clone, Debug)]
pub struct Artifact {
    pub path: String,
    pub bytes: Vec<u8>,
}

pub struct Migration {
    pub format: DocumentFormat,
    pub original_name: String,
    pub text: String,
    pub layout: Option<serde_json::Value>,
    pub originals: Vec<Artifact>,
    pub assets: Vec<Artifact>,
}

#[derive(Clone, Debug, Serialize)]
pub struct ManagedDocument {
    pub format: DocumentFormat,
    pub original_name: String,
    pub initial_revision: RevisionId,
    pub layout: Option<serde_json::Value>,
}

#[derive(Debug, Serialize)]
pub struct Checkout {
    pub revision: Revision,
    pub markdown_path: PathBuf,
    pub assets: usize,
    pub managed: Option<ManagedDocument>,
}

impl Store {
    pub fn migrate_document(&mut self, branch: &str, migration: Migration) -> Result<Revision> {
        validate_name(branch)?;
        validate_files(&migration.originals)?;
        validate_files(&migration.assets)?;
        if migration.originals.is_empty() || migration.original_name.is_empty() {
            return Err(Error::Input(
                "migration requires an original snapshot".into(),
            ));
        }
        if migration.text.len() > 16 * 1024 * 1024 {
            return Err(Error::Input("document text exceeds 16 MiB".into()));
        }
        let tx = begin(&mut self.connection)?;
        let occurrence = OccurrenceId(Uuid::new_v4());
        let plan = EditPlan::from_text(&migration.text, self.chunks);
        let revision = save(&tx, occurrence, None, plan, &mut |_| Ok(()))?;
        sources::record_import(
            &tx,
            &revision,
            &migration.text,
            Some(&migration.original_name),
        )?;
        let layout = migration.layout.map(|value| value.to_string());
        tx.execute(
            "INSERT INTO managed_documents VALUES (?1,?2,?3,?4,?5)",
            params![
                occurrence.0.as_bytes(),
                revision.id.0.as_bytes(),
                migration.format.name(),
                migration.original_name,
                layout
            ],
        )?;
        write_files(&tx, revision.id, "original", &migration.originals)?;
        write_assets(&tx, revision.id, &migration.assets)?;
        insert_branch(&tx, branch, revision.id)?;
        tx.commit()?;
        Ok(revision)
    }

    /// Save a rich editor's Markdown and optional complete asset manifest with the same CAS as text edits.
    pub fn commit_projection(
        &mut self,
        branch: &str,
        expected: RevisionId,
        text: &str,
        assets: Option<&[Artifact]>,
    ) -> Result<Revision> {
        if text.len() > 16 * 1024 * 1024 {
            return Err(Error::Input("document text exceeds 16 MiB".into()));
        }
        if let Some(files) = assets {
            validate_files(files)?;
        }
        let tx = begin(&mut self.connection)?;
        check_head(&tx, branch, expected)?;
        let current = snapshot(&tx, expected)?;
        let patch = diff(current.text(), text);
        let assets = match assets {
            Some(files) if manifest(files) != inherited_manifest(&tx, expected)? => Some(files),
            _ => None,
        };
        if patch.is_none() && assets.is_none() {
            return Ok(current.revision);
        }
        let plan = match &patch {
            Some(patch) => current.plan_edit(patch, self.chunks)?,
            None => EditPlan {
                spans: current.spans().to_vec(),
                new_blobs: Vec::new(),
            },
        };
        let next = save(
            &tx,
            current.revision.occurrence,
            Some(expected),
            plan,
            &mut |_| Ok(()),
        )?;
        let change = patch.as_ref().map(Change::replace);
        if let Some(change) = change {
            change.record(&tx, next.id)?;
        }
        if let Some(files) = assets {
            write_assets(&tx, next.id, files)?;
        }
        freeze(&tx, self.workspace, expected, next.id, change, None)?;
        set_head(&tx, branch, next.id)?;
        tx.commit()?;
        Ok(next)
    }

    pub fn managed_document(&self, revision: RevisionId) -> Result<Option<ManagedDocument>> {
        let (_, root) = revision_row(&self.connection, revision)?;
        let occurrence = crate::store::load_node(&self.connection, root)?.occurrence;
        lookup(&self.connection, occurrence)
    }

    pub fn original_files(&self, revision: RevisionId) -> Result<Vec<Artifact>> {
        let managed = self
            .managed_document(revision)?
            .ok_or_else(|| Error::Input("this occurrence has no migrated original".into()))?;
        read_files(&self.connection, managed.initial_revision, "original")
    }

    pub fn projection_assets(&self, revision: RevisionId) -> Result<Vec<Artifact>> {
        match assets_revision(&self.connection, revision)? {
            Some(version) => read_files(&self.connection, version, "asset"),
            None => Ok(Vec::new()),
        }
    }

    /// Materialize a disposable projection. The staging copy has no authority over the revision.
    pub fn checkout(&self, revision: RevisionId, destination: &Path) -> Result<Checkout> {
        let view = self.read(revision)?;
        let managed = self.managed_document(revision)?;
        let mut files = self.projection_assets(revision)?;
        let assets = files.len();
        files.push(Artifact {
            path: "document.md".into(),
            bytes: view.text().as_bytes().to_vec(),
        });
        if let Some(info) = &managed {
            let template = match info.format {
                DocumentFormat::Docx => Some(info.original_name.as_str()),
                DocumentFormat::LegacyProject => Some(".can/original.docx"),
                DocumentFormat::Markdown => None,
            };
            if let Some(name) = template {
                if let Some(mut binary) =
                    read_file(&self.connection, info.initial_revision, "original", name)?
                {
                    binary.path = ".can/original.docx".into();
                    files.push(binary);
                }
            }
        }
        publish_files(destination, &files)?;
        Ok(Checkout {
            revision: view.revision,
            markdown_path: destination.join("document.md"),
            assets,
            managed,
        })
    }

    /// Reproduce the exact pre-migration file or project in a new directory.
    pub fn rollback(&self, revision: RevisionId, destination: &Path) -> Result<usize> {
        let files = self.original_files(revision)?;
        publish_files(destination, &files)?;
        Ok(files.len())
    }
}

fn lookup(conn: &Connection, occurrence: OccurrenceId) -> Result<Option<ManagedDocument>> {
    let row = conn.query_row(
        "SELECT initial_revision,format,original_name,layout FROM managed_documents WHERE occurrence=?1",
        [occurrence.0.as_bytes()], |row| Ok((id(row.get(0)?), row.get::<_, String>(1)?, row.get(2)?, row.get::<_, Option<String>>(3)?)),
    ).optional()?;
    row.map(|(initial_revision, name, original_name, raw)| {
        let format = match name.as_str() {
            "markdown" => DocumentFormat::Markdown,
            "docx" => DocumentFormat::Docx,
            "legacy-project" => DocumentFormat::LegacyProject,
            _ => return Err(Error::Corrupt("invalid managed document format".into())),
        };
        let layout = raw
            .map(|value| serde_json::from_str(&value))
            .transpose()
            .map_err(|_| Error::Corrupt("invalid managed document layout".into()))?;
        Ok(ManagedDocument {
            format,
            original_name,
            initial_revision,
            layout,
        })
    })
    .transpose()
}

fn assets_revision(conn: &Connection, revision: RevisionId) -> Result<Option<RevisionId>> {
    Ok(conn.query_row(
        "WITH RECURSIVE ancestry(id,seq) AS (
           SELECT id,seq FROM revisions WHERE id=?1
           UNION
           SELECT r.parent,p.seq FROM revisions r JOIN ancestry a ON r.id=a.id JOIN revisions p ON r.parent=p.id
         )
         SELECT a.id FROM ancestry a JOIN asset_versions v ON a.id=v.revision ORDER BY a.seq DESC LIMIT 1",
        [revision.0.as_bytes()], |r| Ok(id(r.get(0)?))
    ).optional()?)
}

type Manifest = Vec<(String, [u8; 32], i64)>;

fn manifest(files: &[Artifact]) -> Manifest {
    let mut items: Vec<_> = files
        .iter()
        .map(|f| {
            (
                f.path.clone(),
                *blake3::hash(&f.bytes).as_bytes(),
                f.bytes.len() as i64,
            )
        })
        .collect();
    items.sort_unstable();
    items
}

fn inherited_manifest(conn: &Connection, revision: RevisionId) -> Result<Manifest> {
    let Some(revision) = assets_revision(conn, revision)? else {
        return Ok(Vec::new());
    };
    let mut sql = conn.prepare("SELECT path,hash,size FROM revision_files WHERE revision=?1 AND role='asset' ORDER BY path")?;
    let rows = sql.query_map([revision.0.as_bytes()], |r| {
        Ok((r.get(0)?, r.get(1)?, r.get(2)?))
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub(crate) fn write_assets(
    conn: &Connection,
    revision: RevisionId,
    files: &[Artifact],
) -> Result<()> {
    if files
        .iter()
        .any(|file| reserved_projection_path(&file.path))
    {
        return Err(Error::Input(
            "projection asset uses a reserved document or template path".into(),
        ));
    }
    conn.execute(
        "INSERT INTO asset_versions VALUES (?1)",
        [revision.0.as_bytes()],
    )?;
    write_files(conn, revision, "asset", files)
}

fn attachment_id(bytes: &[u8]) -> [u8; 32] {
    blake3::derive_key("can.content attachment bytes v1", bytes)
}

fn write_files(
    conn: &Connection,
    revision: RevisionId,
    role: &str,
    files: &[Artifact],
) -> Result<()> {
    let mut put_blob =
        conn.prepare("INSERT INTO attachment_blobs VALUES (?1,?2) ON CONFLICT(hash) DO NOTHING")?;
    let mut get_blob = conn.prepare("SELECT bytes FROM attachment_blobs WHERE hash=?1")?;
    let mut put_file = conn.prepare("INSERT INTO revision_files VALUES (?1,?2,?3,?4,?5)")?;
    let mut put_chunk = conn.prepare("INSERT INTO file_chunks VALUES (?1,?2,?3,?4,?5)")?;
    for file in files {
        let hash = *blake3::hash(&file.bytes).as_bytes();
        put_file.execute(params![
            revision.0.as_bytes(),
            role,
            file.path,
            hash,
            file.bytes.len() as i64
        ])?;
        for (index, bytes) in file.bytes.chunks(CHUNK).enumerate() {
            let key = attachment_id(bytes);
            if put_blob.execute(params![key, bytes])? == 0 {
                let existing: Vec<u8> = get_blob.query_row([key], |r| r.get(0))?;
                if existing != bytes {
                    return Err(Error::Corrupt(
                        "attachment blob collision or corruption".into(),
                    ));
                }
            }
            put_chunk.execute(params![
                revision.0.as_bytes(),
                role,
                file.path,
                index as i64,
                key
            ])?;
        }
    }
    Ok(())
}

fn read_files(conn: &Connection, revision: RevisionId, role: &str) -> Result<Vec<Artifact>> {
    let mut sql = conn
        .prepare("SELECT path FROM revision_files WHERE revision=?1 AND role=?2 ORDER BY path")?;
    let paths = sql.query_map(params![revision.0.as_bytes(), role], |r| {
        r.get::<_, String>(0)
    })?;
    let mut files = Vec::new();
    let mut size = 0usize;
    for path in paths {
        let file = read_file(conn, revision, role, &path?)?
            .ok_or_else(|| Error::Corrupt("missing attachment record".into()))?;
        size += file.bytes.len();
        if size > MAX_CAPTURE_BYTES {
            return Err(Error::Corrupt("attachment bundle exceeds 256 MiB".into()));
        }
        files.push(file);
    }
    Ok(files)
}

fn read_file(
    conn: &Connection,
    revision: RevisionId,
    role: &str,
    path: &str,
) -> Result<Option<Artifact>> {
    validate_path(path)?;
    let record: Option<([u8; 32], i64)> = conn
        .query_row(
            "SELECT hash,size FROM revision_files WHERE revision=?1 AND role=?2 AND path=?3",
            params![revision.0.as_bytes(), role, path],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((hash, size)) = record else {
        return Ok(None);
    };
    let size = usize::try_from(size)
        .ok()
        .filter(|size| *size <= MAX_ATTACHMENT_BYTES)
        .ok_or_else(|| Error::Corrupt("invalid attachment length".into()))?;
    let mut out = Vec::<u8>::with_capacity(size);
    let mut sql = conn.prepare("SELECT c.ordinal,b.hash,b.bytes FROM file_chunks c JOIN attachment_blobs b ON c.blob=b.hash
        WHERE c.revision=?1 AND c.role=?2 AND c.path=?3 ORDER BY ordinal")?;
    let chunks = sql.query_map(params![revision.0.as_bytes(), role, path], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, [u8; 32]>(1)?,
            r.get::<_, Vec<u8>>(2)?,
        ))
    })?;
    for (index, chunk) in chunks.enumerate() {
        let (ordinal, key, bytes) = chunk?;
        let remaining = size - out.len();
        if remaining == 0
            || ordinal != index as i64
            || bytes.len() != remaining.min(CHUNK)
            || attachment_id(&bytes) != key
        {
            return Err(Error::Corrupt(
                "attachment extent length or hash mismatch".into(),
            ));
        }
        out.extend(bytes);
    }
    if out.len() != size || blake3::hash(&out).as_bytes() != &hash {
        return Err(Error::Corrupt(
            "attachment file length or hash mismatch".into(),
        ));
    }
    Ok(Some(Artifact {
        path: path.into(),
        bytes: out,
    }))
}

fn reserved_projection_path(path: &str) -> bool {
    let first = path
        .split('/')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    matches!(first.as_str(), "document.md" | ".can")
}

pub fn validate_path(path: &str) -> Result<()> {
    if path.is_empty()
        || path.len() > 2048
        || path.contains(['\\', ':', '<', '>', '"', '|', '?', '*'])
        || path.chars().any(char::is_control)
        || path.split('/').any(|part| {
            part.is_empty() || part == "." || part == ".." || part.ends_with(['.', ' '])
        })
    {
        return Err(Error::Input(format!(
            "invalid relative attachment path: {path:?}"
        )));
    }
    Ok(())
}

pub(crate) fn validate_files(files: &[Artifact]) -> Result<()> {
    if files.len() > 8192 {
        return Err(Error::Input("too many attachment files".into()));
    }
    let mut names = BTreeSet::new();
    let mut size = 0usize;
    for file in files {
        validate_path(&file.path)?;
        size = size.saturating_add(file.bytes.len());
        if file.bytes.len() > MAX_ATTACHMENT_BYTES || size > MAX_CAPTURE_BYTES {
            return Err(Error::Input(
                "attachment bundle exceeds the file or capture limit".into(),
            ));
        }
        if !names.insert(file.path.to_lowercase()) {
            return Err(Error::Input(format!(
                "duplicate attachment path: {}",
                file.path
            )));
        }
    }
    for name in &names {
        if name
            .match_indices('/')
            .any(|(index, _)| names.contains(&name[..index]))
        {
            return Err(Error::Input(format!(
                "attachment path is also a directory: {name}"
            )));
        }
    }
    Ok(())
}

fn publish_files(destination: &Path, files: &[Artifact]) -> Result<()> {
    validate_files(files)?;
    create_workspace_dir(destination).map_err(|error| {
        if error.kind() == std::io::ErrorKind::AlreadyExists {
            Error::Input("checkout or rollback destination already exists".into())
        } else {
            error.into()
        }
    })?;
    // This is a new export tree. Nothing here is read back by the workspace automatically.
    for file in files {
        let path = destination.join(&file.path);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut output = OpenOptions::new().write(true).create_new(true).open(path)?;
        output.write_all(&file.bytes)?;
        output.sync_all()?;
    }
    Ok(())
}

pub(crate) fn inherit_assets(
    conn: &Connection,
    from: RevisionId,
    target: RevisionId,
) -> Result<()> {
    if let Some(snapshot) = assets_revision(conn, from)? {
        conn.execute(
            "INSERT INTO asset_versions VALUES (?1)",
            [target.0.as_bytes()],
        )?;
        conn.execute(
            "INSERT INTO revision_files SELECT ?1,role,path,hash,size FROM revision_files WHERE revision=?2 AND role='asset'",
            params![target.0.as_bytes(), snapshot.0.as_bytes()],
        )?;
        conn.execute(
            "INSERT INTO file_chunks SELECT ?1,role,path,ordinal,blob FROM file_chunks WHERE revision=?2 AND role='asset'",
            params![target.0.as_bytes(), snapshot.0.as_bytes()],
        )?;
    }
    Ok(())
}

pub(crate) fn verify_artifacts(conn: &Connection) -> Result<()> {
    let invalid: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM managed_documents m JOIN origins o USING(occurrence)
                      WHERE m.initial_revision<>o.revision)
             OR EXISTS(SELECT 1 FROM revision_files f WHERE f.role='original' AND NOT EXISTS
                       (SELECT 1 FROM managed_documents m WHERE m.initial_revision=f.revision))
             OR EXISTS(SELECT 1 FROM revision_files f WHERE f.role='asset' AND NOT EXISTS
                       (SELECT 1 FROM asset_versions a WHERE a.revision=f.revision))
             OR EXISTS(SELECT 1 FROM managed_documents m WHERE NOT EXISTS
                       (SELECT 1 FROM revision_files f WHERE f.revision=m.initial_revision AND f.role='original'))",
        [], |r| r.get(0),
    )?;
    if invalid {
        return Err(Error::Corrupt("invalid managed document provenance".into()));
    }
    let mut sql = conn.prepare("SELECT hash,bytes FROM attachment_blobs")?;
    let rows = sql.query_map([], |r| {
        Ok((r.get::<_, [u8; 32]>(0)?, r.get::<_, Vec<u8>>(1)?))
    })?;
    for row in rows {
        let (key, bytes) = row?;
        if attachment_id(&bytes) != key {
            return Err(Error::Corrupt("invalid attachment blob hash".into()));
        }
    }
    let mut sql = conn.prepare("SELECT revision,role,path FROM revision_files")?;
    let rows = sql.query_map([], |r| {
        Ok((
            id(r.get(0)?),
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
        ))
    })?;
    for row in rows {
        let (revision, role, path) = row?;
        if role == "asset" && reserved_projection_path(&path) {
            return Err(Error::Corrupt("asset escaped its projection root".into()));
        }
        read_file(conn, revision, &role, &path)?;
    }
    Ok(())
}
