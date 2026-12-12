//! Branch-scoped form runtime. Projection never writes layout or text.
use crate::{
    forms::{binding, from_source, Binding, Projection, SELECT},
    reference::{branch_key, share_link, SourceBatch},
    store::{begin, check_head},
    Error, Result, RevisionId, Store,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    ops::Range,
};
use uuid::Uuid;

const LIMIT: usize = 512;
const MAX_TEXT: usize = 16 * 1024 * 1024;

/// Coordinates in a 1600 x 900 page. Each card occupies 700 x 180 units.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Placement {
    pub id: Uuid,
    pub page: u16,
    pub x: u16,
    pub y: u16,
}

#[derive(Debug, Serialize)]
pub struct Form {
    pub revision: RevisionId,
    pub version: u32,
    pub items: Vec<Placement>,
    pub projections: Vec<Projection>,
}

fn objects(c: &Connection, key: Uuid) -> Result<Vec<Binding>> {
    let mut query = c.prepare(&format!(
        "{SELECT} WHERE l.branch=?1 AND l.mode='live' ORDER BY l.start,o.id LIMIT ?2"
    ))?;
    let rows = query.query_map(params![key.as_bytes(), (LIMIT + 1) as i64], binding)?;
    let result = rows.collect::<rusqlite::Result<Vec<_>>>()?;
    if result.len() > LIMIT {
        return Err(Error::Unsupported("form exceeds 512 objects".into()));
    }
    Ok(result)
}

fn validate(items: &[Placement], allowed: &HashSet<Uuid>) -> Result<()> {
    let mut seen = HashSet::new();
    if items.len() > LIMIT
        || items.iter().any(|p| {
            p.page >= 512
                || p.x > 900
                || p.y > 720
                || !allowed.contains(&p.id)
                || !seen.insert(p.id)
        })
    {
        return Err(Error::Input(
            "unknown, repeated or out-of-bounds form object".into(),
        ));
    }
    Ok(())
}

fn decode(raw: &str, allowed: &HashSet<Uuid>) -> Result<Vec<Placement>> {
    let items: Vec<Placement> =
        serde_json::from_str(raw).map_err(|_| Error::Corrupt("invalid layout JSON".into()))?;
    validate(&items, allowed)
        .map_err(|_| Error::Corrupt("invalid layout positions or object identities".into()))?;
    Ok(items)
}

