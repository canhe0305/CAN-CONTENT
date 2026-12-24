//! 日常：預設資料夾裡的 Daily。整個就是一份文件，一直往下接；日期只是內文裡的小標題。
use crate::language::say;
use crate::project::{Content, Doc, Project, SaveResult};
use crate::{assets, fsio, history, Result};
use std::path::{Path, PathBuf};

const EMPTY: &str = "# Daily\n";
/// 資料夾裡屬於 Daily 的東西
const OWN: [&str; 8] = ["main.md", "slides.json", history::FILE, "_assets", "_word", ".days", "AGENTS.md", "GEMINI.md"];

pub fn dir(home: &Path) -> PathBuf {
    home.join("Daily")
}

const MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/// 只接受 2026-12-23 這種寫法
fn parts(day: &str) -> Result<[u32; 3]> {
    let ok = day.len() == 10 && day.bytes().enumerate().all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() });
    if !ok {
        return Err(say("日期不正確", "That date isn’t valid").into());
    }
    let n = |r: std::ops::Range<usize>| day[r].parse().unwrap_or(0);
    Ok([n(0..4), n(5..7), n(8..10)])
}

pub fn mark(day: &str) -> Result<String> {
    let [y, m, d] = parts(day)?;
    let plain = format!("## {y} 年 {m} 月 {d} 日");
    let named = MONTHS.get((m as usize).wrapping_sub(1)).map(|month| format!("## {month} {d}, {y}"));
    Ok(say(None, named).unwrap_or(plain))
}

/// 這一行是哪一天，不論當時用哪種話寫下；和介面的 `today.ts` 一樣
fn day_of(line: &str) -> Option<[u32; 3]> {
    let words: Vec<_> = line.trim_end().split(' ').collect();
    let n = |s: &str| s.bytes().all(|b| b.is_ascii_digit()).then(|| s.parse().ok()).flatten();
    match words[..] {
        ["##", y, "年", m, "月", d, "日"] => Some([n(y)?, n(m)?, n(d)?]),
        ["##", month, d, y] => Some([n(y)?, MONTHS.iter().position(|m| *m == month)? as u32 + 1, n(d.strip_suffix(',')?)?]),
        _ => None,
    }
}

/// 結尾一定是這一天；同一天只寫一次日期，空著的日期不留
fn on(text: &str, day: &str) -> Result<String> {
    let mark = mark(day)?;
    let mut text = text.trim_end();
    if text.lines().rev().find_map(day_of) == Some(parts(day)?) {
        return Ok(text.into());
    }
    while let Some(last) = text.lines().last().filter(|l| day_of(l).is_some()) {
        text = text[..text.len() - last.len()].trim_end();
    }
    Ok(format!("{text}\n\n{mark}"))
}

/// 打開這份文件，沒有就建立資料夾
pub fn open(dir: &Path) -> Result<Project> {
    std::fs::create_dir_all(dir).map_err(|e| say(format!("無法建立 {}：{e}", dir.display()), format!("Couldn’t create {}: {e}", dir.display())))?;
    Project::open(dir).map(Project::quiet)
}

/// 還沒開始就是空的，不建立任何東西
pub fn read(dir: &Path) -> Result<String> {
    Ok(fsio::read_opt(&dir.join("main.md"))?.unwrap_or_default().replace("\r\n", "\n"))
}

fn write(p: &Project, change: impl FnOnce(&str) -> Result<String>) -> Result<(String, Content)> {
    let now = p.load()?.main;
    let before = now.text.unwrap_or_else(|| EMPTY.into());
    let text = change(&before)?;
    match p.save(Doc::Main, &text, now.sha.as_deref())? {
        SaveResult::Saved { sha } => Ok((before, Content { text: Some(text), sha: Some(sha) })),
        SaveResult::Conflict { .. } => Err(say("Daily 同時被改動，請再試一次", "Daily was changed at the same moment. Please try again.").into()),
    }
}

/// 接在最後面。回傳加之前與之後的內容
pub fn append(p: &Project, day: &str, text: &str) -> Result<(String, Content)> {
    write(p, |before| Ok(format!("{}\n\n{}\n", on(before, day)?, text.trim())))
}

/// 打開來直接寫：先放好今天的日期
pub fn begin(p: &Project, day: &str) -> Result<()> {
    write(p, |before| {
        let text = on(before, day)?;
        Ok(if text == before.trim_end() { before.into() } else { text + "\n\n" })
    })?;
    Ok(())
}

/// 清空；清空前的樣子留在版本裡
pub fn clear(p: &Project) -> Result<(String, Content)> {
    p.snapshot(say("清空前", "Before clearing"), "manual")?;
    write(p, |_| Ok(EMPTY.into()))
}

/// 一張圖片
pub fn picture(dir: &Path, path: &str) -> Result<Vec<u8>> {
    let root = std::fs::canonicalize(dir).map_err(|e| e.to_string())?;
    let path = assets::locate(&root, path).ok_or_else(|| say(format!("找不到 {path}"), format!("Can’t find {path}")))?;
    std::fs::read(&path).map_err(|e| e.to_string())
}

