//! 看得到的版本：和正文放在一起的「版本 1.md」「版本 2.md」，還有匯入時的原版。這裡只管檔名與位置，什麼時候留一版在 `keeping.rs`。
use crate::fsio::atomic_write;
use crate::language::say;
use crate::Result;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const NAMES: [&str; 2] = ["版本 ", "Version "];
const FOLDERS: [&str; 2] = [" 版本", " versions"];
const ORIGINALS: [&str; 2] = ["（原版）", " (original)"];

pub fn name(n: u32) -> String {
    say(format!("版本 {n}"), format!("Version {n}"))
}

/// 「版本 3」是第幾版；換過語言的兩種都認得
pub fn number(name: &str) -> Option<u32> {
    let digits = NAMES.iter().find_map(|n| name.strip_prefix(n))?;
    digits.bytes().all(|b| b.is_ascii_digit()).then(|| digits.parse().ok()).flatten()
}

fn parts(name: &str) -> (&str, &str) {
    name.rsplit_once('.').unwrap_or((name, ""))
}

pub fn is_version(file: &str) -> bool {
    let (stem, ext) = parts(file);
    ext.eq_ignore_ascii_case("md") && number(stem).is_some()
}

pub fn is_original(file: &str) -> bool {
    let (stem, ext) = parts(file);
    !ext.is_empty() && ORIGINALS.iter().any(|o| stem.ends_with(o))
}

fn in_obsidian(path: &Path) -> bool {
    path.ancestors().skip(1).any(|d| d.join(".obsidian").is_dir())
}

/// 單檔筆記旁邊的「<名字> 版本」資料夾；還沒有的話回傳要用的名字
pub fn folder_of(note: &Path) -> PathBuf {
    let stem = note.file_stem().unwrap_or_default().to_string_lossy();
    let all = FOLDERS.map(|f| note.with_file_name(format!("{stem}{f}")));
    all.iter().find(|p| p.is_dir()).cloned().unwrap_or_else(|| note.with_file_name(format!("{stem}{}", say(FOLDERS[0], FOLDERS[1]))))
}

/// 這份文件的版本放在哪裡。自己有資料夾的就在裡面；Obsidian 庫裡的收進隱藏資料夾，不混進筆記與搜尋；其餘的在旁邊開一個
pub fn place(main: &Path, meta: &Path) -> PathBuf {
    if main.parent() == Some(meta) || in_obsidian(main) {
        return meta.into();
    }
    folder_of(main)
}

/// 由新到舊
pub fn list(dir: &Path) -> Vec<(u32, PathBuf)> {
    let all = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path());
    let mut out: Vec<_> = all
        .filter_map(|p| {
            let file = p.file_name()?.to_str()?;
            Some((is_version(file).then(|| number(parts(file).0)).flatten()?, p))
        })
        .collect();
    out.sort_by(|a, b| b.cmp(a));
    out
}

pub fn originals(dir: &Path) -> Vec<PathBuf> {
    let all = std::fs::read_dir(dir).into_iter().flatten().flatten();
    let mut out: Vec<_> = all.filter(|e| !e.file_name().to_string_lossy().starts_with(['.', '~']) && is_original(&e.file_name().to_string_lossy())).map(|e| e.path()).collect();
    out.sort();
    out
}

/// 放在旁邊的資料夾裡時，圖片要多往上一層才找得到
const IMAGES: [[&str; 2]; 3] = [["](_assets/", "](../_assets/"], ["](<_assets/", "](<../_assets/"], ["src=\"_assets/", "src=\"../_assets/"]];

pub fn write(dir: &Path, main: &Path, n: u32, text: &str, at: SystemTime) -> Result<()> {
    std::fs::create_dir_all(dir).map_err(|e| say(format!("無法建立資料夾：{e}"), format!("Couldn’t create the folder: {e}")))?;
    let nested = dir.parent() == main.parent();
    let text = if nested { IMAGES.iter().fold(text.to_string(), |t, [from, to]| t.replace(from, to)) } else { text.into() };
    let path = dir.join(format!("{}.md", name(n)));
    atomic_write(&path, text.as_bytes())?;
    // 日期是寫下那些字的時候，不是留下來的時候
    let _ = std::fs::File::options().write(true).open(&path).and_then(|f| f.set_modified(at));
    Ok(())
}

pub fn read(path: &Path, main: &Path) -> Result<String> {
    let text = std::fs::read_to_string(path).map_err(|e| say(format!("無法讀取：{e}"), format!("Can’t read it: {e}")))?;
    let nested = path.parent().and_then(Path::parent) == main.parent();
    Ok(if nested { IMAGES.iter().fold(text, |t, [to, from]| t.replace(from, to)) } else { text })
}

/// 把匯入的那個檔案原封不動放進文件的資料夾，檔名寫明是原版。已經有一樣的就不重複放
pub fn keep_original(root: &Path, file: &str, bytes: &[u8]) -> Result<PathBuf> {
    let (stem, ext) = parts(file);
    let mark = say(ORIGINALS[0], ORIGINALS[1]);
    for n in 1..1000 {
        let count = if n == 1 { String::new() } else { format!(" {n}") };
        let path = root.join(format!("{stem}{count}{mark}.{ext}"));
        match std::fs::read(&path) {
            Ok(old) if old == bytes => return Ok(path),
            Ok(_) => continue,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return atomic_write(&path, bytes).map(|()| path),
            Err(e) => return Err(crate::fsio::err(&path, e)),
        }
    }
    Err(say("同名的檔案太多了", "Too many files have this name").into())
}

pub fn millis(path: &Path) -> Option<u64> {
    Some(path.metadata().ok()?.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64)
}
