//! Stable, single-source bindings for native form objects. Layout is owned by
//! the form, never represented as a mutation of its source text.
use crate::{
    reference::{historical_reference, resolve_id, resolve_reference},
    store::{apply_patch, begin, check_head},
    utf16_to_utf8, Error, LinkMode, Patch, Reference, Result, RevisionId, Status, Store,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::{ops::Range, str::FromStr};
use unicode_segmentation::UnicodeSegmentation;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ObjectKind {
    Text,
    Cell,
    TextBox,
}

impl ObjectKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Text => "text",
            Self::Cell => "cell",
            Self::TextBox => "text-box",
        }
    }
}

impl FromStr for ObjectKind {
    type Err = Error;
    fn from_str(value: &str) -> Result<Self> {
        match value {
            "text" => Ok(Self::Text),
            "cell" => Ok(Self::Cell),
            "text-box" => Ok(Self::TextBox),
            _ => Err(Error::Input("expected text, cell or text-box".into())),
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub enum Access {
    ReadOnly,
    WriteSource { expected: RevisionId },
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Binding {
    pub id: Uuid,
    pub kind: ObjectKind,
    pub link: Uuid,
    pub writable: bool,
    /// Resolved from the stable branch key, never supplied by a view.
    pub branch: Option<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Projection {
    pub object: Binding,
    pub source: Reference,
    /// Effective write permission, distinct from the stored intent.
    pub editable: bool,
}

pub(crate) const SELECT: &str = "SELECT o.id,o.kind,o.link,o.writable,b.name
    FROM mapped_objects o JOIN links l ON o.link=l.id
    LEFT JOIN branch_keys b ON b.id=l.branch";

pub(crate) fn binding(row: &rusqlite::Row<'_>) -> rusqlite::Result<Binding> {
    let kind: String = row.get(1)?;
    Ok(Binding {
        id: Uuid::from_bytes(row.get(0)?),
        kind: kind.parse().map_err(|_| rusqlite::Error::InvalidQuery)?,
        link: Uuid::from_bytes(row.get(2)?),
        writable: row.get(3)?,
        branch: row.get(4)?,
    })
}

pub(crate) fn verify_objects(conn: &Connection) -> Result<()> {
    let invalid: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM mapped_objects o JOIN links l ON o.link=l.id
          WHERE o.writable=1 AND (l.mode!='live' OR l.end<=l.start))",
        [],
        |row| row.get(0),
    )?;
    if invalid {
        return Err(Error::Corrupt("invalid object write permission".into()));
    }
    Ok(())
}

fn lookup(conn: &Connection, id: Uuid) -> Result<Binding> {
    conn.query_row(&format!("{SELECT} WHERE o.id=?1"), [id.as_bytes()], binding)
        .optional()?
        .ok_or_else(|| Error::Input(format!("unknown object: {id}")))
}

fn project(
    conn: &Connection,
    workspace: Uuid,
    object: Binding,
    at: Option<RevisionId>,
) -> Result<Projection> {
    let source = match at {
        Some(revision) => historical_reference(conn, workspace, object.link, revision)?,
        None => resolve_id(conn, workspace, object.link)?,
    };
    from_source(conn, object, source, at.is_none())
}

pub(crate) fn from_source(
    conn: &Connection,
    object: Binding,
    source: Reference,
    live: bool,
) -> Result<Projection> {
    // An embedded quotation between the endpoints has no contiguous inverse
    // in the composed view. Never consume or reposition it via a form edit.
    let editable = if let Some(s) = &source.selection {
        live && object.writable && object.branch.is_some()
            && source.mode == LinkMode::Live && source.status == Status::Resolved
            && s.start < s.end && !conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM embeds WHERE revision=?1 AND position>?2 AND position<?3)",
                params![s.revision.0.as_bytes(), s.start as i64, s.end as i64], |r| r.get::<_,bool>(0))?
    } else {
        false
    };
    Ok(Projection {
        object,
        source,
        editable,
    })
}

impl Store {
    /// Binding adds no text revision and never duplicates the referenced data.
    pub fn bind_object(
        &mut self,
        selector: &str,
        kind: ObjectKind,
        access: Access,
    ) -> Result<Projection> {
        let tx = begin(&mut self.connection)?;
        let source = resolve_reference(&tx, self.workspace, selector)?;
        let id = Uuid::new_v4();
        let writable = matches!(access, Access::WriteSource { .. });
        tx.execute(
            "INSERT INTO mapped_objects(id,kind,link,writable) VALUES(?1,?2,?3,?4)",
            params![id.as_bytes(), kind.as_str(), source.id.as_bytes(), writable],
        )?;
        let object = lookup(&tx, id)?;
        if let Access::WriteSource { expected } = access {
            let branch = object.branch.as_deref().ok_or_else(read_only)?;
            check_head(&tx, branch, expected)?;
        }
        let view = project(&tx, self.workspace, object, None)?;
        if writable && !view.editable {
            return Err(read_only());
        }
        tx.commit()?;
        Ok(view)
    }

