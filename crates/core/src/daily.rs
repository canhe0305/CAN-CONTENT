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

/// 這一天寫了什麼；還沒開始就是空的，不建立任何東西
pub fn read(dir: &Path, day: &str) -> Result<String> {
    parts(day)?;
    Ok(crate::fsio::read_opt(&dir.join(day).join("main.md"))?.unwrap_or_default().replace("\r\n", "\n"))
}
