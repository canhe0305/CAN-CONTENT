//! _assets/：靜態圖片按內容哈希命名去重。
use crate::language::say;
use crate::fsio::{atomic_write, sha256};
use crate::Result;
use std::path::{Path, PathBuf};

pub fn mime(path: &Path) -> Option<&'static str> {
    Some(match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        _ => return None,
    })
}

/// 依檔頭判斷格式，不信任副檔名。
fn sniff(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("png")
    } else if b.starts_with(b"\xff\xd8\xff") {
        Some("jpg")
    } else if b.starts_with(b"GIF8") {
        Some("gif")
    } else if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP") {
        Some("webp")
    } else if std::str::from_utf8(b).is_ok_and(|s| s.contains("<svg")) {
        Some("svg")
    } else {
        None
    }
}

/// 這份內容在 _assets 裡該叫什麼（不寫入）。八位哈希撞名但內容不同時加長，絕不覆蓋別的圖。
pub fn name_for(root: &Path, bytes: &[u8]) -> Result<String> {
    let ext = sniff(bytes).ok_or(say("只支援 PNG、JPG、WebP、GIF、SVG 圖片", "Only PNG, JPG, WebP, GIF and SVG images are supported"))?;
    let sha = sha256(bytes);
    [8, 16, 64]
        .into_iter()
        .map(|len| format!("_assets/img-{}.{ext}", &sha[..len]))
        .find(|p| std::fs::read(root.join(p)).map_or(true, |old| old == bytes))
        .ok_or_else(|| say("圖片命名衝突", "Another image already has this name").into())
}

/// 回傳可直接寫進 Markdown 的相對路徑。
pub fn import(root: &Path, bytes: &[u8]) -> Result<String> {
    let relative = name_for(root, bytes)?;
    let path = root.join(&relative);
    if !path.exists() {
        std::fs::create_dir_all(root.join("_assets")).map_err(|e| say(format!("無法建立 _assets：{e}"), format!("Couldn’t create _assets: {e}")))?;
        atomic_write(&path, bytes)?;
    }
    Ok(relative)
}

/// 只允許讀取專案資料夾內的圖片；`..` 與指向外部的符號連結都會被擋下。
pub fn locate(root: &Path, relative: &str) -> Option<PathBuf> {
    locate_in(root, root, relative)
}

pub fn locate_in(dir: &Path, base: &Path, relative: &str) -> Option<PathBuf> {
    let path = std::fs::canonicalize(dir.join(relative)).ok()?;
    (path.starts_with(base) && mime(&path).is_some()).then_some(path)
}
