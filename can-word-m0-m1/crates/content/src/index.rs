use crate::{
    edit::checked_range,
    sources::{digest, read_external},
    store::{begin, id, snapshot},
    Error, OccurrenceId, Result, RevisionId, Store,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::{collections::HashSet, fs, time::Duration};
use uuid::Uuid;

pub(crate) const CACHE: &str = "search.sqlite";
const CACHE_APPLICATION_ID: u32 = 0x4343_4931;

#[derive(Debug, Clone)]
pub enum SearchScope {
    All,
    Branch(String),
    Source(Uuid),
    Revision(RevisionId),
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct SearchHit {
    pub branch: Option<String>,
    pub source: Option<Uuid>,
    pub revision: Option<RevisionId>,
    pub occurrence: Option<OccurrenceId>,
    pub fingerprint: Option<String>,
    pub start: usize,
    pub end: usize,
    pub text: String,
    pub context: String,
    pub selectable: bool,
    pub reason: &'static str,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct SearchReport {
    pub hits: Vec<SearchHit>,
    pub truncated: bool,
}

struct Document {
    branch: Option<String>,
    source: Option<Uuid>,
    revision: Option<RevisionId>,
    occurrence: Option<OccurrenceId>,
    fingerprint: Option<String>,
    body: String,
}

impl Store {
    pub fn rebuild_index(&self) -> Result<usize> {
        let mut cache = open_cache(self)?;
        let cache = begin(&mut cache)?;
        cache.execute_batch("DELETE FROM docs; DELETE FROM search_fts;")?;
        let authority = self.connection.unchecked_transaction()?;
        let count = synchronize(&authority, &cache)?;
        cache.commit()?;
        Ok(count)
    }

    pub fn search(&self, text: &str, scope: SearchScope, limit: usize) -> Result<SearchReport> {
        if text.is_empty() || text.len() > 16_384 || !(1..=1000).contains(&limit) {
            return Err(Error::Input(
                "search requires 1–16384 UTF-8 bytes and a limit between 1 and 1000".into(),
            ));
        }
        let mut hits = Vec::new();
        if let SearchScope::Revision(revision) = scope {
            let initial = snapshot(&self.connection, revision)?;
            let doc = Document {
                branch: None,
                source: None,
                revision: Some(revision),
                occurrence: Some(initial.revision.occurrence),
                fingerprint: None,
                body: initial.text().into(),
            };
            collect(
                &doc,
                text,
                limit + 1,
                "retained_revision_literal",
                &mut hits,
            );
        } else {
            let mut cache = open_cache(self)?;
            let cache = begin(&mut cache)?;
            let authority = self.connection.unchecked_transaction()?;
            synchronize(&authority, &cache)?;
            let (branch, source) = match scope {
                SearchScope::Branch(name) => {
                    crate::store::head(&authority, &name)?;
                    (Some(name), None)
                }
                SearchScope::Source(key) => {
                    crate::sources::source(&authority, key)?;
                    (None, Some(*key.as_bytes()))
                }
                _ => (None, None),
            };
            let use_fts = text.chars().take(3).count() == 3 && !text.contains('\0');
            let phrase = format!("\"{}\"", text.replace('"', "\"\""));
            let sql = "SELECT name,source,revision,occurrence,fingerprint,body FROM docs
                 WHERE (?1 IS NULL OR name=?1 AND source IS NULL)
                   AND (?2 IS NULL OR source=?2)
                   AND (CASE WHEN ?3 AND instr(body,char(0))=0
                       THEN id IN (SELECT rowid FROM search_fts WHERE search_fts MATCH ?4)
                       ELSE instr(body,?5)>0 END)
                 ORDER BY source IS NOT NULL,name,key";
            // CASE may be flattened by SQLite. Bind a syntactically valid MATCH expression for both paths.
            let phrase = if use_fts {
                phrase.as_str()
            } else {
                "\"unused\""
            };
            {
                let mut stmt = cache.prepare(sql)?;
                let mut rows = stmt.query(params![branch, source, use_fts, phrase, text])?;
                while let Some(row) = rows.next()? {
                    let source = row.get::<_, Option<[u8; 16]>>(1)?.map(Uuid::from_bytes);
                    let doc = Document {
                        branch: if source.is_none() { row.get(0)? } else { None },
                        source,
                        revision: row.get::<_, Option<[u8; 16]>>(2)?.map(id),
                        occurrence: row
                            .get::<_, Option<[u8; 16]>>(3)?
                            .map(|v| OccurrenceId(Uuid::from_bytes(v))),
                        fingerprint: row.get(4)?,
                        body: row.get(5)?,
                    };
                    let reason = if use_fts && !doc.body.contains('\0') {
                        "trigram_literal"
                    } else {
                        "literal_scan"
                    };
                    collect(&doc, text, limit + 1, reason, &mut hits);
                    if hits.len() > limit {
                        break;
                    }
                }
            }
            cache.commit()?;
        }
        let truncated = hits.len() > limit;
        hits.truncate(limit);
        Ok(SearchReport { hits, truncated })
    }
}

fn open_cache(store: &Store) -> Result<Connection> {
    let path = store.directory.join(CACHE);
    match fs::symlink_metadata(&path) {
        Ok(f) if !f.is_file() => {
            return Err(Error::Input("search.sqlite must be a regular file".into()))
        }
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.into()),
    }
    let mut cache = Connection::open(path)?;
    cache.busy_timeout(Duration::from_secs(5))?;
    cache.pragma_update(None, "trusted_schema", false)?;
    let guard = begin(&mut cache)?;
    let application: u32 = guard.pragma_query_value(None, "application_id", |r| r.get(0))?;
    if application == 0 {
        let empty: bool =
            guard.query_row("SELECT NOT EXISTS(SELECT 1 FROM sqlite_schema)", [], |r| {
                r.get(0)
            })?;
        if !empty {
            return Err(Error::Input(
                "search.sqlite belongs to another application".into(),
            ));
        }
        guard.pragma_update(None, "application_id", CACHE_APPLICATION_ID)?;
    } else if application != CACHE_APPLICATION_ID {
        return Err(Error::Input(
            "search.sqlite belongs to another application".into(),
        ));
    }
    guard.execute_batch(
        "CREATE TABLE IF NOT EXISTS docs(
             id INTEGER PRIMARY KEY, key BLOB NOT NULL UNIQUE, name TEXT NOT NULL,
             source BLOB, revision BLOB, occurrence BLOB, fingerprint TEXT, body TEXT NOT NULL
         ) STRICT;
         CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(body, tokenize='trigram case_sensitive 1');"
    )?;
    guard.commit()?;
    Ok(cache)
}

