//! 資產體檢：只在用戶手動觸發時執行，也只有用戶確認的檔案才會移走。
use crate::language::say;
use crate::blocks::options;
use crate::fsio::{err, read_opt};
use crate::{history, Result};
use pulldown_cmark::{Event, Parser, Tag};
use serde::Serialize;
use std::collections::HashSet;
use std::path::Path;

#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Use {
    Active,
    History,
    Orphan,
}

#[derive(Debug, Clone, Serialize)]
pub struct Asset {
    /// 相對專案的路徑，例如 _assets/img-1a2b3c4d.png
    pub path: String,
    pub bytes: u64,
    pub usage: Use,
}

fn normal(href: &str) -> String {
    let path = href.split(['?', '#']).next().unwrap_or("");
    percent_encoding::percent_decode_str(path.trim_start_matches("./")).decode_utf8_lossy().into_owned()
}

/// 圖片與連結都算引用；程式碼塊裡的路徑不算。原始 HTML 不解析，只要提到就當作使用中。
fn collect(md: &str, refs: &mut HashSet<String>, raw: &mut String) {
    for e in Parser::new_ext(md, options()) {
        match e {
            Event::Start(Tag::Image { dest_url, .. } | Tag::Link { dest_url, .. }) => {
                refs.insert(normal(&dest_url));
            }
            Event::Html(t) | Event::InlineHtml(t) => raw.push_str(&t),
            _ => {}
        }
    }
}

fn strings(v: &serde_json::Value, visit: &mut dyn FnMut(&str)) {
    match v {
        serde_json::Value::String(s) => visit(s),
        serde_json::Value::Array(a) => a.iter().for_each(|x| strings(x, visit)),
        serde_json::Value::Object(o) => o.values().for_each(|x| strings(x, visit)),
        _ => {}
    }
}

fn files(dir: &Path, prefix: &str, out: &mut Vec<(String, u64)>) -> Result<()> {
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(err(dir, e)),
    };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        // 符號連結可能指向專案外，不納入清理
        let Ok(kind) = e.file_type() else { continue };
        if name.starts_with('.') || kind.is_symlink() {
            continue;
        }
        let path = format!("{prefix}/{name}");
        if kind.is_dir() {
            files(&e.path(), &path, out)?;
        } else {
            out.push((path, e.metadata().map(|m| m.len()).unwrap_or(0)));
        }
    }
    Ok(())
}

pub fn audit(root: &Path) -> Result<Vec<Asset>> {
    let mut refs = HashSet::new();
    let mut raw = String::new();
    collect(&read_opt(&root.join("main.md"))?.unwrap_or_default(), &mut refs, &mut raw);
    if let Some(t) = read_opt(&root.join("slides.json"))? {
        let v = serde_json::from_str(&t).map_err(|e| say(format!("slides.json 目前無法解析，無法判斷哪些圖片在使用：{e}"), format!("slides.json can’t be read, so there’s no way to tell which images are in use: {e}")))?;
        strings(&v, &mut |s| {
            refs.insert(normal(s));
            collect(s, &mut refs, &mut raw);
        });
    }
    // 歷史只看檔名是否出現過，連損壞的紀錄也算數：寧可多留，不可錯刪
    let past = match std::fs::read(root.join(history::FILE)) {
        Ok(b) => String::from_utf8_lossy(&b).into_owned(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(err(&root.join(history::FILE), e)),
    };
    let past_plain = percent_encoding::percent_decode_str(&past).decode_utf8_lossy().into_owned();
    let raw_plain = percent_encoding::percent_decode_str(&raw).decode_utf8_lossy().into_owned();

    let mut found = vec![];
    files(&root.join("_assets"), "_assets", &mut found)?;
    let mut out: Vec<Asset> = found
        .into_iter()
        .map(|(path, bytes)| {
            let name = path.rsplit('/').next().unwrap_or(&path);
            let usage = if refs.contains(&path) || raw.contains(name) || raw_plain.contains(name) {
                Use::Active
            } else if past.contains(name) || past_plain.contains(name) {
                Use::History
            } else {
                Use::Orphan
            };
            Asset { path, bytes, usage }
        })
        .collect();
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// 動手前重新體檢一次；期間又被引用的檔案一律保留。回傳實際移走的數量。
pub fn discard(root: &Path, paths: &[String], trash: impl Fn(&Path) -> Result<()>) -> Result<usize> {
    let mut n = 0;
    for a in audit(root)?.iter().filter(|a| a.usage != Use::Active && paths.contains(&a.path)) {
        trash(&root.join(&a.path))?;
        n += 1;
    }
    Ok(n)
}
