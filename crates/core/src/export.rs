//! 單向出口：產物只能寫到專案資料夾之外。
use crate::language::say;
use crate::fsio::atomic_write;
use crate::Result;
use std::path::Path;

pub fn write_outside(root: &Path, dest: &Path, bytes: &[u8]) -> Result<()> {
    let dir = dest.parent().and_then(|d| std::fs::canonicalize(d).ok()).ok_or(say("目標資料夾不存在", "That folder doesn’t exist"))?;
    if dir.starts_with(root) {
        return Err(say("匯出檔不能放在專案資料夾裡，請換一個位置", "Exports can’t go inside the document’s own folder. Choose another place.").into());
    }
    let name = dest.file_name().ok_or(say("無效的檔名", "That file name isn’t valid"))?;
    atomic_write(&dir.join(name), bytes)
}
