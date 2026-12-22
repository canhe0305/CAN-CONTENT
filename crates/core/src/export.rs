//! 單向出口：產物只能寫到專案資料夾之外。
use crate::fsio::atomic_write;
use crate::Result;
use std::path::Path;

pub fn write_outside(root: &Path, dest: &Path, bytes: &[u8]) -> Result<()> {
    let dir = dest.parent().and_then(|d| std::fs::canonicalize(d).ok()).ok_or("目標資料夾不存在")?;
    if dir.starts_with(root) {
        return Err("匯出檔不能放在專案資料夾裡，請換一個位置".into());
    }
    let name = dest.file_name().ok_or("無效的檔名")?;
    atomic_write(&dir.join(name), bytes)
}
