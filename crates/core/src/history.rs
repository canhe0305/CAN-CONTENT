//! .can-history.jsonl：單一追加寫入的雙檔複合快照（Schema v2）。
use crate::language::say;
use crate::fsio::{atomic_write, err, read_opt, sha256};
use crate::Result;
use serde::{Deserialize, Serialize};
use similar::{ChangeTag, TextDiff};
use std::fs::OpenOptions;
use std::io::Write;
use std::path::Path;
use std::time::Duration;

pub const FILE: &str = ".can-history.jsonl";
const NO_EOL: &str = "\\ No newline at end of file";

/// 某一時刻兩份檔案的完整內容；None 代表檔案不存在。
#[derive(Debug, Clone, Default, PartialEq)]
pub struct State {
    pub main: Option<String>,
    pub slides: Option<String>,
}

impl State {
    pub fn composite(&self) -> String {
        sha256(format!("{}{}", sha_of(&self.main), sha_of(&self.slides)).as_bytes())
    }
}

fn sha_of(text: &Option<String>) -> String {
    text.as_ref().map(|t| sha256(t.as_bytes())).unwrap_or_default()
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Baseline,
    Diff,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Artifact {
    pub present: bool,
    pub kind: Kind,
    pub sha256: String,
    /// baseline 時為全文，diff 時為相對上一筆紀錄的統一差異
    pub patch: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Artifacts {
    pub main_md: Artifact,
    pub slides_json: Artifact,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Record {
    pub schema_version: u8,
    pub id: String,
    pub timestamp: String,
    pub label: String,
    pub trigger: String,
    pub composite_sha256: String,
    pub artifacts: Artifacts,
}

/// 重放後的一筆紀錄；state 為 None 代表哈希校驗不通過，不可還原。
pub struct Replayed {
    pub record: Record,
    pub state: Option<State>,
}

fn diff_groups(old: &str, new: &str) -> Vec<(String, Vec<(char, String)>)> {
    let a: Vec<&str> = old.split_inclusive('\n').collect();
    let b: Vec<&str> = new.split_inclusive('\n').collect();
    let diff = TextDiff::configure().timeout(Duration::from_millis(500)).diff_slices(&a, &b);
    let mut out = Vec::new();
    for group in diff.grouped_ops(3) {
        let (Some(first), Some(last)) = (group.first(), group.last()) else { continue };
        let (o, n) = (
            first.old_range().start..last.old_range().end,
            first.new_range().start..last.new_range().end,
        );
        let at = |r: &std::ops::Range<usize>| if r.is_empty() { r.start } else { r.start + 1 };
        let header = format!("@@ -{},{} +{},{} @@", at(&o), o.len(), at(&n), n.len());
        let lines = group
            .iter()
            .flat_map(|op| diff.iter_changes(op))
            .map(|c| {
                let tag = match c.tag() {
                    ChangeTag::Equal => ' ',
                    ChangeTag::Delete => '-',
                    ChangeTag::Insert => '+',
                };
                (tag, c.value().to_string())
            })
            .collect();
        out.push((header, lines));
    }
    out
}

pub fn make_patch(old: &str, new: &str) -> String {
    let mut out = String::new();
    for (header, lines) in diff_groups(old, new) {
        out.push_str(&header);
        out.push('\n');
        for (tag, text) in lines {
            out.push(tag);
            out.push_str(&text);
            if !text.ends_with('\n') {
                out.push('\n');
                out.push_str(NO_EOL);
                out.push('\n');
            }
        }
    }
    out
}

pub fn apply_patch(old: &str, patch: &str) -> Option<String> {
    let old_lines: Vec<&str> = old.split_inclusive('\n').collect();
    let mut out: Vec<&str> = Vec::new();
    let mut pos = 0;
    let mut last_in_new = false;
    for line in patch.split_inclusive('\n') {
        let (tag, body) = (line.chars().next()?, line.get(1..)?);
        match tag {
            '@' => {
                let (start, len) = line.strip_prefix("@@ -")?.split(' ').next()?.split_once(',')?;
                let (start, len): (usize, usize) = (start.parse().ok()?, len.parse().ok()?);
                let target = if len == 0 { start } else { start.checked_sub(1)? };
                out.extend(old_lines.get(pos..target)?);
                pos = target;
            }
            ' ' => {
                out.push(old_lines.get(pos)?);
                pos += 1;
                last_in_new = false; // 上下文直接取自舊文，已含正確行尾
            }
            '-' => {
                pos += 1;
                last_in_new = false;
            }
            '+' => {
                out.push(body);
                last_in_new = true;
            }
            '\\' => {
                if last_in_new {
                    let l = out.pop()?;
                    out.push(l.strip_suffix('\n')?);
                }
            }
            _ => return None,
        }
    }
    out.extend(old_lines.get(pos..)?);
    Some(out.concat())
}

fn encode(prev: Option<&Option<String>>, now: &Option<String>) -> Artifact {
    let new = now.as_deref().unwrap_or("");
    let sha = sha_of(now);
    if let Some(Some(old)) = prev {
        let patch = make_patch(old, new);
        // 只有確定能重放、且真的比全文小，才存差異
        if patch.len() < new.len().max(1) && apply_patch(old, &patch).as_deref() == Some(new) {
            return Artifact { present: now.is_some(), kind: Kind::Diff, sha256: sha, patch };
        }
    }
    Artifact { present: now.is_some(), kind: Kind::Baseline, sha256: sha, patch: new.into() }
}

fn decode(prev: Option<&Option<String>>, a: &Artifact) -> Option<Option<String>> {
    let text = match a.kind {
        Kind::Baseline => a.patch.clone(),
        Kind::Diff => apply_patch(prev?.as_deref()?, &a.patch)?,
    };
    let value = a.present.then_some(text);
    (sha_of(&value) == a.sha256).then_some(value)
}

/// 從頭重放整份日誌。損壞的行（例如崩潰造成的殘缺尾行）會被略過。
pub fn replay(root: &Path) -> Result<Vec<Replayed>> {
    replay_at(root)
}

pub fn replay_at(meta_dir: &Path) -> Result<Vec<Replayed>> {
    let path = meta_dir.join(FILE);
    let bytes = match std::fs::read(&path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(err(&path, e)),
    };
    let (mut main, mut slides) = (None, None);
    let mut out = Vec::new();
    for line in bytes.split(|b| *b == b'\n') {
        let Ok(record) = serde_json::from_slice::<Record>(line) else { continue };
        main = decode(main.as_ref(), &record.artifacts.main_md);
        slides = decode(slides.as_ref(), &record.artifacts.slides_json);
        let state = match (&main, &slides) {
            (Some(m), Some(s)) => Some(State { main: m.clone(), slides: s.clone() })
                .filter(|s| s.composite() == record.composite_sha256),
            _ => None,
        };
        out.push(Replayed { record, state });
    }
    Ok(out)
}

pub fn append(
    root: &Path,
    past: &[Replayed],
    state: &State,
    label: &str,
    trigger: &str,
) -> Result<Record> {
    append_at(root, past, state, label, trigger)
}

pub fn append_at(
    meta_dir: &Path,
    past: &[Replayed],
    state: &State,
    label: &str,
    trigger: &str,
) -> Result<Record> {
    let prev = past.last().and_then(|r| r.state.as_ref());
    let now = chrono::Utc::now();
    let mut ms = now.timestamp_millis();
    while past.iter().any(|r| r.record.id == format!("{ms:x}")) {
        ms += 1;
    }
    let record = Record {
        schema_version: 2,
        id: format!("{ms:x}"),
        timestamp: now.to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
        label: label.into(),
        trigger: trigger.into(),
        composite_sha256: state.composite(),
        artifacts: Artifacts {
            main_md: encode(prev.map(|s| &s.main), &state.main),
            slides_json: encode(prev.map(|s| &s.slides), &state.slides),
        },
    };
    std::fs::create_dir_all(meta_dir).map_err(|e| err(meta_dir, e))?;
    let path = meta_dir.join(FILE);
    let mut line = Vec::new();
    // 上次崩潰若留下沒有換行的殘尾，先另起一行，避免新紀錄被它一起毀掉
    if std::fs::read(&path).is_ok_and(|b| b.last().is_some_and(|c| *c != b'\n')) {
        line.push(b'\n');
    }
    serde_json::to_writer(&mut line, &record).map_err(|e| e.to_string())?;
    line.push(b'\n');
    let mut f =
        OpenOptions::new().create(true).append(true).open(&path).map_err(|e| err(&path, e))?;
    f.write_all(&line).and_then(|_| f.sync_all()).map_err(|e| err(&path, e))?;
    Ok(record)
}

/// 改一個版本的名字。內容與其他各行一個位元組都不動。
pub fn rename(root: &Path, id: &str, label: &str) -> Result<()> {
    rename_at(root, id, label)
}

pub fn rename_at(meta_dir: &Path, id: &str, label: &str) -> Result<()> {
    let path = meta_dir.join(FILE);
    let bytes = std::fs::read(&path).map_err(|e| err(&path, e))?;
    let mut found = false;
    let mut out = Vec::with_capacity(bytes.len() + label.len());
    for line in bytes.split_inclusive(|b| *b == b'\n') {
        match serde_json::from_slice::<Record>(line) {
            Ok(r) if r.id == id => {
                found = true;
                serde_json::to_writer(&mut out, &Record { label: label.into(), ..r }).map_err(|e| e.to_string())?;
                out.push(b'\n');
            }
            _ => out.extend_from_slice(line),
        }
    }
    if !found {
        return Err(say("找不到這個版本", "Can’t find this version").into());
    }
    atomic_write(&path, &out)
}

/// 只留最新的 keep 筆與取過名字的，其中最舊的一筆改存全文作為新基線。回傳移除的筆數。
pub fn compact(root: &Path, keep: usize) -> Result<usize> {
    compact_at(root, keep)
}

pub fn compact_at(meta_dir: &Path, keep: usize) -> Result<usize> {
    let past = replay_at(meta_dir)?;
    let Some(cut) = past.len().checked_sub(keep.max(1)).filter(|c| *c > 0) else { return Ok(0) };
    let (old, new) = past.split_at(cut);
    let named = old.iter().filter(|r| !r.record.label.is_empty() && r.state.is_some());
    let kept: Vec<&Replayed> = named.chain(new).collect();
    if kept.iter().any(|r| r.state.is_none()) {
        return Err(say("較新的紀錄裡有校驗未通過的版本，為避免損失而未壓縮", "A recent version is damaged, so nothing was removed").into());
    }
    let mut out = Vec::new();
    let mut prev: Option<&State> = None;
    for r in &kept {
        let state = r.state.as_ref().unwrap();
        let record = Record {
            artifacts: Artifacts {
                main_md: encode(prev.map(|s| &s.main), &state.main),
                slides_json: encode(prev.map(|s| &s.slides), &state.slides),
            },
            ..r.record.clone()
        };
        serde_json::to_writer(&mut out, &record).map_err(|e| e.to_string())?;
        out.push(b'\n');
        prev = Some(state);
    }
    atomic_write(&meta_dir.join(FILE), &out)?;
    Ok(past.len() - kept.len())
}

/// 讀取磁碟現況；slides.json 一律先轉為規範格式再入歷史。
pub fn current(root: &Path) -> Result<State> {
    current_at(&root.join("main.md"), &root.join("slides.json"))
}

pub fn current_at(main_path: &Path, slides_path: &Path) -> Result<State> {
    let slides = match read_opt(slides_path)? {
        Some(t) => Some(canonical_json(
            &serde_json::from_str(&t).map_err(|e| err(slides_path, e))?,
        )),
        None => None,
    };
    Ok(State { main: read_opt(main_path)?, slides })
}

/// 排序鍵、2 空格縮排、結尾換行。
pub fn canonical_json(v: &serde_json::Value) -> String {
    fn sort(v: &serde_json::Value) -> serde_json::Value {
        use serde_json::Value::*;
        match v {
            Object(m) => {
                let mut keys: Vec<_> = m.iter().collect();
                keys.sort_by_key(|(k, _)| k.as_str());
                Object(keys.into_iter().map(|(k, v)| (k.clone(), sort(v))).collect())
            }
            Array(a) => Array(a.iter().map(sort).collect()),
            other => other.clone(),
        }
    }
    serde_json::to_string_pretty(&sort(v)).unwrap() + "\n"
}