/// 以前一天一個資料夾：依日期併進同一份，圖片一起；原來的整個收進 .days，不刪。回傳併進來的資料夾
pub fn merge(dir: &Path) -> Result<Vec<PathBuf>> {
    let names = std::fs::read_dir(dir).into_iter().flatten().flatten().filter(|e| e.path().is_dir());
    let mut days: Vec<_> = names.filter_map(|e| e.file_name().into_string().ok()).filter(|n| parts(n).is_ok()).collect();
    days.sort();
    let mut done = vec![];
    for day in days {
        let from = dir.join(&day);
        let raw = fsio::read_opt(&from.join("main.md"))?.unwrap_or_default().replace("\r\n", "\n");
        let mut text = match raw.trim_start().split_once('\n') {
            Some((first, rest)) if first.starts_with("# ") => rest.to_string(),
            None if raw.trim_start().starts_with("# ") => String::new(),
            _ => raw.clone(),
        };
        if !text.trim().is_empty() {
            let p = open(dir)?;
            for e in std::fs::read_dir(from.join("_assets")).into_iter().flatten().flatten() {
                let old = format!("_assets/{}", e.file_name().to_string_lossy());
                if text.contains(&old) {
                    let bytes = std::fs::read(e.path()).map_err(|e| e.to_string())?;
                    text = text.replace(&old, &assets::import(dir, &bytes)?);
                }
            }
            append(&p, &day, &text)?;
        }
        let kept = dir.join(".days");
        std::fs::create_dir_all(&kept).map_err(|e| e.to_string())?;
        let to = (1..).map(|n| kept.join(if n == 1 { day.clone() } else { format!("{day}-{n}") })).find(|p| !p.exists()).unwrap();
        std::fs::rename(&from, to).map_err(|e| e.to_string())?;
        done.push(from);
    }
    Ok(done)
}

/// 換地方放。那裡已經有一份就用那一份，兩邊都不動；沒有才整份搬過去，連同圖片與留底。
/// 目的地的其他檔案（例如 Obsidian 自己的日記）一個都不碰。回傳有沒有搬
pub fn relocate(from: &Path, to: &Path) -> Result<bool> {
    let failed = |e: std::io::Error| say(format!("無法搬動 Daily：{e}"), format!("Couldn’t move Daily: {e}"));
    if from == to || !from.join("main.md").is_file() || to.join("main.md").exists() {
        return Ok(false);
    }
    let names: Vec<String> = std::fs::read_dir(from).map_err(failed)?.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    // 資料夾裡還有別的東西（例如 Obsidian 自己的日記）：只帶走 Daily 的，圖片是共用的，所以用抄的
    let shared = names.iter().any(|n| !OWN.contains(&n.as_str()) && n != ".DS_Store");
    if !shared && !to.exists() && std::fs::rename(from, to).is_ok() {
        return Ok(true);
    }
    let mut files = vec![];
    walk(from, Path::new(""), &mut files).map_err(failed)?;
    files.retain(|f| f.iter().next().is_some_and(|top| OWN.iter().any(|o| top == *o)));
    if shared {
        let words: String = ["main.md", "slides.json", history::FILE].iter().filter_map(|f| std::fs::read(from.join(f)).ok()).map(|b| String::from_utf8_lossy(&b).into_owned()).collect();
        files.retain(|f| !f.starts_with("_assets") || f.file_name().is_some_and(|n| words.contains(&*n.to_string_lossy())));
    }
    // 先看清楚會不會撞到，再動手
    for f in &files {
        let there = to.join(f);
        if there.exists() && std::fs::read(&there).map_err(failed)? != std::fs::read(from.join(f)).map_err(failed)? {
            return Err(say(format!("{} 已經有另一個 {}", to.display(), f.display()), format!("{} already has a different {}", to.display(), f.display())));
        }
    }
    // 正文最後才放：中途失敗，那裡就還不算有一份 Daily，原來的也完整
    files.sort_by_key(|f| f == Path::new("main.md"));
    for f in &files {
        let there = to.join(f);
        if there.exists() {
            continue;
        }
        std::fs::create_dir_all(there.parent().unwrap_or(to)).map_err(failed)?;
        fsio::atomic_write(&there, &std::fs::read(from.join(f)).map_err(failed)?)?;
    }
    // 每一個都對過才拿掉原來的
    for f in &files {
        if std::fs::read(to.join(f)).map_err(failed)? != std::fs::read(from.join(f)).map_err(failed)? {
            return Err(say("搬過去的內容對不上，原來的沒有動", "The copy didn’t match, so the original was left alone").into());
        }
    }
    files.iter().filter(|f| !shared || !f.starts_with("_assets")).for_each(|f| drop(std::fs::remove_file(from.join(f))));
    prune(&if shared { from.join(".days") } else { from.into() });
    Ok(true)
}

fn walk(root: &Path, at: &Path, out: &mut Vec<PathBuf>) -> std::io::Result<()> {
    for e in std::fs::read_dir(root.join(at))? {
        let e = e?;
        let path = at.join(e.file_name());
        if e.file_type()?.is_dir() {
            walk(root, &path, out)?;
        } else if e.file_name() != ".DS_Store" {
            out.push(path);
        }
    }
    Ok(())
}

/// 只收走空的資料夾
fn prune(dir: &Path) {
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())) {
        prune(&e.path());
    }
    let _ = std::fs::remove_dir(dir);
}
