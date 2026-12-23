//! 說中文還是英文。整個程式同一時間只說一種，由介面決定；使用者的內容與檔案格式不在此列。
use std::sync::atomic::{AtomicBool, Ordering};

static ENGLISH: AtomicBool = AtomicBool::new(false);

pub fn use_english(on: bool) {
    ENGLISH.store(on, Ordering::Relaxed);
}

/// 同一句話的兩種寫法，挑現在該說的
pub fn say<T>(zh: T, en: T) -> T {
    if ENGLISH.load(Ordering::Relaxed) {
        en
    } else {
        zh
    }
}
