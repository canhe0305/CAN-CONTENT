use crate::{OccurrenceId, RevisionId};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// A grapheme-aligned UTF-8 range in one immutable occurrence and revision.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Selection {
    pub workspace: Uuid,
    pub revision: RevisionId,
    pub occurrence: OccurrenceId,
    pub start: usize,
    pub end: usize,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct PinnedReference {
    pub name: String,
    pub selection: Selection,
    pub text: String,
}

use crate::{
    edit::{checked_range, slice_spans, Change},
    sources::{self, digest, read_external},
    store::{
        begin, check_head, head, id, insert_branch, names, require_new_name, revision_id,
        revision_row, save, snapshot, validate_name,
    },
    EditPlan, Error, Result, Revision, Store,
};
use rusqlite::{params, Connection, OptionalExtension};
use std::{collections::HashMap, ops::Range};

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LinkMode {
    Pinned,
    Live,
    External,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Resolved,
    Ambiguous,
    Missing,
    Inaccessible,
}

impl Status {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Resolved => "resolved",
            Self::Ambiguous => "ambiguous",
            Self::Missing => "missing",
            Self::Inaccessible => "inaccessible",
        }
    }
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct ExternalSelection {
    pub source: Uuid,
    pub fingerprint: String,
    pub start: usize,
    pub end: usize,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct Reference {
    pub id: Uuid,
    pub address: String,
    pub name: String,
    pub mode: LinkMode,
    pub status: Status,
    pub selection: Option<Selection>,
    pub external: Option<ExternalSelection>,
    pub text: Option<String>,
}

struct Link {
    id: Uuid,
    name: String,
    mode: LinkMode,
    anchor: Option<(RevisionId, OccurrenceId)>,
    range: Range<usize>,
    branch: Option<Uuid>,
    external: Option<ExternalAnchor>,
}

struct ExternalAnchor {
    source: Uuid,
    original: [u8; 32],
    text: String,
    prefix: String,
    suffix: String,
}

impl Store {
    pub fn pin(&mut self, name: &str, from: &str, range: Range<usize>) -> Result<PinnedReference> {
        let tx = begin(&mut self.connection)?;
        let anchor = revision_id(&tx, from)?;
        let link = insert_native(&tx, name, anchor, range, None)?;
        let reference = resolve_link(&tx, self.workspace, &link)?;
        let pinned = as_pinned(reference)?;
        tx.commit()?;
        Ok(pinned)
    }

    pub fn resolve(&self, name: &str) -> Result<PinnedReference> {
        as_pinned(self.reference(name)?)
    }

    pub fn reference(&self, name_or_uri: &str) -> Result<Reference> {
        let tx = self.connection.unchecked_transaction()?;
        let link = link_by_selector(&tx, self.workspace, name_or_uri)?;
        resolve_link(&tx, self.workspace, &link)
    }

    pub fn follow(
        &mut self,
        name: &str,
        branch: &str,
        expected: RevisionId,
        range: Range<usize>,
    ) -> Result<Reference> {
        if range.is_empty() {
            return Err(Error::Input(
                "live reference requires a nonempty selection".into(),
            ));
        }
        let tx = begin(&mut self.connection)?;
        check_head(&tx, branch, expected)?;
        let key = branch_key(&tx, branch)?;
        let link = insert_native(&tx, name, expected, range, Some(key))?;
        let reference = resolve_link(&tx, self.workspace, &link)?;
        tx.commit()?;
        Ok(reference)
    }

    pub fn quote_external(
        &mut self,
        name: &str,
        source: Uuid,
        range: Range<usize>,
    ) -> Result<Reference> {
        self.quote_external_checked(name, source, range, None)
    }

    pub fn quote_external_checked(
        &mut self,
        name: &str,
        source: Uuid,
        range: Range<usize>,
        expected_hash: Option<&str>,
    ) -> Result<Reference> {
        validate_name(name)?;
        if range.is_empty() {
            return Err(Error::Input(
                "external reference requires a nonempty selection".into(),
            ));
        }
        let tx = begin(&mut self.connection)?;
        let text = read_external(&tx, source)?
            .map_err(|status| Error::Input(format!("external source is {status:?}")))?;
        if expected_hash
            .is_some_and(|expected| expected != blake3::hash(text.as_bytes()).to_hex().as_str())
        {
            return Err(Error::Input(
                "external text changed; redo the search or selection".into(),
            ));
        }
        let selected = checked_range(&text, range.clone())?;
        let prefix_start = text.ceil_char_boundary(range.start.saturating_sub(48));
        let suffix_end = text.floor_char_boundary(range.end.saturating_add(48).min(text.len()));
        let key = Uuid::new_v4();
        let changed = tx.execute(
            "INSERT INTO links (id,name,mode,start,end,source,fingerprint,exact,prefix,suffix)
             VALUES (?1,?2,'external',?3,?4,?5,?6,?7,?8,?9) ON CONFLICT(name) DO NOTHING",
            params![
                key.as_bytes(),
                name,
                range.start as i64,
                range.end as i64,
                source.as_bytes(),
                digest(&text),
                selected,
                &text[prefix_start..range.start],
                &text[range.end..suffix_end]
            ],
        )?;
        require_new_name(changed, name)?;
        let link = link_by_selector(&tx, self.workspace, name)?;
        let reference = resolve_link(&tx, self.workspace, &link)?;
        if reference.status != Status::Resolved
            || reference.external.as_ref().map(|s| s.fingerprint.as_str())
                != Some(blake3::hash(text.as_bytes()).to_hex().as_str())
        {
            return Err(Error::Input(
                "external source changed during selection; read it again".into(),
            ));
        }
        tx.commit()?;
        Ok(reference)
    }

    /// Creates an independent occurrence, reusing the selected spans and recording derivation.
    pub fn copy_selection(
        &mut self,
        branch: &str,
        from: &str,
        range: Range<usize>,
    ) -> Result<Revision> {
        validate_name(branch)?;
        let tx = begin(&mut self.connection)?;
        let original = revision_id(&tx, from)?;
        let tree = snapshot(&tx, original)?;
        let selected = checked_range(tree.text(), range.clone())?;
        let plan = EditPlan {
            spans: slice_spans(tree.spans(), range.clone()),
            new_blobs: Vec::new(),
        };
        let revision = save(&tx, OccurrenceId(Uuid::new_v4()), None, plan, &mut |_| {
            Ok(())
        })?;
        insert_branch(&tx, branch, revision.id)?;
        crate::managed::inherit_assets(&tx, original, revision.id)?;
        sources::record_copy(&tx, &revision, original, range, selected)?;
        tx.commit()?;
        Ok(revision)
    }

    pub fn rename_branch(&mut self, old: &str, new: &str) -> Result<Uuid> {
        validate_name(new)?;
        let tx = begin(&mut self.connection)?;
        let key = branch_key(&tx, old)?;
        if crate::store::find_branch(&tx, new)?.is_some() {
            return Err(Error::Input(format!("branch already exists: {new}")));
        }
        tx.execute("UPDATE branches SET name = ?1 WHERE name = ?2", [new, old])?;
        tx.commit()?;
        Ok(key)
    }

    pub fn drop_branch(&mut self, name: &str, expected: RevisionId) -> Result<()> {
        let tx = begin(&mut self.connection)?;
        check_head(&tx, name, expected)?;
        tx.execute("DELETE FROM branches WHERE name = ?1", [name])?;
        tx.commit()?;
        Ok(())
    }
}

pub(crate) fn branch_key(conn: &Connection, branch: &str) -> Result<Uuid> {
    conn.query_row(
        "SELECT id FROM branch_keys WHERE name = ?1",
        [branch],
        |r| Ok(Uuid::from_bytes(r.get(0)?)),
    )
    .optional()?
    .ok_or_else(|| Error::Input(format!("unknown branch: {branch}")))
}

pub(crate) fn address_id(workspace: Uuid, selector: &str) -> Result<Option<[u8; 16]>> {
    let Some(tail) = selector.strip_prefix("can-content://workspace/") else {
        return Ok(None);
    };
    let (key, link) = tail
        .split_once("/ref/")
        .ok_or_else(|| Error::Input("malformed reference address".into()))?;
    if key.parse::<Uuid>().ok() != Some(workspace) {
        return Err(Error::Input(
            "reference belongs to a different workspace".into(),
        ));
    }
    let key: Uuid = link
        .parse()
        .map_err(|_| Error::Input("invalid reference identity".into()))?;
    Ok(Some(*key.as_bytes()))
}

fn as_pinned(reference: Reference) -> Result<PinnedReference> {
    if reference.mode == LinkMode::Pinned {
        if let (Some(selection), Some(text)) = (reference.selection, reference.text) {
            return Ok(PinnedReference {
                name: reference.name,
                selection,
                text,
            });
        }
    }
    Err(Error::Input("expected a pinned reference".into()))
}

pub(crate) fn share_link(
    conn: &Connection,
    key: Uuid,
    name: &str,
    expected: RevisionId,
    range: Range<usize>,
) -> Result<Uuid> {
    if range.is_empty() {
        return Err(Error::Input("select nonempty text".into()));
    }
    Ok(insert_native(conn, name, expected, range, Some(key))?.id)
}

fn insert_native(
    conn: &Connection,
    name: &str,
    anchor: RevisionId,
    range: Range<usize>,
    branch: Option<Uuid>,
) -> Result<Link> {
    validate_name(name)?;
    let initial = snapshot(conn, anchor)?;
    checked_range(initial.text(), range.clone())?;
    let mode = if branch.is_some() {
        LinkMode::Live
    } else {
        LinkMode::Pinned
    };
    let kind = if branch.is_some() { "live" } else { "pinned" };
    let key = Uuid::new_v4();
    let changed = conn.execute(
        "INSERT INTO links (id,name,mode,revision,occurrence,start,end,branch)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8) ON CONFLICT(name) DO NOTHING",
        params![
            key.as_bytes(),
            name,
            kind,
            anchor.0.as_bytes(),
            initial.revision.occurrence.0.as_bytes(),
            range.start as i64,
            range.end as i64,
            branch.map(|v| *v.as_bytes())
        ],
    )?;
    require_new_name(changed, name)?;
    Ok(Link {
        id: key,
        name: name.into(),
        mode,
        anchor: Some((anchor, initial.revision.occurrence)),
        range,
        branch,
        external: None,
    })
}

fn link_by_selector(conn: &Connection, workspace: Uuid, selector: &str) -> Result<Link> {
    let key = address_id(workspace, selector)?;
    conn.query_row(
        "SELECT id,name,mode,revision,occurrence,start,end,branch,source,fingerprint,exact,prefix,suffix
         FROM links WHERE (?2 IS NULL AND name = ?1) OR id = ?2",
        params![selector, key], |row| {
        let mode = match row.get::<_, String>(2)?.as_str() {
            "pinned" => LinkMode::Pinned,
            "live" => LinkMode::Live,
            "external" => LinkMode::External,
            _ => return Err(rusqlite::Error::InvalidQuery),
        };
        let anchor = if mode == LinkMode::External { None } else {
            Some((id(row.get(3)?), OccurrenceId(Uuid::from_bytes(row.get(4)?))))
        };
        let external = if mode == LinkMode::External {
            Some(ExternalAnchor {
                source: Uuid::from_bytes(row.get(8)?), original: row.get(9)?, text: row.get(10)?,
                prefix: row.get(11)?, suffix: row.get(12)?,
            })
        } else { None };
        let position = |index| {
            let value: i64 = row.get(index)?;
            usize::try_from(value).map_err(|_| rusqlite::Error::IntegralValueOutOfRange(index, value))
        };
        Ok(Link { id: Uuid::from_bytes(row.get(0)?), name: row.get(1)?, mode, anchor,
                  range: position(5)?..position(6)?, branch: row.get::<_, Option<[u8; 16]>>(7)?.map(Uuid::from_bytes),
                  external })
    }).optional()?.ok_or_else(|| Error::Input(format!("unknown reference: {selector}")))
}

pub(crate) fn resolve_reference(
    conn: &Connection,
    workspace: Uuid,
    name_or_uri: &str,
) -> Result<Reference> {
    resolve_link(
        conn,
        workspace,
        &link_by_selector(conn, workspace, name_or_uri)?,
    )
}

pub(crate) fn resolve_id(conn: &Connection, workspace: Uuid, key: Uuid) -> Result<Reference> {
    resolve_reference(conn, workspace, &address(workspace, key))
}

fn address(workspace: Uuid, key: Uuid) -> String {
    format!("can-content://workspace/{workspace}/ref/{key}")
}

fn resolve_link(conn: &Connection, workspace: Uuid, link: &Link) -> Result<Reference> {
    resolve_at(conn, workspace, link, None, None)
}

/// A historical projection follows the original anchor to an explicit revision,
/// even when the branch has since been removed. Pinned references stay pinned.
pub(crate) fn historical_reference(
    conn: &Connection,
    workspace: Uuid,
    key: Uuid,
    at: RevisionId,
) -> Result<Reference> {
    let link = link_by_selector(conn, workspace, &address(workspace, key))?;
    if link.mode == LinkMode::External {
        return Err(Error::Unsupported(
            "external text has no native history".into(),
        ));
    }
    resolve_at(conn, workspace, &link, Some(at), None)
}

fn resolve_at(
    conn: &Connection,
    workspace: Uuid,
    link: &Link,
    at: Option<RevisionId>,
    mut batch: Option<&mut SourceBatch>,
) -> Result<Reference> {
    let mut result = Reference {
        id: link.id,
        address: address(workspace, link.id),
        name: link.name.clone(),
        mode: link.mode,
        status: Status::Resolved,
        selection: None,
        external: None,
        text: None,
    };
    if let Some(anchor) = &link.external {
        match read_external(conn, anchor.source)? {
            Ok(text) => match external_range(anchor, link.range.clone(), &text) {
                Ok(range) => {
                    result.external = Some(ExternalSelection {
                        source: anchor.source,
                        fingerprint: blake3::hash(text.as_bytes()).to_hex().to_string(),
                        start: range.start,
                        end: range.end,
                    });
                    result.text = Some(text[range].into());
                }
                Err(status) => result.status = status,
            },
            Err(status) => result.status = status,
        }
        return Ok(result);
    }
    let (original, occurrence) = link
        .anchor
        .ok_or_else(|| Error::Corrupt("missing native reference anchor".into()))?;
    let mut revision = original;
    let mut range = link.range.clone();
    if let Some(branch) = link.branch {
        if let Some(target) = at {
            revision = target;
        } else {
            let name: Option<String> = conn.query_row(
                "SELECT name FROM branch_keys WHERE id = ?1",
                [branch.as_bytes()],
                |r| r.get(0),
            )?;
            let Some(name) = name else {
                result.status = Status::Missing;
                return Ok(result);
            };
            revision = head(conn, &name)?;
        }
        let mapped = match batch.as_deref_mut() {
            Some(b) => b.path.map(conn, original, range)?,
            None => HistoryPath::new(revision).map(conn, original, range)?,
        };
        match mapped {
            Ok(mapped) => range = mapped,
            Err(status) => {
                result.status = status;
                return Ok(result);
            }
        }
    }
    let owned;
    let current = if let Some(b) = batch {
        &b.snapshot
    } else {
        owned = snapshot(conn, revision)?;
        &owned
    };
    if current.revision.occurrence != occurrence {
        return Err(Error::Corrupt(
            "reference points to a different occurrence".into(),
        ));
    }
    let Ok(text) = checked_range(current.text(), range.clone()) else {
        if link.mode == LinkMode::Live {
            result.status = Status::Ambiguous;
            return Ok(result);
        }
        return Err(Error::Corrupt(
            "pinned reference contains an invalid range".into(),
        ));
    };
    result.selection = Some(Selection {
        workspace,
        revision,
        occurrence,
        start: range.start,
        end: range.end,
    });
    result.text = Some(text.into());
    Ok(result)
}

/// Scoped to a single SQLite read transaction and a single branch head.
pub(crate) struct SourceBatch {
    snapshot: crate::Snapshot,
    path: HistoryPath,
}
impl SourceBatch {
    pub(crate) fn new(conn: &Connection, revision: RevisionId) -> Result<Self> {
        Ok(Self {
            snapshot: snapshot(conn, revision)?,
            path: HistoryPath::new(revision),
        })
    }

    pub(crate) fn resolve(
        &mut self,
        conn: &Connection,
        workspace: Uuid,
        key: Uuid,
    ) -> Result<Reference> {
        let link = link_by_selector(conn, workspace, &address(workspace, key))?;
        if link.mode != LinkMode::Live {
            return Err(Error::Input("expected a live form source".into()));
        }
        resolve_at(
            conn,
            workspace,
            &link,
            Some(self.snapshot.revision.id),
            Some(self),
        )
    }
}

// Walk backwards once, even when the requested anchors have different ages.
// For each original revision remember how many newer changes to replay.
struct HistoryPath {
    cursor: RevisionId,
    offsets: HashMap<RevisionId, usize>,
    changes: Vec<Change>,
    stopped: Option<Status>,
}

impl HistoryPath {
    fn new(head: RevisionId) -> Self {
        Self {
            cursor: head,
            offsets: HashMap::from([(head, 0)]),
            changes: Vec::new(),
            stopped: None,
        }
    }
    fn map(
        &mut self,
        conn: &Connection,
        original: RevisionId,
        mut range: Range<usize>,
    ) -> Result<std::result::Result<Range<usize>, Status>> {
        while !self.offsets.contains_key(&original) {
            if let Some(status) = self.stopped {
                return Ok(Err(status));
            }
            let (parent, root) = revision_row(conn, self.cursor)?;
            let Some(parent) = parent else {
                self.stopped = Some(Status::Missing);
                return Ok(Err(Status::Missing));
            };
            if let Some(change) = Change::load(conn, self.cursor)? {
                self.changes.push(change);
            } else if revision_row(conn, parent)?.1 != root {
                self.stopped = Some(Status::Ambiguous);
                return Ok(Err(Status::Ambiguous));
            }
            if self.offsets.insert(parent, self.changes.len()).is_some() {
                return Err(Error::Corrupt("cycle in revision history".into()));
            }
            self.cursor = parent;
        }
        for change in self.changes[..self.offsets[&original]].iter().rev() {
            match change.selection(range) {
                Ok(rebased) => range = rebased,
                Err(status) => return Ok(Err(status)),
            }
        }
        Ok(Ok(range))
    }
}

fn external_range(
    anchor: &ExternalAnchor,
    original_range: Range<usize>,
    text: &str,
) -> std::result::Result<Range<usize>, Status> {
    if digest(text) == anchor.original {
        return if checked_range(text, original_range.clone()).ok() == Some(anchor.text.as_str()) {
            Ok(original_range)
        } else {
            Err(Status::Missing)
        };
    }
    let mut exact_count = 0;
    let mut context_match = None;
    let mut cursor = 0;
    while let Some(found) = text[cursor..].find(&anchor.text) {
        let start = cursor + found;
        let end = start + anchor.text.len();
        cursor = start + text[start..].chars().next().unwrap().len_utf8();
        if checked_range(text, start..end).is_err() {
            continue;
        }
        exact_count += 1;
        if text[..start].ends_with(&anchor.prefix) && text[end..].starts_with(&anchor.suffix) {
            if context_match.is_some() {
                return Err(Status::Ambiguous);
            }
            context_match = Some(start..end);
        }
    }
    context_match.ok_or(if exact_count > 1 {
        Status::Ambiguous
    } else {
        Status::Missing
    })
}

pub(crate) fn verify_links(conn: &Connection, workspace: Uuid) -> Result<()> {
    for name in names(conn, "SELECT name FROM links")? {
        let link = link_by_selector(conn, workspace, &name)?;
        if let Some((revision, occurrence)) = link.anchor {
            let initial = snapshot(conn, revision)?;
            if initial.revision.occurrence != occurrence
                || checked_range(initial.text(), link.range).is_err()
            {
                return Err(Error::Corrupt("invalid native reference anchor".into()));
            }
        } else if let Some(anchor) = link.external {
            if anchor.text.is_empty()
                || link.range.len() != anchor.text.len()
                || sources::source(conn, anchor.source)?.kind != "external"
            {
                return Err(Error::Corrupt("invalid external reference anchor".into()));
            }
        }
    }
    Ok(())
}