    /// Enumerate identities without reading referenced documents or external files.
    pub fn objects(&self) -> Result<Vec<Binding>> {
        let mut stmt = self
            .connection
            .prepare(&format!("{SELECT} ORDER BY o.id"))?;
        let rows = stmt.query_map([], binding)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn project_object(&self, id: Uuid, at: Option<RevisionId>) -> Result<Projection> {
        let tx = self.connection.unchecked_transaction()?;
        project(&tx, self.workspace, lookup(&tx, id)?, at)
    }

    /// The optional range is relative to the displayed object, in UTF-16 units.
    /// Omit it to replace the entire value. No caller-provided source offsets.
    pub fn edit_object(
        &mut self,
        id: Uuid,
        expected: RevisionId,
        range: Option<Range<usize>>,
        text: &str,
    ) -> Result<Projection> {
        let tx = begin(&mut self.connection)?;
        let object = lookup(&tx, id)?;
        if !object.writable {
            return Err(read_only());
        }
        check_head(
            &tx,
            object.branch.as_deref().ok_or_else(read_only)?,
            expected,
        )?;
        let view = project(&tx, self.workspace, object, None)?;
        if !view.editable {
            return Err(read_only());
        }
        let source = view.source.selection.as_ref().ok_or_else(read_only)?;
        let old = view.source.text.as_deref().ok_or_else(read_only)?;
        let local = match range {
            Some(units) => utf16_to_utf8(old, units)?,
            None => 0..old.len(),
        };
        if &old[local.clone()] == text {
            return Ok(view);
        }
        let mut value = old.to_owned();
        value.replace_range(local.clone(), text);
        if value.is_empty() {
            return Err(Error::Input(
                "delete the source selection explicitly to remove its anchor".into(),
            ));
        }
        let patch = object_patch(old, source.start, local, text);
        let branch = view.object.branch.as_deref().ok_or_else(read_only)?;
        apply_patch(
            &tx,
            self.workspace,
            self.chunks,
            branch,
            expected,
            &patch,
            &mut |_| Ok(()),
        )?;
        // Re-resolve under the same write lock. New grapheme joins across the
        // anchor, for example, must roll back the revision and all its effects.
        let updated = project(&tx, self.workspace, view.object, None)?;
        if !updated.editable || updated.source.text.as_deref() != Some(value.as_str()) {
            return Err(Error::Input(
                "edit would invalidate the source mapping".into(),
            ));
        }
        tx.commit()?;
        Ok(updated)
    }
}

fn read_only() -> Error {
    Error::Unsupported("object requires an explicit writable, unambiguous live source".into())
}

/// Live selections deliberately exclude outside insertions. For an insertion
/// *inside* a form at either edge, include one adjacent grapheme in the patch.
fn object_patch(old: &str, base: usize, mut range: Range<usize>, text: &str) -> Patch {
    let mut text = text.to_owned();
    if range.is_empty() && range.start == 0 {
        if let Some(first) = old.graphemes(true).next() {
            range.end = first.len();
            text.push_str(first);
        }
    } else if range.is_empty() && range.end == old.len() {
        if let Some(last) = old.graphemes(true).next_back() {
            range.start -= last.len();
            text.insert_str(0, last);
        }
    }
    Patch {
        start: base + range.start,
        end: base + range.end,
        text,
    }
}
