use crate::{
    store::{begin, id, keys, load_node, revision_row, snapshot},
    Error, OccurrenceId, Result, Revision, RevisionId, Status, Store,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Read,
    ops::Range,
    path::{Path, PathBuf},
};
use uuid::Uuid;

const MAX_EXTERNAL_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Source {
    pub id: Uuid,
    pub kind: String,
    pub label: String,
    pub fingerprint: Option<String>,
    pub path: Option<String>,
    pub parent_revision: Option<RevisionId>,
    pub start: Option<usize>,
    pub end: Option<usize>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Origin {
    pub occurrence: OccurrenceId,
    pub first_revision: RevisionId,
    pub source: Source,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct RelationDraft {
    pub subject: String,
    pub predicate: String,
    pub object: String,
    #[serde(default)]
    pub context: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub evidence: String,
    pub previous: Option<Uuid>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Relation {
    pub id: Uuid,
    #[serde(flatten)]
    pub record: RelationDraft,
}

#[derive(Debug, Serialize)]
pub struct Backlinks {
    pub references: Vec<String>,
    pub embedded_in: Vec<RevisionId>,
    pub derived_occurrences: Vec<OccurrenceId>,
    pub relations: Vec<Relation>,
}

impl Store {
    pub fn sources(&self) -> Result<Vec<Source>> {
        keys::<16>(
            &self.connection,
            "SELECT id FROM sources ORDER BY kind,label,id",
        )?
        .into_iter()
        .map(|key| source(&self.connection, Uuid::from_bytes(key)))
        .collect()
    }

    pub fn origin(&self, revision: RevisionId) -> Result<Origin> {
        let (_, root) = revision_row(&self.connection, revision)?;
        let occurrence = load_node(&self.connection, root)?.occurrence;
        let (key, first): ([u8; 16], [u8; 16]) = self
            .connection
            .query_row(
                "SELECT source,revision FROM origins WHERE occurrence = ?1",
                [occurrence.0.as_bytes()],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
            .ok_or_else(|| Error::Corrupt("missing origin for occurrence".into()))?;
        Ok(Origin {
            occurrence,
            first_revision: id(first),
            source: source(&self.connection, Uuid::from_bytes(key))?,
        })
    }

    pub fn track_file(&mut self, path: &Path) -> Result<Source> {
        let file = authorize(path)?;
        let key = Uuid::new_v4();
        let tx = begin(&mut self.connection)?;
        let label = file.path.file_name().unwrap_or_default().to_string_lossy();
        tx.execute(
            "INSERT INTO sources (id,kind,label,fingerprint) VALUES (?1,'external',?2,?3)",
            params![key.as_bytes(), label, digest(&file.text)],
        )?;
        bind(&tx, key, &file)?;
        let record = source(&tx, key)?;
        tx.commit()?;
        Ok(record)
    }

    pub fn relocate_source(&mut self, key: Uuid, path: &Path) -> Result<Source> {
        let file = authorize(path)?;
        let tx = begin(&mut self.connection)?;
        if source(&tx, key)?.kind != "external" {
            return Err(Error::Input(
                "only external sources can be relocated".into(),
            ));
        }
        bind(&tx, key, &file)?;
        let record = source(&tx, key)?;
        tx.commit()?;
        Ok(record)
    }

    pub fn add_relation(&mut self, record: RelationDraft) -> Result<Relation> {
        if [&record.subject, &record.predicate, &record.object]
            .iter()
            .any(|v| v.trim().is_empty())
            || [
                &record.subject,
                &record.predicate,
                &record.object,
                &record.context,
                &record.author,
                &record.evidence,
            ]
            .iter()
            .any(|v| v.len() > 16_384)
        {
            return Err(Error::Input(
                "relation requires subject, predicate and object; each field is limited to 16 KiB"
                    .into(),
            ));
        }
        let tx = begin(&mut self.connection)?;
        if let Some(previous) = record.previous {
            let (subject, predicate, has_successor): (String, String, bool) = tx.query_row(
                "SELECT subject,predicate,EXISTS(SELECT 1 FROM relations WHERE previous = ?1) FROM relations WHERE id = ?1",
                [previous.as_bytes()], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            ).optional()?.ok_or_else(|| Error::Input("unknown previous relation".into()))?;
            if has_successor || subject != record.subject || predicate != record.predicate {
                return Err(Error::Input(
                    "supersede the current relation using its original subject and predicate"
                        .into(),
                ));
            }
        }
        let id = Uuid::new_v4();
        tx.execute(
            "INSERT INTO relations VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![
                id.as_bytes(),
                record.subject,
                record.predicate,
                record.object,
                record.context,
                record.author,
                record.evidence,
                record.previous.map(|key| *key.as_bytes())
            ],
        )?;
        tx.commit()?;
        Ok(Relation { id, record })
    }

    pub fn relations(&self, about: Option<&str>) -> Result<Vec<Relation>> {
        relation_list(&self.connection, about)
    }

    /// Reverse lookup by revision, source UUID, or reference URI. Semantic links use the same address string.
    pub fn backlinks(&self, address: &str) -> Result<Backlinks> {
        let conn = &self.connection;
        let key = if let Some(branch) = address.strip_prefix("branch:") {
            Some(*crate::reference::branch_key(conn, branch)?.as_bytes())
        } else {
            address.parse::<Uuid>().ok().map(|uuid| *uuid.as_bytes())
        };
        let reference = crate::reference::address_id(self.workspace, address)?;
        let mut query = conn.prepare(
            "SELECT DISTINCT l.name FROM links l
             WHERE l.id = ?1 OR l.revision = ?2 OR l.source = ?2 OR l.branch = ?2
               OR EXISTS (SELECT 1 FROM embeds e WHERE e.link = l.id AND e.source_revision = ?2)
               OR l.branch IN (SELECT k.id FROM branch_keys k JOIN branches b ON k.name=b.name WHERE b.head=?2)
             ORDER BY l.name",
        )?;
        let references = query
            .query_map(params![reference, key], |r| r.get(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut query = conn.prepare(
            "SELECT DISTINCT e.revision FROM embeds e JOIN links l ON e.link = l.id
             WHERE e.link = ?1 OR e.source_revision = ?2 OR l.revision = ?2 OR l.source = ?2 OR l.branch = ?2
             ORDER BY e.revision"
        )?;
        let embedded_in = query
            .query_map(params![reference, key], |r| Ok(id(r.get(0)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut query = conn.prepare(
            "SELECT o.occurrence FROM origins o JOIN sources s ON o.source = s.id
             WHERE s.parent_revision = ?1 ORDER BY o.occurrence",
        )?;
        let derived_occurrences = query
            .query_map([key], |r| Ok(OccurrenceId(Uuid::from_bytes(r.get(0)?))))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(Backlinks {
            references,
            embedded_in,
            derived_occurrences,
            relations: self.relations(Some(address))?,
        })
    }
}

fn relation_list(conn: &Connection, about: Option<&str>) -> Result<Vec<Relation>> {
    let mut query = conn.prepare(
        "SELECT id,subject,predicate,object,context,author,evidence,previous
         FROM relations WHERE (?1 IS NULL OR subject = ?1 OR object = ?1)
         ORDER BY subject,predicate,id",
    )?;
    let rows = query.query_map([about], |r| {
        Ok(Relation {
            id: Uuid::from_bytes(r.get(0)?),
            record: RelationDraft {
                subject: r.get(1)?,
                predicate: r.get(2)?,
                object: r.get(3)?,
                context: r.get(4)?,
                author: r.get(5)?,
                evidence: r.get(6)?,
                previous: r.get::<_, Option<[u8; 16]>>(7)?.map(Uuid::from_bytes),
            },
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub(crate) fn digest(text: &str) -> [u8; 32] {
    *blake3::hash(text.as_bytes()).as_bytes()
}

pub(crate) fn record_import(
    conn: &Connection,
    revision: &Revision,
    text: &str,
    label: Option<&str>,
) -> Result<()> {
    let key = Uuid::new_v4();
    let (kind, label) = label.map_or(("inline", "Inline text"), |name| ("file", name));
    conn.execute(
        "INSERT INTO sources (id,kind,label,fingerprint) VALUES (?1,?2,?3,?4)",
        params![key.as_bytes(), kind, label, digest(text)],
    )?;
    record_origin(conn, key, revision.id, revision.occurrence)
}

pub(crate) fn record_copy(
    conn: &Connection,
    revision: &Revision,
    from: RevisionId,
    range: Range<usize>,
    text: &str,
) -> Result<()> {
    let key = Uuid::new_v4();
    conn.execute(
        "INSERT INTO sources VALUES (?1,'copy','Independent selection',?2,?3,?4,?5)",
        params![
            key.as_bytes(),
            digest(text),
            from.0.as_bytes(),
            range.start as i64,
            range.end as i64
        ],
    )?;
    record_origin(conn, key, revision.id, revision.occurrence)
}

pub(crate) fn record_legacy(
    conn: &Connection,
    revision: RevisionId,
    occurrence: OccurrenceId,
) -> Result<()> {
    let key = Uuid::new_v4();
    conn.execute("INSERT INTO sources (id,kind,label) VALUES (?1,'legacy','Imported before provenance was recorded')", [key.as_bytes()])?;
    record_origin(conn, key, revision, occurrence)
}

fn record_origin(
    conn: &Connection,
    key: Uuid,
    revision: RevisionId,
    occurrence: OccurrenceId,
) -> Result<()> {
    conn.execute(
        "INSERT INTO origins VALUES (?1,?2,?3)",
        params![
            occurrence.0.as_bytes(),
            key.as_bytes(),
            revision.0.as_bytes()
        ],
    )?;
    Ok(())
}

pub(crate) fn source(conn: &Connection, key: Uuid) -> Result<Source> {
    conn.query_row(
        "SELECT s.kind,s.label,s.fingerprint,b.path,s.parent_revision,s.start,s.end
         FROM sources s LEFT JOIN source_bindings b ON b.source = s.id WHERE s.id = ?1",
        [key.as_bytes()],
        |r| {
            let offset = |index| {
                r.get::<_, Option<i64>>(index).and_then(|v| {
                    v.map(usize::try_from).transpose().map_err(|_| {
                        rusqlite::Error::IntegralValueOutOfRange(index, v.unwrap_or_default())
                    })
                })
            };
            Ok(Source {
                id: key,
                kind: r.get(0)?,
                label: r.get(1)?,
                fingerprint: r
                    .get::<_, Option<[u8; 32]>>(2)?
                    .map(|h| blake3::Hash::from_bytes(h).to_hex().to_string()),
                path: r.get(3)?,
                parent_revision: r.get::<_, Option<[u8; 16]>>(4)?.map(id),
                start: offset(5)?,
                end: offset(6)?,
            })
        },
    )
    .optional()?
    .ok_or_else(|| Error::Input(format!("unknown source: {key}")))
}

pub(crate) fn verify_origins(conn: &Connection) -> Result<()> {
    let mut roots = conn.prepare(
        "SELECT r.id,r.root,o.occurrence,o.source FROM revisions r
         LEFT JOIN origins o ON o.revision = r.id WHERE r.parent IS NULL",
    )?;
    let rows = roots.query_map([], |r| {
        Ok((
            id(r.get(0)?),
            r.get(1)?,
            r.get::<_, Option<[u8; 16]>>(2)?,
            r.get::<_, Option<[u8; 16]>>(3)?,
        ))
    })?;
    for row in rows {
        let (revision, root, occurrence, origin) = row?;
        let node = load_node(conn, root)?;
        if occurrence != Some(*node.occurrence.0.as_bytes()) {
            return Err(Error::Corrupt(
                "origin identity does not match its root revision".into(),
            ));
        }
        let key = origin.ok_or_else(|| Error::Corrupt("missing source".into()))?;
        let source = source(conn, Uuid::from_bytes(key))?;
        if let Some(expected) = source.fingerprint {
            let appearance = snapshot(conn, revision)?;
            if blake3::hash(appearance.text().as_bytes()).to_hex().as_str() != expected {
                return Err(Error::Corrupt(
                    "origin fingerprint does not match its initial text".into(),
                ));
            }
            if let (Some(parent), Some(start), Some(end)) =
                (source.parent_revision, source.start, source.end)
            {
                let original = snapshot(conn, parent)?;
                if original.text().get(start..end) != Some(appearance.text()) {
                    return Err(Error::Corrupt(
                        "independent copy does not match its recorded source".into(),
                    ));
                }
            }
        }
    }
    if conn.query_row("SELECT EXISTS(SELECT 1 FROM origins o JOIN revisions r ON r.id = o.revision WHERE r.parent IS NOT NULL)", [], |r| r.get(0))? {
        return Err(Error::Corrupt("origin points to a non-initial revision".into()));
    }
    Ok(())
}

struct AllowedText {
    path: PathBuf,
    identity: Option<String>,
    text: String,
}

fn authorize(path: &Path) -> Result<AllowedText> {
    let full = fs::canonicalize(path)?;
    let (text, identity) = read_file(&full)
        .map_err(|status| Error::Input(format!("cannot track external UTF-8 file: {status:?}")))?;
    if full.to_str().is_none() {
        return Err(Error::Input(
            "external file paths must be representable as UTF-8".into(),
        ));
    }
    Ok(AllowedText {
        path: full,
        identity,
        text,
    })
}

fn bind(conn: &Connection, key: Uuid, file: &AllowedText) -> Result<()> {
    conn.execute(
        "INSERT INTO source_bindings VALUES (?1,?2,?3) ON CONFLICT(source) DO UPDATE SET path=excluded.path,identity=excluded.identity",
        params![key.as_bytes(), file.path.to_str(), file.identity],
    )?;
    Ok(())
}

pub(crate) fn read_external(
    conn: &Connection,
    key: Uuid,
) -> Result<std::result::Result<String, Status>> {
    let binding = conn
        .query_row(
            "SELECT path,identity FROM source_bindings WHERE source = ?1",
            [key.as_bytes()],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)),
        )
        .optional()?;
    let Some((path, approved)) = binding else {
        return Ok(Err(Status::Inaccessible));
    };
    Ok(read_file(Path::new(&path)).and_then(|(text, identity)| {
        if approved.is_some() && approved != identity {
            return Err(Status::Inaccessible);
        }
        Ok(text)
    }))
}

fn read_file(path: &Path) -> std::result::Result<(String, Option<String>), Status> {
    let access = |e: std::io::Error| {
        if e.kind() == std::io::ErrorKind::NotFound {
            Status::Missing
        } else {
            Status::Inaccessible
        }
    };
    if fs::canonicalize(path).map_err(access)? != path {
        return Err(Status::Inaccessible);
    }
    let metadata = fs::symlink_metadata(path).map_err(access)?;
    if !metadata.is_file() || metadata.len() > MAX_EXTERNAL_BYTES {
        return Err(Status::Inaccessible);
    }
    let file = fs::File::open(path).map_err(access)?;
    let opened = file.metadata().map_err(access)?;
    let identity = file_identity(&opened);
    if !opened.is_file() || identity != file_identity(&metadata) {
        return Err(Status::Inaccessible);
    }
    let mut data = Vec::new();
    file.take(MAX_EXTERNAL_BYTES + 1)
        .read_to_end(&mut data)
        .map_err(access)?;
    if data.len() as u64 > MAX_EXTERNAL_BYTES {
        return Err(Status::Inaccessible);
    }
    Ok((
        String::from_utf8(data).map_err(|_| Status::Inaccessible)?,
        identity,
    ))
}

fn file_identity(metadata: &fs::Metadata) -> Option<String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Some(format!("{}:{}", metadata.dev(), metadata.ino()))
    }
    #[cfg(not(unix))]
    {
        let _ = metadata;
        None
    }
}
