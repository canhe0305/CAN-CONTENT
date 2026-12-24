//! CAN CONTENT 核心：不依賴 Tauri，所有檔案主權相關的邏輯都在這裡並可獨立測試。
pub mod align;
pub mod assets;
pub mod audit;
pub mod blocks;
pub mod docx;
pub mod drift;
pub mod export;
pub mod fsio;
pub mod history;
pub mod keeping;
pub mod language;
pub mod merge;
pub mod noise;
pub mod office;
pub mod pen;
pub mod powerpoint;
pub mod word;
pub mod project;
pub mod daily;
pub mod shelf;
pub mod tidy;
pub mod versions;
pub mod watch;

pub type Result<T> = std::result::Result<T, String>;
