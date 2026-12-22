//! _assets/：靜態圖片按內容哈希命名去重。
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

/// 回傳可直接寫進 Markdown 的相對路徑。
pub fn import(root: &Path, bytes: &[u8]) -> Result<String> {
    let ext = sniff(bytes).ok_or("只支援 PNG、JPG、WebP、GIF、SVG 圖片")?;
    let sha = sha256(bytes);
    let dir = root.join("_assets");
    std::fs::create_dir_all(&dir).map_err(|e| format!("無法建立 _assets：{e}"))?;
    // 八位哈希撞名但內容不同時加長，絕不覆蓋別的圖
    for len in [8, 16, 64] {
        let name = format!("img-{}.{ext}", &sha[..len]);
        let path = dir.join(&name);
        match std::fs::read(&path) {
            Ok(old) if old != bytes => continue,
            Ok(_) => {}
            Err(_) => atomic_write(&path, bytes)?,
        }
        return Ok(format!("_assets/{name}"));
    }
    Err("圖片命名衝突".into())
}

/// 只允許讀取專案資料夾內的圖片；`..` 與指向外部的符號連結都會被擋下。
pub fn locate(root: &Path, relative: &str) -> Option<PathBuf> {
    let path = std::fs::canonicalize(root.join(relative)).ok()?;
    (path.starts_with(root) && mime(&path).is_some()).then_some(path)
}
