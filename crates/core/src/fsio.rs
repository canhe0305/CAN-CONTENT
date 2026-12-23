use crate::language::say;
use crate::Result;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};

pub fn sha256(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

pub fn err(path: &Path, e: impl std::fmt::Display) -> String {
    let name = path.file_name().unwrap_or(path.as_os_str()).to_string_lossy();
    say(format!("{name}：{e}"), format!("{name}: {e}"))
}

/// 檔案不存在回傳 None；存在但不是 UTF-8 則報錯，絕不猜測編碼。
pub fn read_opt(path: &Path) -> Result<Option<String>> {
    match fs::read(path) {
        Ok(b) => String::from_utf8(b).map(Some).map_err(|_| err(path, say("不是 UTF-8 編碼", "not UTF-8 text"))),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(err(path, e)),
    }
}

/// 已 fsync、等待 rename 的暫存檔；未提交就丟棄時自動刪除。
pub struct Staged {
    tmp: PathBuf,
    dest: PathBuf,
}

impl Staged {
    pub fn new(path: &Path, bytes: &[u8]) -> Result<Self> {
        Self::write(path, bytes, true)
    }

    fn write(path: &Path, bytes: &[u8], sync: bool) -> Result<Self> {
        // 目標是符號連結時寫入其真身，不把連結換成普通檔案。
        let dest = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        let name = dest.file_name().ok_or(say("無效路徑", "That path isn’t valid"))?.to_string_lossy().into_owned();
        let staged = Staged { tmp: dest.with_file_name(format!(".{name}.can.tmp")), dest };
        let write = || -> std::io::Result<()> {
            let mut f = fs::File::create(&staged.tmp)?;
            f.write_all(bytes)?;
            if let Ok(m) = fs::metadata(&staged.dest) {
                f.set_permissions(m.permissions())?;
            }
            if sync { f.sync_all() } else { Ok(()) }
        };
        write().map_err(|e| err(path, e))?;
        Ok(staged)
    }

    pub fn commit(self) -> Result<()> {
        fs::rename(&self.tmp, &self.dest).map_err(|e| err(&self.dest, e))
    }
}

impl Drop for Staged {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.tmp);
    }
}

pub fn atomic_write(path: &Path, bytes: &[u8]) -> Result<()> {
    Staged::new(path, bytes)?.commit()
}

/// App 自己的清單：同樣不會寫到一半，但不等磁碟落盤。丟了也只是少記得幾個位置
pub fn quick_write(path: &Path, bytes: &[u8]) -> Result<()> {
    Staged::write(path, bytes, false)?.commit()
}

pub fn remove_opt(path: &Path) -> Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(err(path, e)),
        _ => Ok(()),
    }
}
