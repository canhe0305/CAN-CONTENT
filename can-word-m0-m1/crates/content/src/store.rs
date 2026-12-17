use crate::{
    edit::Change, embeds::freeze, sources, structure::Node, BlobId, ChunkSize, EditPlan, Error,
    OccurrenceId, Patch, Result, Revision, RevisionId, Snapshot,
};
use rusqlite::{
    params, Connection, OpenFlags, OptionalExtension, Transaction, TransactionBehavior,
};
use serde::Serialize;
use std::{
    collections::{hash_map::Entry, HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    time::Duration,
};
use uuid::Uuid;

pub(crate) const DB: &str = "content.sqlite";
const APPLICATION_ID: u32 = 0x4343_5431; // CCT1
pub(crate) const SCHEMA_VERSION: u32 = 6;

pub struct Store {
    pub(crate) connection: Connection,
    pub(crate) workspace: Uuid,
    pub(crate) chunks: ChunkSize,
    pub(crate) directory: PathBuf,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Verification {
    pub blobs: i64,
    pub nodes: i64,
    pub revisions: i64,
    pub branches: i64,
    pub checkpoints: i64,
    pub pinned_references: i64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum CommitPhase {
    Blobs,
    Node,
    Revision,
    Head,
    Committed,
}

impl Store {
    pub fn init(directory: &Path) -> Result<Self> {
        Self::init_with_chunk_size(directory, ChunkSize::default())
    }

    pub fn init_with_chunk_size(directory: &Path, chunks: ChunkSize) -> Result<Self> {
        match create_workspace_dir(directory) {
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                return Err(Error::Input("workspace directory already exists".into()));
            }
            result => result?,
        }
        let mut connection = Connection::open(directory.join(DB))?;
        configure(&connection)?;
        let journal: String =
            connection.query_row("PRAGMA journal_mode = WAL", [], |row| row.get(0))?;
        require_wal(&journal)?;
        let workspace = Uuid::new_v4();
        let tx = begin(&mut connection)?;
        tx.execute_batch(include_str!("schema.sql"))?;
        upgrade_schema(&tx)?;
        tx.execute_batch(include_str!("schema_m2.sql"))?;
        tx.execute_batch(include_str!("schema_m3.sql"))?;
        tx.execute_batch(include_str!("schema_m32.sql"))?;
        tx.execute_batch(include_str!("schema_m33.sql"))?;
        tx.pragma_update(None, "application_id", APPLICATION_ID)?;
        tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
        tx.execute(
            "INSERT INTO workspace VALUES (1, ?1, ?2)",
            params![workspace.as_bytes(), chunks as u32],
        )?;
        tx.commit()?;
        Ok(Self {
            connection,
            workspace,
            chunks,
            directory: directory.to_path_buf(),
        })
    }

    pub fn open(directory: &Path) -> Result<Self> {
        for name in [
            DB,
            "content.sqlite-wal",
            "content.sqlite-shm",
            "content.sqlite-journal",
        ] {
            match fs::symlink_metadata(directory.join(name)) {
                Ok(file) if !file.is_file() => {
                    return Err(Error::Input(format!("{name} must be a regular file")));
                }
                Ok(_) => {}
                Err(e) if name != DB && e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e.into()),
            }
        }
        let mut connection =
            Connection::open_with_flags(directory.join(DB), OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        configure(&connection)?;
        let application: u32 =
            connection.pragma_query_value(None, "application_id", |r| r.get(0))?;
        let version: u32 = connection.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if application != APPLICATION_ID {
            return Err(Error::Corrupt("invalid CAN CONTENT database header".into()));
        }
        if !matches!(version, 1..=SCHEMA_VERSION) {
            return Err(Error::Unsupported(format!(
                "unsupported workspace schema {version}"
            )));
        }
        let journal: String = connection.pragma_query_value(None, "journal_mode", |r| r.get(0))?;
        require_wal(&journal)?;
        if version < SCHEMA_VERSION {
            let tx = begin(&mut connection)?;
            // Other processes may migrate the database while this process waits on the writer lock.
            let version: u32 = tx.pragma_query_value(None, "user_version", |r| r.get(0))?;
            if matches!(version, 1..=5) {
                preserve_schema(directory, version)?;
                if version == 1 {
                    upgrade_schema(&tx)?;
                }
                if version < 3 {
                    tx.execute_batch(include_str!("schema_m2.sql"))?;
                }
                if version < 4 {
                    tx.execute_batch(include_str!("schema_m3.sql"))?;
                }
                if version < 5 {
                    tx.execute_batch(include_str!("schema_m32.sql"))?;
                }
                tx.execute_batch(include_str!("schema_m33.sql"))?;
                tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
            } else if version != SCHEMA_VERSION {
                return Err(Error::Unsupported(format!(
                    "unsupported workspace schema {version}"
                )));
            }
            tx.commit()?;
        }
        let (id, chunk_size): ([u8; 16], u32) = connection
            .query_row(
                "SELECT id, chunk_size FROM workspace WHERE singleton = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
            .ok_or_else(|| Error::Corrupt("missing workspace metadata".into()))?;
        let chunks = ChunkSize::try_from(chunk_size)
            .map_err(|_| Error::Corrupt("invalid workspace chunk size".into()))?;
        Ok(Self {
            connection,
            workspace: Uuid::from_bytes(id),
            chunks,
            directory: directory.to_path_buf(),
        })
    }

    pub fn workspace_id(&self) -> Uuid {
        self.workspace
    }

    pub fn chunk_size(&self) -> ChunkSize {
        self.chunks
    }

    /// Imports an independent occurrence into a new branch.
    pub fn import(&mut self, branch: &str, text: &str) -> Result<Revision> {
        self.import_text(branch, text, None)
    }

    pub fn import_text(
        &mut self,
        branch: &str,
        text: &str,
        label: Option<&str>,
    ) -> Result<Revision> {
        validate_name(branch)?;
        let tx = begin(&mut self.connection)?;
        let plan = EditPlan::from_text(text, self.chunks);
        let revision = save(&tx, OccurrenceId(Uuid::new_v4()), None, plan, &mut |_| {
            Ok(())
        })?;
        insert_branch(&tx, branch, revision.id)?;
        sources::record_import(&tx, &revision, text, label)?;
        tx.commit()?;
        Ok(revision)
    }

    pub fn head(&self, branch: &str) -> Result<RevisionId> {
        head(&self.connection, branch)
    }

    pub fn branches(&self) -> Result<Vec<(String, RevisionId)>> {
        let mut query = self
            .connection
            .prepare("SELECT name, head FROM branches ORDER BY name")?;
        let branches = query.query_map([], |r| Ok((r.get(0)?, id(r.get(1)?))))?;
        Ok(branches.collect::<rusqlite::Result<_>>()?)
    }

    pub fn checkpoints(&self) -> Result<Vec<(String, RevisionId)>> {
        let mut query = self
            .connection
            .prepare("SELECT name, revision FROM checkpoints ORDER BY name")?;
        let checkpoints = query.query_map([], |r| Ok((r.get(0)?, id(r.get(1)?))))?;
        Ok(checkpoints.collect::<rusqlite::Result<_>>()?)
    }

    pub fn reference_names(&self) -> Result<Vec<String>> {
        names(&self.connection, "SELECT name FROM links ORDER BY name")
    }

    pub fn history(&self, start: RevisionId, limit: usize) -> Result<Vec<Revision>> {
        let mut revision = Some(start);
        let mut history = Vec::new();
        while let Some(current) = revision.filter(|_| history.len() < limit) {
            let (parent, root) = revision_row(&self.connection, current)?;
            let occurrence = load_node(&self.connection, root)?.occurrence;
            history.push(revision_info(current, parent, root, occurrence));
            revision = parent;
        }
        Ok(history)
    }

    /// Resolves a UUID, checkpoint name or explicit branch selector `branch:NAME`.
    pub fn revision_id(&self, selector: &str) -> Result<RevisionId> {
        revision_id(&self.connection, selector)
    }

    pub fn read(&self, revision: RevisionId) -> Result<Snapshot> {
        snapshot(&self.connection, revision)
    }

    pub fn edit(&mut self, branch: &str, expected: RevisionId, patch: &Patch) -> Result<Revision> {
        self.edit_with_hook(branch, expected, patch, |_| Ok(()))
    }

    fn edit_with_hook(
        &mut self,
        branch: &str,
        expected: RevisionId,
        patch: &Patch,
        mut hook: impl FnMut(CommitPhase) -> Result<()>,
    ) -> Result<Revision> {
        let tx = begin(&mut self.connection)?;
        let revision = apply_patch(
            &tx,
            self.workspace,
            self.chunks,
            branch,
            expected,
            patch,
            &mut hook,
        )?;
        tx.commit()?;
        hook(CommitPhase::Committed)?;
        Ok(revision)
    }

    pub fn branch(&mut self, name: &str, from: &str) -> Result<RevisionId> {
        validate_name(name)?;
        let tx = begin(&mut self.connection)?;
        let revision = revision_id(&tx, from)?;
        insert_branch(&tx, name, revision)?;
        tx.commit()?;
        Ok(revision)
    }

    pub fn checkpoint(&mut self, name: &str, from: &str) -> Result<RevisionId> {
        validate_name(name)?;
        let tx = begin(&mut self.connection)?;
        let revision = revision_id(&tx, from)?;
        let changed = tx.execute(
            "INSERT INTO checkpoints VALUES (?1, ?2) ON CONFLICT(name) DO NOTHING",
            params![name, revision.0.as_bytes()],
        )?;
        require_new_name(changed, name)?;
        tx.commit()?;
        Ok(revision)
    }

    /// Checks SQLite and the authoritative workspace independently of search caches.
    pub fn verify(&mut self) -> Result<Verification> {
        let tx = self.connection.transaction()?;
        verify_connection(&tx, self.workspace)
    }
}

/// Shared write path. A mapped edit may still reject the new projection before commit.
pub(crate) fn apply_patch(
    tx: &Transaction<'_>,
    workspace: Uuid,
    chunks: ChunkSize,
    branch: &str,
    expected: RevisionId,
    patch: &Patch,
    hook: &mut impl FnMut(CommitPhase) -> Result<()>,
) -> Result<Revision> {
    let actual = head(tx, branch)?;
    if actual != expected {
        return Err(Error::Conflict { expected, actual });
    }
    let current = snapshot(tx, actual)?;
    let plan = current.plan_edit(patch, chunks)?;
    let revision = save(tx, current.revision.occurrence, Some(actual), plan, hook)?;
    let change = Change::replace(patch);
    change.record(tx, revision.id)?;
    freeze(tx, workspace, actual, revision.id, Some(change), None)?;
    set_head(tx, branch, revision.id)?;
    hook(CommitPhase::Head)?;
    Ok(revision)
}

pub(crate) fn verify_connection(conn: &Connection, workspace: Uuid) -> Result<Verification> {
    let check: String = conn.query_row("PRAGMA integrity_check(1)", [], |r| r.get(0))?;
    if check != "ok" {
        return Err(Error::Corrupt(check));
    }
    if conn
        .query_row("PRAGMA foreign_key_check", [], |_| Ok(()))
        .optional()?
        .is_some()
    {
        return Err(Error::Corrupt("foreign key violation".into()));
    }
    for key in keys::<32>(conn, "SELECT hash FROM blobs")? {
        load_blob(conn, BlobId(key))?;
    }
    for key in keys::<32>(conn, "SELECT hash FROM nodes")? {
        materialize(conn, &load_node(conn, key)?)?;
    }
    verify_history(conn)?;
    crate::reference::verify_links(conn, workspace)?;
    crate::forms::verify_objects(conn)?;
    crate::runtime::verify_layouts(conn)?;
    crate::sheet::verify_layouts(conn)?;
    crate::embeds::verify_embeds(conn, workspace)?;
    sources::verify_origins(conn)?;
    crate::managed::verify_artifacts(conn)?;
    let count = |table| conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0));
    Ok(Verification {
        blobs: count("blobs")?,
        nodes: count("nodes")?,
        revisions: count("revisions")?,
        branches: count("branches")?,
        checkpoints: count("checkpoints")?,
        pinned_references: conn.query_row(
            "SELECT count(*) FROM links WHERE mode = 'pinned'",
            [],
            |r| r.get(0),
        )?,
    })
}

/// Read the committed pre-migration state through a second connection under the writer lock.
fn preserve_schema(directory: &Path, source_version: u32) -> Result<()> {
    let source = Connection::open_with_flags(directory.join(DB), OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let copy = tempfile::NamedTempFile::new_in(directory)?;
    let mut target = Connection::open(copy.path())?;
    {
        let backup = rusqlite::backup::Backup::new(&source, &mut target)?;
        backup.run_to_completion(128, Duration::from_millis(10), None)?;
    }
    let check: String = target.query_row("PRAGMA quick_check(1)", [], |row| row.get(0))?;
    let version: u32 = target.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if check != "ok" || version != source_version {
        return Err(Error::Corrupt(
            "could not validate the pre-migration backup".into(),
        ));
    }
    drop(target);
    copy.as_file().sync_all()?;
    let label = match source_version {
        1 => "m0-before-m1",
        2 => "m1-before-m2",
        3 => "m2-before-m3",
        4 => "m31-before-m32",
        _ => "m32-before-m33",
    };
    let path = directory.join(format!("{label}-{}.sqlite", Uuid::new_v4()));
    copy.persist_noclobber(path).map_err(|error| error.error)?;
    Ok(())
}

fn upgrade_schema(conn: &Connection) -> Result<()> {
    conn.execute_batch(include_str!("schema_m1.sql"))?;
    conn.execute_batch(
        "INSERT INTO branch_keys SELECT randomblob(16), name FROM branches;
         INSERT INTO links (id, name, mode, revision, occurrence, start, end)
             SELECT randomblob(16), name, 'pinned', revision, occurrence, start, end FROM pinned_references;
         DROP TABLE pinned_references;",
    )?;
    let roots = keys::<16>(
        conn,
        "SELECT id FROM revisions WHERE parent IS NULL ORDER BY seq",
    )?;
    for root in roots {
        let (_, digest) = revision_row(conn, id(root))?;
        sources::record_legacy(conn, id(root), load_node(conn, digest)?.occurrence)?;
    }
    Ok(())
}

pub(crate) fn insert_branch(conn: &Connection, name: &str, revision: RevisionId) -> Result<()> {
    let changed = conn.execute(
        "INSERT INTO branches VALUES (?1, ?2) ON CONFLICT(name) DO NOTHING",
        params![name, revision.0.as_bytes()],
    )?;
    require_new_name(changed, name)?;
    conn.execute(
        "INSERT INTO branch_keys VALUES (?1, ?2)",
        params![Uuid::new_v4().as_bytes(), name],
    )?;
    Ok(())
}

pub(crate) fn set_head(conn: &Connection, branch: &str, revision: RevisionId) -> Result<()> {
    conn.execute(
        "UPDATE branches SET head = ?1 WHERE name = ?2",
        params![revision.0.as_bytes(), branch],
    )?;
    Ok(())
}

pub(crate) fn check_head(conn: &Connection, branch: &str, expected: RevisionId) -> Result<()> {
    let actual = head(conn, branch)?;
    if actual != expected {
        return Err(Error::Conflict { expected, actual });
    }
    Ok(())
}

pub(crate) fn create_workspace_dir(directory: &Path) -> std::io::Result<()> {
    // `mode` exists only on Unix, so Windows clippy rejects the unused `mut`.
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(directory)
}

fn configure(connection: &Connection) -> Result<()> {
    connection.busy_timeout(Duration::from_secs(5))?;
    connection.pragma_update(None, "foreign_keys", true)?;
    connection.pragma_update(None, "synchronous", "FULL")?;
    connection.pragma_update(None, "trusted_schema", false)?;
    Ok(())
}

fn require_wal(mode: &str) -> Result<()> {
    if mode != "wal" {
        return Err(Error::Unsupported(
            "CAN CONTENT needs SQLite WAL mode on local storage".into(),
        ));
    }
    Ok(())
}

pub(crate) fn begin(connection: &mut Connection) -> rusqlite::Result<Transaction<'_>> {
    connection.transaction_with_behavior(TransactionBehavior::Immediate)
}

pub(crate) fn validate_name(name: &str) -> Result<()> {
    if name.is_empty()
        || name.len() > 100
        || name.parse::<RevisionId>().is_ok()
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
    {
        return Err(Error::Input("name must have 1–100 ASCII letters, digits, dots, hyphens or underscores and cannot be a UUID".into()));
    }
    Ok(())
}

pub(crate) fn require_new_name(changed: usize, name: &str) -> Result<()> {
    if changed == 0 {
        return Err(Error::Input(format!("name already exists: {name}")));
    }
    Ok(())
}

pub(crate) fn id(bytes: [u8; 16]) -> RevisionId {
    RevisionId(Uuid::from_bytes(bytes))
}

pub(crate) fn find_branch(conn: &Connection, branch: &str) -> Result<Option<RevisionId>> {
    Ok(conn
        .query_row("SELECT head FROM branches WHERE name = ?1", [branch], |r| {
            r.get(0)
        })
        .optional()?
        .map(id))
}

pub(crate) fn head(conn: &Connection, branch: &str) -> Result<RevisionId> {
    find_branch(conn, branch)?.ok_or_else(|| Error::Input(format!("unknown branch: {branch}")))
}

pub(crate) fn revision_id(conn: &Connection, selector: &str) -> Result<RevisionId> {
    if let Some(branch) = selector.strip_prefix("branch:") {
        return head(conn, branch);
    }
    if let Ok(revision) = selector.parse::<RevisionId>() {
        revision_row(conn, revision)?;
        return Ok(revision);
    }
    conn.query_row(
        "SELECT revision FROM checkpoints WHERE name = ?1",
        [selector],
        |r| r.get(0),
    )
    .optional()?
    .map(id)
    .ok_or_else(|| Error::Input(format!("unknown revision or checkpoint: {selector}")))
}

pub(crate) fn revision_row(
    conn: &Connection,
    revision: RevisionId,
) -> Result<(Option<RevisionId>, [u8; 32])> {
    conn.query_row(
        "SELECT parent, root FROM revisions WHERE id = ?1",
        [revision.0.as_bytes()],
        |r| Ok((r.get::<_, Option<[u8; 16]>>(0)?.map(id), r.get(1)?)),
    )
    .optional()?
    .ok_or_else(|| Error::Input(format!("unknown revision: {revision}")))
}

fn load_blob(conn: &Connection, key: BlobId) -> Result<String> {
    let mut statement = conn.prepare("SELECT bytes, size, codec FROM blobs WHERE hash = ?1")?;
    checked_blob(&mut statement, key)
}

fn checked_blob(statement: &mut rusqlite::Statement<'_>, key: BlobId) -> Result<String> {
    let (bytes, size, codec): (Vec<u8>, u32, String) = statement
        .query_row([&key.0], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()?
        .ok_or_else(|| Error::Corrupt("span refers to a missing blob".into()))?;
    let text = String::from_utf8(bytes).map_err(|_| Error::Corrupt("invalid UTF-8 blob".into()))?;
    if text.len() != size as usize
        || text.is_empty()
        || size > 65536
        || codec != "utf8/v1"
        || BlobId::for_text(&text) != key
    {
        return Err(Error::Corrupt("blob length, codec or hash mismatch".into()));
    }
    Ok(text)
}

pub(crate) fn load_node(conn: &Connection, key: [u8; 32]) -> Result<Node> {
    let encoded: Vec<u8> = conn
        .query_row("SELECT encoding FROM nodes WHERE hash = ?1", [&key], |r| {
            r.get(0)
        })
        .optional()?
        .ok_or_else(|| Error::Corrupt("revision refers to a missing node".into()))?;
    if Node::hash(&encoded) != key {
        return Err(Error::Corrupt("node hash mismatch".into()));
    }
    Node::decode(&encoded)
}

fn materialize(conn: &Connection, node: &Node) -> Result<String> {
    let mut blobs = HashMap::new();
    let mut text = String::new();
    let mut load = conn.prepare("SELECT bytes, size, codec FROM blobs WHERE hash = ?1")?;
    for span in &node.spans {
        let blob = match blobs.entry(span.blob) {
            Entry::Occupied(entry) => entry.into_mut(),
            Entry::Vacant(entry) => entry.insert(checked_blob(&mut load, span.blob)?),
        };
        let span_end = span.start + span.len; // Checked while decoding the node.
        let part = blob
            .get(span.start as usize..span_end as usize)
            .ok_or_else(|| Error::Corrupt("span exceeds blob or splits a UTF-8 scalar".into()))?;
        text.push_str(part);
    }
    Ok(text)
}

pub(crate) fn snapshot(conn: &Connection, id: RevisionId) -> Result<Snapshot> {
    let (parent, root) = revision_row(conn, id)?;
    let node = load_node(conn, root)?;
    let text = materialize(conn, &node)?;
    let revision = revision_info(id, parent, root, node.occurrence);
    Ok(Snapshot::new(revision, text, node.spans))
}

fn revision_info(
    id: RevisionId,
    parent: Option<RevisionId>,
    root: [u8; 32],
    occurrence: OccurrenceId,
) -> Revision {
    Revision {
        id,
        parent,
        occurrence,
        root: blake3::Hash::from_bytes(root).to_hex().to_string(),
    }
}

pub(crate) fn save(
    tx: &Transaction<'_>,
    occurrence: OccurrenceId,
    parent: Option<RevisionId>,
    plan: EditPlan<'_>,
    hook: &mut impl FnMut(CommitPhase) -> Result<()>,
) -> Result<Revision> {
    let mut write_blob = tx
        .prepare("INSERT INTO blobs VALUES (?1, ?2, ?3, 'utf8/v1') ON CONFLICT(hash) DO NOTHING")?;
    let mut check_blob = tx.prepare("SELECT bytes, size, codec FROM blobs WHERE hash = ?1")?;
    for (key, text) in plan.new_blobs {
        if write_blob.execute(params![key.0, text.as_bytes(), text.len() as u32])? == 0
            && checked_blob(&mut check_blob, key)? != text
        {
            return Err(Error::Corrupt("blob hash collision".into()));
        }
    }
    hook(CommitPhase::Blobs)?;

    let encoded = Node {
        occurrence,
        spans: plan.spans,
    }
    .encode();
    let root = Node::hash(&encoded);
    if tx.execute(
        "INSERT INTO nodes VALUES (?1, ?2) ON CONFLICT(hash) DO NOTHING",
        params![root, encoded],
    )? == 0
    {
        let existing: Vec<u8> =
            tx.query_row("SELECT encoding FROM nodes WHERE hash = ?1", [&root], |r| {
                r.get(0)
            })?;
        if existing != encoded {
            return Err(Error::Corrupt("node hash collision or corruption".into()));
        }
    }
    hook(CommitPhase::Node)?;

    let revision = RevisionId(Uuid::new_v4());
    tx.execute(
        "INSERT INTO revisions (id, parent, root) VALUES (?1, ?2, ?3)",
        params![
            revision.0.as_bytes(),
            parent.map(|id| *id.0.as_bytes()),
            root
        ],
    )?;
    hook(CommitPhase::Revision)?;
    Ok(revision_info(revision, parent, root, occurrence))
}

fn verify_history(conn: &Connection) -> Result<()> {
    let mut history = conn.prepare("SELECT id, parent, root FROM revisions ORDER BY seq")?;
    let rows = history.query_map([], |r| {
        Ok((
            id(r.get(0)?),
            r.get::<_, Option<[u8; 16]>>(1)?.map(id),
            r.get(2)?,
        ))
    })?;
    let mut occurrences = HashSet::new();
    let mut earlier = HashMap::new();
    for row in rows {
        let (revision, parent, root) = row?;
        let occurrence = load_node(conn, root)?.occurrence;
        let consistent = match parent {
            Some(parent) => earlier.get(&parent) == Some(&occurrence),
            None => occurrences.insert(occurrence),
        };
        if !consistent {
            return Err(Error::Corrupt(
                "invalid revision ancestry or occurrence identity".into(),
            ));
        }
        earlier.insert(revision, occurrence);
    }
    Ok(())
}

pub(crate) fn keys<const N: usize>(conn: &Connection, query: &str) -> Result<Vec<[u8; N]>> {
    let mut stmt = conn.prepare(query)?;
    let rows = stmt.query_map([], |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub(crate) fn names(conn: &Connection, query: &str) -> Result<Vec<String>> {
    let mut stmt = conn.prepare(query)?;
    let rows = stmt.query_map([], |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    const PHASES: [CommitPhase; 5] = [
        CommitPhase::Blobs,
        CommitPhase::Node,
        CommitPhase::Revision,
        CommitPhase::Head,
        CommitPhase::Committed,
    ];

    fn pending_patch() -> Patch {
        let text = (0..256)
            .map(|i| format!("{i:04}{}", "文".repeat(256)))
            .collect();
        Patch {
            start: 0,
            end: 0,
            text,
        }
    }

    #[test]
    fn opens_v1_in_place_without_changing_version_roots_or_pinned_selections() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("workspace");
        fs::create_dir(&dir).unwrap();
        let conn = Connection::open(dir.join(DB)).unwrap();
        configure(&conn).unwrap();
        conn.pragma_update(None, "journal_mode", "WAL").unwrap();
        conn.pragma_update(None, "application_id", APPLICATION_ID)
            .unwrap();
        conn.pragma_update(None, "user_version", 1).unwrap();
        conn.execute_batch(include_str!("schema.sql")).unwrap();
        let workspace = Uuid::new_v4();
        conn.execute(
            "INSERT INTO workspace VALUES(1,?1,16384)",
            [workspace.as_bytes()],
        )
        .unwrap();
        let tx = conn.unchecked_transaction().unwrap();
        let before = save(
            &tx,
            OccurrenceId(Uuid::new_v4()),
            None,
            EditPlan::from_text("漢字 text", ChunkSize::KiB16),
            &mut |_| Ok(()),
        )
        .unwrap();
        tx.execute(
            "INSERT INTO branches VALUES ('main',?1)",
            [before.id.0.as_bytes()],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO pinned_references VALUES ('original',?1,?2,0,6)",
            params![before.id.0.as_bytes(), before.occurrence.0.as_bytes()],
        )
        .unwrap();
        tx.commit().unwrap();
        drop(conn);

        let migrated = Store::open(&dir).unwrap();
        assert_eq!(migrated.workspace_id(), workspace);
        assert_eq!(migrated.read(before.id).unwrap().revision, before);
        let quote = migrated.resolve("original").unwrap();
        assert_eq!(quote.text, "漢字");
        assert_eq!(migrated.origin(before.id).unwrap().source.kind, "legacy");
        let address = migrated.reference("original").unwrap().address;
        drop(migrated);
        let mut migrated = Store::open(&dir).unwrap();
        assert_eq!(
            migrated.reference(&address).unwrap().text.as_deref(),
            Some("漢字")
        );
        assert_eq!(migrated.verify().unwrap().pinned_references, 1);
        let backup = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|item| item.ok())
            .find(|item| {
                item.file_name()
                    .to_string_lossy()
                    .starts_with("m0-before-m1-")
            })
            .unwrap();
        let old =
            Connection::open_with_flags(backup.path(), OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        let version: u32 = old
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        assert_eq!(version, 1);
        let name: String = old
            .query_row("SELECT name FROM pinned_references", [], |row| row.get(0))
            .unwrap();
        assert_eq!(name, "original");
    }

    #[test]
    fn write_errors_roll_back_every_phase_before_commit() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("ws");
        let mut store = Store::init(&dir).unwrap();
        let initial = store.import("main", "original").unwrap().id;
        let before = store.verify().unwrap();
        for failure_phase in &PHASES[..4] {
            let failure = store.edit_with_hook("main", initial, &pending_patch(), |phase| {
                if phase == *failure_phase {
                    return Err(rusqlite::Error::SqliteFailure(
                        rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_IOERR_WRITE),
                        None,
                    )
                    .into());
                }
                Ok(())
            });
            assert!(matches!(failure, Err(Error::Sql(_))));
            assert_eq!(store.head("main").unwrap(), initial);
            assert_eq!(store.verify().unwrap(), before);
        }
        drop(store);
        let store = Store::open(&dir).unwrap();
        assert_eq!(store.read(initial).unwrap().text(), "original");
    }

    #[test]
    fn sqlite_full_keeps_previous_head_and_objects() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("ws");
        let mut store = Store::init(&dir).unwrap();
        let initial = store.import("main", "original").unwrap().id;
        let before = store.verify().unwrap();
        let pages: i64 = store
            .connection
            .pragma_query_value(None, "page_count", |r| r.get(0))
            .unwrap();
        store
            .connection
            .pragma_update(None, "max_page_count", pages)
            .unwrap();
        let failure = store.edit("main", initial, &pending_patch()).unwrap_err();
        assert_eq!(failure.code(), "disk_full");
        drop(store);
        let mut reopened = Store::open(&dir).unwrap();
        assert_eq!(reopened.head("main").unwrap(), initial);
        assert_eq!(reopened.read(initial).unwrap().text(), "original");
        assert_eq!(reopened.verify().unwrap(), before);
        assert!(reopened.edit("main", initial, &pending_patch()).is_ok());
    }

    #[test]
    fn abrupt_exit_before_and_after_sql_commit() {
        let tmp = tempfile::tempdir().unwrap();
        for phase in PHASES {
            let dir = tmp.path().join(format!("{phase:?}"));
            let mut store = Store::init(&dir).unwrap();
            let initial = store.import("main", "original").unwrap().id;
            let before = store.verify().unwrap();
            drop(store);
            let output = Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "store::tests::exit_worker",
                    "--ignored",
                    "--nocapture",
                ])
                .env("CAN_CONTENT_TEST_WORKSPACE", &dir)
                .env("CAN_CONTENT_TEST_PHASE", format!("{phase:?}"))
                .output()
                .unwrap();
            assert_eq!(
                output.status.code(),
                Some(75),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            if phase == CommitPhase::Head {
                assert!(dir.join("content.sqlite-wal").metadata().unwrap().len() > 32);
            }
            let mut reopened = Store::open(&dir).unwrap();
            let head = reopened.head("main").unwrap();
            assert_eq!(reopened.read(initial).unwrap().text(), "original");
            if phase == CommitPhase::Committed {
                assert_ne!(head, initial);
                assert_eq!(
                    reopened.read(head).unwrap().text(),
                    pending_patch().text + "original"
                );
                assert_eq!(reopened.verify().unwrap().revisions, before.revisions + 1);
            } else {
                assert_eq!(head, initial);
                assert_eq!(reopened.verify().unwrap(), before);
            }
        }
    }

    #[test]
    #[ignore = "worker invoked by abrupt_exit_before_and_after_sql_commit"]
    fn exit_worker() {
        let Ok(path) = std::env::var("CAN_CONTENT_TEST_WORKSPACE") else {
            return;
        };
        let stop = std::env::var("CAN_CONTENT_TEST_PHASE").unwrap();
        let mut store = Store::open(Path::new(&path)).unwrap();
        // Force large uncommitted changes to spill onto disk before the branch update.
        store
            .connection
            .pragma_update(None, "cache_size", 8)
            .unwrap();
        let initial = store.head("main").unwrap();
        store
            .edit_with_hook("main", initial, &pending_patch(), |phase| {
                if format!("{phase:?}") == stop {
                    std::process::exit(75);
                }
                Ok(())
            })
            .unwrap();
        panic!("did not hit fault point");
    }

    #[test]
    fn reports_schema_mismatch_and_detects_tampered_objects() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("ws");
        let mut store = Store::init(&dir).unwrap();
        let first = store.import("main", "fresh").unwrap();
        assert!(store
            .connection
            .execute("UPDATE blobs SET bytes = x'7374616c65'", [])
            .is_err());
        store
            .connection
            .execute_batch("DROP TRIGGER blobs_update; UPDATE blobs SET bytes = x'7374616c65';")
            .unwrap();
        assert_eq!(
            store.read(first.id).unwrap_err().code(),
            "corrupt_workspace"
        );
        assert_eq!(store.verify().unwrap_err().code(), "corrupt_workspace");
        store
            .connection
            .pragma_update(None, "user_version", 99)
            .unwrap();
        drop(store);
        assert!(matches!(Store::open(&dir), Err(Error::Unsupported(_))));
    }
}