fn synchronize(authority: &Connection, cache: &Connection) -> Result<usize> {
    let mut retained = HashSet::new();
    let mut branches = authority
        .prepare("SELECT k.id,b.name,b.head FROM branches b JOIN branch_keys k ON b.name=k.name")?;
    let branches = branches.query_map([], |r| {
        Ok((
            r.get::<_, [u8; 16]>(0)?,
            r.get::<_, String>(1)?,
            id(r.get(2)?),
        ))
    })?;
    for branch in branches {
        let (key, name, revision) = branch?;
        let key = scoped_key(0, key);
        retained.insert(key);
        let previous: Option<[u8; 16]> = cache
            .query_row("SELECT revision FROM docs WHERE key=?1", [&key], |r| {
                r.get(0)
            })
            .optional()?;
        if previous == Some(*revision.0.as_bytes()) {
            cache.execute(
                "UPDATE docs SET name=?2 WHERE key=?1 AND name<>?2",
                params![key, name],
            )?;
            continue;
        }
        let doc = snapshot(authority, revision)?;
        upsert(
            cache,
            &key,
            &name,
            Document {
                branch: Some(name.clone()),
                source: None,
                revision: Some(revision),
                occurrence: Some(doc.revision.occurrence),
                fingerprint: None,
                body: doc.text().into(),
            },
        )?;
    }
    let mut sources = authority.prepare("SELECT s.id,s.label FROM sources s JOIN source_bindings b ON s.id=b.source WHERE s.kind='external'")?;
    let sources = sources.query_map([], |r| {
        Ok((r.get::<_, [u8; 16]>(0)?, r.get::<_, String>(1)?))
    })?;
    for record in sources {
        let (source, label) = record?;
        let source = Uuid::from_bytes(source);
        let Ok(text) = read_external(authority, source)? else {
            continue;
        };
        let key = scoped_key(1, *source.as_bytes());
        retained.insert(key);
        let fingerprint = blake3::Hash::from_bytes(digest(&text)).to_hex().to_string();
        let previous: Option<String> = cache
            .query_row("SELECT fingerprint FROM docs WHERE key=?1", [&key], |r| {
                r.get(0)
            })
            .optional()?;
        if previous.as_deref() == Some(&fingerprint) {
            continue;
        }
        upsert(
            cache,
            &key,
            &label,
            Document {
                branch: None,
                source: Some(source),
                revision: None,
                occurrence: None,
                fingerprint: Some(fingerprint),
                body: text,
            },
        )?;
    }
    for key in crate::store::keys::<17>(cache, "SELECT key FROM docs")? {
        if !retained.contains(&key) {
            cache.execute(
                "DELETE FROM search_fts WHERE rowid=(SELECT id FROM docs WHERE key=?1)",
                [&key],
            )?;
            cache.execute("DELETE FROM docs WHERE key=?1", [&key])?;
        }
    }
    Ok(retained.len())
}