fn latest(c: &Connection, key: Uuid) -> Result<(u32, String)> {
    Ok(c.query_row(
        "SELECT version,items FROM form_layouts WHERE branch=?1 ORDER BY version DESC LIMIT 1",
        [key.as_bytes()],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()?
    .unwrap_or_else(|| (0, "[]".into())))
}

fn default_slot(id: Uuid, index: usize) -> Placement {
    Placement {
        id,
        page: (index / 8) as u16,
        x: 60 + 780 * (index % 2) as u16,
        y: 30 + 220 * ((index % 8) / 2) as u16,
    }
}

fn runtime(c: &Connection, workspace: Uuid, key: Uuid, revision: RevisionId) -> Result<Form> {
    let bindings = objects(c, key)?;
    let (version, raw) = latest(c, key)?;
    let mut items = decode(&raw, &bindings.iter().map(|b| b.id).collect())?;
    let placed: HashSet<_> = items.iter().map(|p| p.id).collect();
    let mut cursor = 0;
    for binding in &bindings {
        if placed.contains(&binding.id) {
            continue;
        }
        loop {
            let slot = default_slot(binding.id, cursor);
            cursor += 1;
            if items.iter().all(|p| {
                p.page != slot.page || p.x.abs_diff(slot.x) >= 700 || p.y.abs_diff(slot.y) >= 180
            }) {
                items.push(slot);
                break;
            }
        }
    }
    let mut by_id: HashMap<_, _> = bindings.into_iter().map(|b| (b.id, b)).collect();
    let mut projections = Vec::new();
    if !items.is_empty() {
        let mut batch = SourceBatch::new(c, revision)?;
        let mut bytes = 0;
        for item in &items {
            let object = by_id
                .remove(&item.id)
                .ok_or_else(|| Error::Corrupt("unknown form object".into()))?;
            let source = batch.resolve(c, workspace, object.link)?;
            bytes += source.text.as_ref().map_or(0, String::len);
            if bytes > MAX_TEXT {
                return Err(Error::Unsupported("projected text exceeds 16 MiB".into()));
            }
            projections.push(from_source(c, object, source, true)?);
        }
    }
    Ok(Form {
        revision,
        version,
        items,
        projections,
    })
}

impl Store {
    pub fn form(&self, branch: &str, expected: RevisionId) -> Result<Form> {
        let tx = self.connection.unchecked_transaction()?;
        check_head(&tx, branch, expected)?;
        runtime(&tx, self.workspace, branch_key(&tx, branch)?, expected)
    }

    /// Atomic explicit opt-in, without changing the source revision.
    pub fn share_selection(
        &mut self,
        branch: &str,
        expected: RevisionId,
        name: &str,
        range: Range<usize>,
    ) -> Result<Form> {
        let tx = begin(&mut self.connection)?;
        check_head(&tx, branch, expected)?;
        let key = branch_key(&tx, branch)?;
        let link = share_link(&tx, key, name, expected, range)?;
        let id = Uuid::new_v4();
        tx.execute(
            "INSERT INTO mapped_objects VALUES(?1,'text',?2,1)",
            params![id.as_bytes(), link.as_bytes()],
        )?;
        let form = runtime(&tx, self.workspace, key, expected)?;
        if !form
            .projections
            .iter()
            .any(|p| p.object.id == id && p.editable)
        {
            return Err(Error::Input(
                "selection must be one writable source range".into(),
            ));
        }
        tx.commit()?;
        Ok(form)
    }

    /// Save order and positions with independent optimistic concurrency checks.
    pub fn save_layout(
        &mut self,
        branch: &str,
        expected: RevisionId,
        base: u32,
        items: Vec<Placement>,
    ) -> Result<u32> {
        let tx = begin(&mut self.connection)?;
        check_head(&tx, branch, expected)?;
        let key = branch_key(&tx, branch)?;
        let (version, raw) = latest(&tx, key)?;
        if base != version {
            return Err(Error::LayoutConflict {
                expected: base.into(),
                actual: version.into(),
            });
        }
        let allowed: HashSet<_> = objects(&tx, key)?.into_iter().map(|b| b.id).collect();
        validate(&items, &allowed)?;
        if items.len() != allowed.len() {
            return Err(Error::Input(
                "object list changed, reload before saving".into(),
            ));
        }
        if items == decode(&raw, &allowed)? {
            return Ok(version);
        }
        let next = version
            .checked_add(1)
            .ok_or_else(|| Error::Unsupported("layout version limit".into()))?;
        let data = serde_json::to_string(&items).map_err(|e| Error::Input(e.to_string()))?;
        tx.execute(
            "INSERT INTO form_layouts VALUES(?1,?2,?3,?4)",
            params![key.as_bytes(), next, expected.0.as_bytes(), data],
        )?;
        tx.commit()?;
        Ok(next)
    }
}

pub(crate) fn verify_layouts(c: &Connection) -> Result<()> {
    let mut stmt =
        c.prepare("SELECT branch,version,items FROM form_layouts ORDER BY branch,version")?;
    let mut rows = stmt.query([])?;
    let mut previous = None;
    let mut version = 0;
    let mut allowed = HashSet::new();
    while let Some(row) = rows.next()? {
        let key = Uuid::from_bytes(row.get(0)?);
        if previous != Some(key) {
            previous = Some(key);
            version = 0;
            let mut query=c.prepare("SELECT o.id FROM mapped_objects o JOIN links l ON o.link=l.id WHERE l.branch=?1 AND l.mode='live'")?;
            allowed = query
                .query_map([key.as_bytes()], |r| Ok(Uuid::from_bytes(r.get(0)?)))?
                .collect::<rusqlite::Result<HashSet<_>>>()?;
        }
        version += 1u64;
        if row.get::<_, u32>(1)? as u64 != version {
            return Err(Error::Corrupt("non-contiguous layout history".into()));
        }
        decode(&row.get::<_, String>(2)?, &allowed)?;
    }
    Ok(())
}
