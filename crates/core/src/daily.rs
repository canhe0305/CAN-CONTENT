//! 日常：預設資料夾裡的 Daily，一天一份，和其他文件完全一樣。
use crate::project::Project;
use crate::{shelf, Result};
use std::path::{Path, PathBuf};

pub fn dir(home: &Path) -> PathBuf {
    home.join("Daily")
}

/// 只接受 2026-12-23 這種寫法，才不會寫到別的地方
fn parts(day: &str) -> Result<[u32; 3]> {
    let ok = day.len() == 10 && day.bytes().enumerate().all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() });
    if !ok {
        return Err("日期不正確".into());
    }
    let n = |r: std::ops::Range<usize>| day[r].parse().unwrap_or(0);
    Ok([n(0..4), n(5..7), n(8..10)])
}

pub fn title(day: &str) -> Result<String> {
    let [y, m, d] = parts(day)?;
    Ok(format!("{y} 年 {m} 月 {d} 日"))
}

/// 這一天的資料夾，沒有就建立
pub fn open(dir: &Path, day: &str) -> Result<Project> {
    parts(day)?;
    let root = dir.join(day);
    if !root.is_dir() {
        std::fs::create_dir_all(&root).map_err(|e| format!("無法建立 {}：{e}", root.display()))?;
        shelf::guide(dir);
    }
    Project::open(&root)
}

/// 寫過東西的每一天，新的在前
pub fn days(dir: &Path) -> Vec<(String, String)> {
    let names = std::fs::read_dir(dir).into_iter().flatten().flatten();
    let mut all: Vec<_> = names
        .filter_map(|e| {
            let day = e.file_name().into_string().ok()?;
            let text = read(dir, &day).ok()?;
            let wrote = text.lines().any(|l| !l.trim().is_empty() && !l.starts_with("# "));
            wrote.then_some((day, text))
        })
        .collect();
    all.sort_by(|a, b| b.0.cmp(&a.0));
    all
}

/// 這一天的一張圖片
pub fn picture(dir: &Path, day: &str, path: &str) -> Result<Vec<u8>> {
    parts(day)?;
    let root = std::fs::canonicalize(dir.join(day)).map_err(|e| e.to_string())?;
    let path = crate::assets::locate(&root, path).ok_or_else(|| format!("找不到 {path}"))?;
    std::fs::read(&path).map_err(|e| e.to_string())
}

/// 這一天寫了什麼；還沒開始就是空的，不建立任何東西
pub fn read(dir: &Path, day: &str) -> Result<String> {
    parts(day)?;
    Ok(crate::fsio::read_opt(&dir.join(day).join("main.md"))?.unwrap_or_default().replace("\r\n", "\n"))
}