fn scoped_key(scope: u8, identity: [u8; 16]) -> [u8; 17] {
    let mut key = [scope; 17];
    key[1..].copy_from_slice(&identity);
    key
}

fn upsert(conn: &Connection, key: &[u8; 17], name: &str, doc: Document) -> Result<()> {
    conn.execute(
        "DELETE FROM search_fts WHERE rowid=(SELECT id FROM docs WHERE key=?1)",
        [key],
    )?;
    let id: i64 = conn.query_row(
        "INSERT INTO docs (key,name,source,revision,occurrence,fingerprint,body)
         VALUES (?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(key) DO UPDATE SET name=excluded.name,
           revision=excluded.revision,occurrence=excluded.occurrence,fingerprint=excluded.fingerprint,body=excluded.body
         RETURNING id",
        params![key, name, doc.source.map(|x| *x.as_bytes()), doc.revision.map(|x| *x.0.as_bytes()),
                doc.occurrence.map(|x| *x.0.as_bytes()), doc.fingerprint, doc.body],
        |r| r.get(0),
    )?;
    conn.execute(
        "INSERT INTO search_fts(rowid,body) VALUES (?1,?2)",
        params![id, doc.body],
    )?;
    Ok(())
}

fn collect(
    doc: &Document,
    needle: &str,
    max: usize,
    reason: &'static str,
    hits: &mut Vec<SearchHit>,
) {
    let mut cursor = 0;
    while let Some(at) = doc.body[cursor..].find(needle) {
        let start = cursor + at;
        let end = start + needle.len();
        let start_context = doc.body.ceil_char_boundary(start.saturating_sub(40));
        let end_context = doc
            .body
            .floor_char_boundary(end.saturating_add(40).min(doc.body.len()));
        hits.push(SearchHit {
            branch: doc.branch.clone(),
            source: doc.source,
            revision: doc.revision,
            occurrence: doc.occurrence,
            fingerprint: doc.fingerprint.clone(),
            start,
            end,
            text: doc.body[start..end].into(),
            context: doc.body[start_context..end_context].into(),
            selectable: checked_range(&doc.body, start..end).is_ok(),
            reason,
        });
        if hits.len() >= max {
            break;
        }
        cursor = start + doc.body[start..].chars().next().unwrap().len_utf8();
    }
}
