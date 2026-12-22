//! CAN-INPUT 核心：不依賴 Tauri，所有檔案主權相關的邏輯都在這裡並可獨立測試。
pub mod assets;
pub mod blocks;
pub mod drift;
pub mod fsio;
pub mod history;
pub mod project;
pub mod watch;

pub type Result<T> = std::result::Result<T, String>;
