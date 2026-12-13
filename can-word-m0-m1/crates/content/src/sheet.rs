//! Sparse canvas overrides for the editable grid. Text remains in the normal revision tree.
use crate::{
    reference::branch_key,
    store::{apply_patch, begin, check_head, snapshot},
    Error, Patch, Result, Revision, RevisionId, Store,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use uuid::Uuid;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Position {
    pub row: u32,
    pub col: u32,
    pub page: u32,
    pub x: u16,
    pub y: u16,
}

#[derive(Debug, Serialize)]
pub struct SheetLayout {
    pub version: u32,
    pub items: Vec<Position>,
}

fn validate(items: &[Position]) -> Result<()> {
    let mut seen = HashSet::new();
    if items.len() > 10000
        || items
            .iter()
            .any(|p| p.x > 900 || p.y > 720 || p.page > 16_777_216 || !seen.insert((p.row, p.col)))
    {
        return Err(Error::Input(
            "invalid canvas position or duplicate cell".into(),
        ));
    }
    Ok(())
}

fn decode(raw: &str) -> Result<Vec<Position>> {
    let items: Vec<Position> = serde_json::from_str(raw)
        .map_err(|_| Error::Corrupt("invalid sheet layout JSON".into()))?;
    validate(&items).map_err(|_| Error::Corrupt("invalid sheet layout".into()))?;
    Ok(items)
}

fn latest(c: &Connection, key: Uuid) -> Result<SheetLayout> {
    let (version, raw): (u32, String) = c.query_row(
        "SELECT version, items FROM sheet_layouts WHERE branch=?1 ORDER BY version DESC LIMIT 1",
        [key.as_bytes()], |r| Ok((r.get(0)?, r.get(1)?)),
    ).optional()?.unwrap_or_else(|| (0, "[]".into()));
    Ok(SheetLayout {
        version,
        items: decode(&raw)?,
    })
}

impl Store {
    pub fn sheet_layout(&self, branch: &str, expected: RevisionId) -> Result<SheetLayout> {
        let tx = self.connection.unchecked_transaction()?;
        check_head(&tx, branch, expected)?;
        latest(&tx, branch_key(&tx, branch)?)
    }

    /// Check both versions before publishing either the draft or its positions.
    pub fn save_sheet(
        &mut self,
        branch: &str,
        expected: RevisionId,
        base: u32,
        patch: Option<&Patch>,
        items: Vec<Position>,
    ) -> Result<(Revision, u32)> {
        self.save_sheet_assets(branch, expected, base, patch, items, None)
    }

    /// Shared CAS for text, layout and the complete asset snapshot of an image drop.
    pub fn save_sheet_assets(
        &mut self,
        branch: &str,
        expected: RevisionId,
        base: u32,
        patch: Option<&Patch>,
        items: Vec<Position>,
        assets: Option<&[crate::Artifact]>,
    ) -> Result<(Revision, u32)> {
        if let Some(files) = assets {
            if patch.is_none() {
                return Err(Error::Input(
                    "inserting assets requires a text change".into(),
                ));
            }
            crate::managed::validate_files(files)?;
        }
        validate(&items)?;
        let tx = begin(&mut self.connection)?;
        check_head(&tx, branch, expected)?;
        let key = branch_key(&tx, branch)?;
        let layout = latest(&tx, key)?;
        if base != layout.version {
            return Err(Error::LayoutConflict {
                expected: base.into(),
                actual: layout.version.into(),
            });
        }
        let revision = match patch {
            Some(patch) => apply_patch(
                &tx,
                self.workspace,
                self.chunks,
                branch,
                expected,
                patch,
                &mut |_| Ok(()),
            )?,
            None => snapshot(&tx, expected)?.revision,
        };
        if let Some(files) = assets {
            crate::managed::write_assets(&tx, revision.id, files)?;
        }
        let mut version = base;
        if layout.items != items {
            version = base
                .checked_add(1)
                .ok_or_else(|| Error::Unsupported("layout version limit".into()))?;
            let data = serde_json::to_string(&items).map_err(|e| Error::Input(e.to_string()))?;
            tx.execute(
                "INSERT INTO sheet_layouts VALUES(?1,?2,?3,?4)",
                params![key.as_bytes(), version, revision.id.0.as_bytes(), data],
            )?;
        }
        tx.commit()?;
        Ok((revision, version))
    }
}

pub(crate) fn verify_layouts(c: &Connection) -> Result<()> {
    let mut stmt =
        c.prepare("SELECT branch, version, items FROM sheet_layouts ORDER BY branch, version")?;
    let mut rows = stmt.query([])?;
    let mut previous = None;
    let mut version = 0_u64;
    while let Some(row) = rows.next()? {
        let key = Uuid::from_bytes(row.get(0)?);
        if previous != Some(key) {
            previous = Some(key);
            version = 0;
        }
        version += 1;
        if u64::from(row.get::<_, u32>(1)?) != version {
            return Err(Error::Corrupt("non-contiguous sheet layout history".into()));
        }
        decode(&row.get::<_, String>(2)?)?;
    }
    Ok(())
}
