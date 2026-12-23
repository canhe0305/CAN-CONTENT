//! 首頁：最近用過的文件。只記路徑，內容永遠現讀，文件本身不受影響。
use crate::fsio::{atomic_write, read_opt};
use crate::Result;
use serde::Serialize;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

const KEEP: usize = 60;
/// 紙面上看得到的份量
const HEAD: u64 = 6000;

#[derive(Debug, Serialize)]
pub struct Paper {
    pub path: String,
    pub name: String,
    /// 正文開頭
    pub text: String,
    /// 第一頁的標題，沒有正文時用
    pub cover: String,
    /// 最後修改時間，毫秒
    pub modified: u64,
}

pub fn list(file: &Path) -> Vec<PathBuf> {
    let raw = read_opt(file).ok().flatten().unwrap_or_default();
    serde_json::from_str(&raw).unwrap_or_default()
}

fn write(file: &Path, all: &[PathBuf]) -> Result<()> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    atomic_write(file, serde_json::to_string_pretty(all).map_err(|e| e.to_string())?.as_bytes())
}

pub fn remember(file: &Path, path: &Path) -> Result<()> {
    let mut all = list(file);
    all.retain(|p| p != path);
    all.insert(0, path.into());
    all.truncate(KEEP);
    write(file, &all)
}

/// 只從清單拿掉
pub fn forget(file: &Path, path: &Path) -> Result<()> {
    let mut all = list(file);
    all.retain(|p| p != path);
    write(file, &all)
}

/// 已不存在的資料夾不顯示；外接磁碟之後接回來仍會出現，所以不從清單刪除
pub fn papers(file: &Path) -> Vec<Paper> {
    list(file).iter().filter_map(|p| glance(p)).collect()
}

fn glance(root: &Path) -> Option<Paper> {
    if !root.is_dir() {
        return None;
    }
    let (main, slides) = (root.join("main.md"), root.join("slides.json"));
    let mut head = vec![];
    if let Ok(f) = std::fs::File::open(&main) {
        let _ = f.take(HEAD).read_to_end(&mut head);
    }
    let text = String::from_utf8_lossy(&head).trim_end_matches('\u{fffd}').replace("\r\n", "\n");
    let deck: serde_json::Value =
        read_opt(&slides).ok().flatten().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    let time = |p: &Path| Some(p.metadata().ok()?.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64);
    // 資料夾自己的時間只在還沒有任何檔案時才算數
    let modified = time(&main).max(time(&slides)).or_else(|| time(root));
    Some(Paper {
        path: root.to_string_lossy().into(),
        name: root.file_name().unwrap_or_default().to_string_lossy().into(),
        text,
        cover: deck["slides"][0]["title"].as_str().unwrap_or("").into(),
        modified: modified.unwrap_or(0),
    })
}

/// 給 AI 工具看的說明，放在所有文件的上一層；作者改過或已經有了就不動
pub fn guide(parent: &Path) {
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new().write(true).create_new(true).open(parent.join("GEMINI.md")) {
        let _ = f.write_all(include_bytes!("GEMINI.md"));
    }
}

/// 在 parent 裡開一個新資料夾；同名時加上編號，不碰既有的
pub fn create(parent: &Path, name: &str) -> Result<PathBuf> {
    std::fs::create_dir_all(parent).map_err(|e| format!("無法建立 {}：{e}", parent.display()))?;
    let clean: String = name.chars().map(|c| if c.is_control() || r#"\/:*?"<>|"#.contains(c) { ' ' } else { c }).collect();
    let clean: String = clean.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(120).collect();
    let clean = match clean.trim_matches(['.', ' ']) {
        "" => "未命名",
        s => s,
    };
    for n in 1..10_000 {
        let path = parent.join(if n == 1 { clean.into() } else { format!("{clean} {n}") });
        match std::fs::create_dir(&path) {
            Ok(()) => return Ok(path),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("無法建立資料夾：{e}")),
        }
    }
    Err("同名的文件太多了".into())
}
