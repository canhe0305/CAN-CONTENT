use crate::{
    edit::{checked_range, replace_spans, slice_spans, Change},
    reference::{branch_key, resolve_id, resolve_reference, ExternalSelection},
    sources::digest,
    store::{begin, check_head, id, keys, revision_row, save, set_head, snapshot},
    EditPlan, Error, OccurrenceId, Result, Revision, RevisionId, Selection, Status, Store,
};
use rusqlite::{params, Connection};
use serde::Serialize;
use std::{collections::HashSet, ops::Range};
use unicode_segmentation::UnicodeSegmentation;
use uuid::Uuid;

/// A target-side change is versioned together with the text root and dependency statuses.
pub enum EmbedEdit<'a> {
    Insert { reference: &'a str, position: usize },
    Remove(Uuid),
    Refresh,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Embedded {
    pub slot: Uuid,
    pub position: usize,
    pub name: String,
    pub status: Status,
    pub selection: Option<Selection>,
    pub external: Option<ExternalSelection>,
    pub text: Option<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Composed {
    pub revision: Revision,
    pub text: String,
    pub embeds: Vec<Embedded>,
}

struct Slot {
    id: Uuid,
    at: usize,
    link: Uuid,
}

pub(crate) enum SlotChange {
    Insert { id: Uuid, at: usize, link: Uuid },
    Remove(Uuid),
}

impl Store {
    /// Moves an existing byte range without copying the underlying blobs. Destination is in the old text.
    pub fn move_text(
        &mut self,
        branch: &str,
        expected: RevisionId,
        range: Range<usize>,
        destination: usize,
    ) -> Result<Revision> {
        let tx = begin(&mut self.connection)?;
        check_head(&tx, branch, expected)?;
        let current = snapshot(&tx, expected)?;
        checked_range(current.text(), range.clone())?;
        checked_range(current.text(), destination..destination)?;
        if range.is_empty() || (range.start..=range.end).contains(&destination) {
            return Err(Error::Input(
                "move a nonempty selection to a position outside the selected range".into(),
            ));
        }
        let pieces = slice_spans(current.spans(), range.clone());
        let remaining = replace_spans(current.spans(), range.clone(), &[]);
        let at = if destination < range.start {
            destination
        } else {
            destination - range.len()
        };
        let plan = EditPlan {
            spans: replace_spans(&remaining, at..at, &pieces),
            new_blobs: Vec::new(),
        };
        let next = save(
            &tx,
            current.revision.occurrence,
            Some(expected),
            plan,
            &mut |_| Ok(()),
        )?;
        let change = Change {
            start: range.start,
            end: range.end,
            inserted: 0,
            destination: Some(destination),
        };
        change.record(&tx, next.id)?;
        freeze(&tx, self.workspace, expected, next.id, Some(change), None)?;
        set_head(&tx, branch, next.id)?;
        tx.commit()?;
        Ok(next)
    }

    pub fn edit_embeds(
        &mut self,
        branch: &str,
        expected: RevisionId,
        edit: EmbedEdit<'_>,
    ) -> Result<Revision> {
        let tx = begin(&mut self.connection)?;
        check_head(&tx, branch, expected)?;
        let current = snapshot(&tx, expected)?;
        let command = match edit {
            EmbedEdit::Insert {
                reference,
                position,
            } => {
                checked_range(current.text(), position..position)?;
                let link = resolve_reference(&tx, self.workspace, reference)?;
                reject_cycle(&tx, branch_key(&tx, branch)?, link.id)?;
                Some(SlotChange::Insert {
                    id: Uuid::new_v4(),
                    at: position,
                    link: link.id,
                })
            }
            EmbedEdit::Remove(slot) => Some(SlotChange::Remove(slot)),
            EmbedEdit::Refresh => None,
        };
        let plan = EditPlan {
            spans: current.spans().to_vec(),
            new_blobs: Vec::new(),
        };
        let next = save(
            &tx,
            current.revision.occurrence,
            Some(expected),
            plan,
            &mut |_| Ok(()),
        )?;
        freeze(&tx, self.workspace, expected, next.id, None, command)?;
        set_head(&tx, branch, next.id)?;
        tx.commit()?;
        Ok(next)
    }

    pub fn compose(&self, revision: RevisionId) -> Result<Composed> {
        let tx = self.connection.unchecked_transaction()?;
        compose(&tx, self.workspace, revision)
    }
}

pub(crate) fn freeze(
    conn: &Connection,
    workspace: Uuid,
    previous: RevisionId,
    next: RevisionId,
    edit: Option<Change>,
    command: Option<SlotChange>,
) -> Result<()> {
    let mut sql =
        conn.prepare("SELECT slot,position,link FROM embeds WHERE revision = ?1 ORDER BY ordinal")?;
    let mut slots = sql
        .query_map([previous.0.as_bytes()], |r| {
            Ok(Slot {
                id: Uuid::from_bytes(r.get(0)?),
                at: offset(r, 1)?,
                link: Uuid::from_bytes(r.get(2)?),
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    match command {
        Some(SlotChange::Insert { id, at, link }) => slots.push(Slot { id, at, link }),
        Some(SlotChange::Remove(key)) => {
            let before = slots.len();
            slots.retain(|slot| slot.id != key);
            if before == slots.len() {
                return Err(Error::Input(format!("unknown embed slot: {key}")));
            }
        }
        None => {}
    }
    if slots.is_empty() {
        return Ok(());
    }
    if let Some(change) = edit {
        let edited = snapshot(conn, next)?;
        for slot in &mut slots {
            let point = change.point(slot.at);
            slot.at = if checked_range(edited.text(), point..point).is_ok() {
                point
            } else {
                // A new combining mark can merge the graphemes on either side of a slot.
                edited
                    .text()
                    .grapheme_indices(true)
                    .map(|(at, _)| at)
                    .take_while(|at| *at < point)
                    .last()
                    .unwrap_or(0)
            };
        }
    }
    let mut insert =
        conn.prepare("INSERT INTO embeds VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)")?;
    for (ordinal, slot) in slots.into_iter().enumerate() {
        let resolved = resolve_id(conn, workspace, slot.link)?;
        let selection = resolved.selection;
        let external = resolved.external;
        let source_revision = selection.as_ref().map(|s| *s.revision.0.as_bytes());
        let start = selection
            .as_ref()
            .map(|s| s.start)
            .or_else(|| external.as_ref().map(|s| s.start));
        let end = selection
            .as_ref()
            .map(|s| s.end)
            .or_else(|| external.as_ref().map(|s| s.end));
        let external_hash = external
            .as_ref()
            .map(|s| s.fingerprint.parse::<blake3::Hash>())
            .transpose()
            .map_err(|_| Error::Corrupt("invalid external fingerprint".into()))?
            .map(|h| *h.as_bytes());
        let external_text = external.and(resolved.text);
        let external_quote_hash = external_text.as_deref().map(digest);
        insert.execute(params![
            next.0.as_bytes(),
            slot.id.as_bytes(),
            slot.at as i64,
            ordinal as i64,
            slot.link.as_bytes(),
            resolved.status.as_str(),
            source_revision,
            start.map(|v| v as i64),
            end.map(|v| v as i64),
            external_hash,
            external_text,
            external_quote_hash
        ])?;
    }
    Ok(())
}

fn reject_cycle(conn: &Connection, target: Uuid, link: Uuid) -> Result<()> {
    let start: Option<[u8; 16]> = conn.query_row(
        "SELECT branch FROM links WHERE id = ?1",
        [link.as_bytes()],
        |r| r.get(0),
    )?;
    let mut stack: Vec<_> = start.into_iter().collect();
    let mut seen = HashSet::new();
    let mut outgoing = conn.prepare(
        "SELECT l.branch FROM branch_keys k JOIN branches b ON b.name = k.name
         JOIN embeds e ON e.revision = b.head JOIN links l ON l.id = e.link
         WHERE k.id = ?1 AND l.mode = 'live'",
    )?;
    while let Some(branch) = stack.pop() {
        if branch == *target.as_bytes() {
            return Err(Error::Input(
                "embedding this live reference would create a cycle".into(),
            ));
        }
        if seen.insert(branch) {
            for next in outgoing.query_map([branch], |r| r.get(0))? {
                stack.push(next?);
            }
        }
    }
    Ok(())
}

fn offset(row: &rusqlite::Row<'_>, index: usize) -> rusqlite::Result<usize> {
    let v: i64 = row.get(index)?;
    usize::try_from(v).map_err(|_| rusqlite::Error::IntegralValueOutOfRange(index, v))
}

fn compose(conn: &Connection, workspace: Uuid, revision: RevisionId) -> Result<Composed> {
    let snapshot = snapshot(conn, revision)?;
    let embeds = read_slots(conn, workspace, revision)?;
    let mut output = String::new();
    let mut cursor = 0;
    for embedded in &embeds {
        checked_range(snapshot.text(), embedded.position..embedded.position)
            .map_err(|_| Error::Corrupt("invalid embed position".into()))?;
        output.push_str(&snapshot.text()[cursor..embedded.position]);
        if let Some(text) = &embedded.text {
            output.push_str(text);
        }
        cursor = embedded.position;
    }
    output.push_str(&snapshot.text()[cursor..]);
    Ok(Composed {
        revision: snapshot.revision,
        text: output,
        embeds,
    })
}

fn read_slots(conn: &Connection, workspace: Uuid, revision: RevisionId) -> Result<Vec<Embedded>> {
    let mut stmt = conn.prepare(
        "SELECT e.slot,e.position,l.name,e.status,e.source_revision,e.source_start,e.source_end,
                e.external_hash,e.external_text,e.external_quote_hash,l.source,l.occurrence
         FROM embeds e JOIN links l ON l.id=e.link WHERE e.revision=?1 ORDER BY e.position,e.ordinal",
    )?;
    let mut rows = stmt.query([revision.0.as_bytes()])?;
    let mut slots = Vec::new();
    while let Some(row) = rows.next()? {
        let status = match row.get::<_, String>(3)?.as_str() {
            "resolved" => Status::Resolved,
            "ambiguous" => Status::Ambiguous,
            "missing" => Status::Missing,
            "inaccessible" => Status::Inaccessible,
            _ => return Err(Error::Corrupt("invalid dependency status".into())),
        };
        let mut embed = Embedded {
            slot: Uuid::from_bytes(row.get(0)?),
            position: offset(row, 1)?,
            name: row.get(2)?,
            status,
            selection: None,
            external: None,
            text: None,
        };
        if status == Status::Resolved {
            let (start, end) = (offset(row, 5)?, offset(row, 6)?);
            if let Some(key) = row.get::<_, Option<[u8; 16]>>(4)? {
                let pinned = snapshot(conn, id(key))?;
                let occurrence = OccurrenceId(Uuid::from_bytes(row.get(11)?));
                if occurrence != pinned.revision.occurrence {
                    return Err(Error::Corrupt("dependency identity mismatch".into()));
                }
                embed.text = Some(
                    checked_range(pinned.text(), start..end)
                        .map_err(|_| Error::Corrupt("invalid dependency range".into()))?
                        .into(),
                );
                embed.selection = Some(Selection {
                    workspace,
                    revision: id(key),
                    occurrence,
                    start,
                    end,
                });
            } else {
                let text: String = row.get(8)?;
                let expected: [u8; 32] = row.get(9)?;
                if expected != digest(&text) || Some(text.len()) != end.checked_sub(start) {
                    return Err(Error::Corrupt(
                        "external dependency excerpt hash or length mismatch".into(),
                    ));
                }
                let fingerprint: [u8; 32] = row.get(7)?;
                embed.text = Some(text);
                embed.external = Some(ExternalSelection {
                    source: Uuid::from_bytes(row.get(10)?),
                    fingerprint: blake3::Hash::from_bytes(fingerprint).to_hex().to_string(),
                    start,
                    end,
                });
            }
        }
        slots.push(embed);
    }
    Ok(slots)
}

pub(crate) fn verify_embeds(conn: &Connection, workspace: Uuid) -> Result<()> {
    let invalid = conn.query_row(
        "SELECT EXISTS(
            SELECT 1 FROM embeds e JOIN revisions r ON r.id=e.revision
            JOIN revisions s ON s.id=e.source_revision WHERE s.seq >= r.seq
         )",
        [],
        |r| r.get::<_, bool>(0),
    )?;
    if invalid {
        return Err(Error::Corrupt(
            "dependency points to the same or a later revision".into(),
        ));
    }
    for key in keys::<16>(conn, "SELECT DISTINCT revision FROM embeds")? {
        compose(conn, workspace, id(key))?;
    }
    for key in keys::<16>(conn, "SELECT id FROM branch_keys WHERE name IS NOT NULL")? {
        let key = Uuid::from_bytes(key);
        let mut sql = conn.prepare(
            "SELECT e.link FROM branch_keys k JOIN branches b ON b.name=k.name
             JOIN embeds e ON e.revision=b.head JOIN links l ON l.id=e.link
             WHERE k.id=?1 AND l.mode='live'",
        )?;
        for link in sql.query_map([key.as_bytes()], |r| r.get(0))? {
            reject_cycle(conn, key, Uuid::from_bytes(link?))
                .map_err(|e| Error::Corrupt(e.to_string()))?;
        }
    }
    let orphaned = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM branches b LEFT JOIN branch_keys k ON k.name=b.name WHERE k.id IS NULL)",
        [], |r| r.get(0),
    )?;
    if orphaned {
        return Err(Error::Corrupt("missing branch identity".into()));
    }
    for key in keys::<16>(conn, "SELECT revision FROM changes")? {
        let child = id(key);
        let (parent, _) = revision_row(conn, child)?;
        let parent =
            parent.ok_or_else(|| Error::Corrupt("initial revision has an edit map".into()))?;
        let before = snapshot(conn, parent)?;
        let after = snapshot(conn, child)?;
        let change = Change::load(conn, child)?.expect("row selected above");
        let matches = validate_change(before.text(), after.text(), change)?;
        if !matches {
            return Err(Error::Corrupt(
                "edit map does not describe its revision".into(),
            ));
        }
    }
    Ok(())
}

fn validate_change(before: &str, after: &str, change: Change) -> Result<bool> {
    let range = change.start..change.end;
    let removed = checked_range(before, range.clone())
        .map_err(|_| Error::Corrupt("invalid edit map range".into()))?;
    if let Some(to) = change.destination {
        checked_range(before, to..to).map_err(|_| Error::Corrupt("invalid move point".into()))?;
        if range.is_empty() || (range.start..=range.end).contains(&to) || change.inserted != 0 {
            return Ok(false);
        }
        let expected = if to < range.start {
            [
                &before[..to],
                removed,
                &before[to..range.start],
                &before[range.end..],
            ]
            .concat()
        } else {
            [
                &before[..range.start],
                &before[range.end..to],
                removed,
                &before[to..],
            ]
            .concat()
        };
        Ok(expected == after)
    } else {
        let len = (before.len() - range.len()).checked_add(change.inserted);
        Ok(len == Some(after.len())
            && after.starts_with(&before[..range.start])
            && after.ends_with(&before[range.end..]))
    }
}
