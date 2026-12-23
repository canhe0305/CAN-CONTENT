//! Daily：讀寫、清空、收圖片與檔案。每次寫入都要先拿 `writing()`，再用 `wrote()` 告訴其他視窗。

use can_content_core::language::say;
use crate::board;
use crate::document::Current;
use crate::home::{change_library, library, shelf_file};
use crate::transfer::{draft_of, Incoming};
use can_content_core::project::{Content, Doc, Project, SaveResult};
use can_content_core::{assets, daily, shelf, Result};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

/// 以前一天一個資料夾，第一次用到時併成一份
pub fn daily_dir(app: &AppHandle) -> Result<PathBuf> {
    static LOCK: Mutex<()> = Mutex::new(());
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = daily::dir(&library(app)?.all[0]);
    let dir = std::fs::canonicalize(&dir).unwrap_or(dir);
    let old = daily::merge(&dir)?;
    if !old.is_empty() {
        for path in &old {
            shelf::forget(&shelf_file(app)?, path)?;
        }
        // 它現在是一份文件，不再是裝文件的資料夾
        change_library(app, |l| {
            l.leave(&dir);
            l.hidden.retain(|p| !old.contains(p));
        })?;
    }
    *DAILY_AT.lock().unwrap_or_else(|e| e.into_inner()) = Some(dir.clone());
    Ok(dir)
}

/// Daily 有好幾個視窗在寫，比對與寫入要一次一個
pub static WRITING: Mutex<()> = Mutex::new(());
pub fn writing() -> std::sync::MutexGuard<'static, ()> {
    WRITING.lock().unwrap_or_else(|e| e.into_inner())
}
pub static DAILY_AT: Mutex<Option<PathBuf>> = Mutex::new(None);

/// 正好開著時用同一個，自己寫的才不會被當成外部修改
pub fn the_daily(app: &AppHandle) -> Result<Arc<Project>> {
    let p = daily::open(&daily_dir(app)?)?;
    Ok(app.state::<Current>().get().ok().filter(|c| c.root() == p.root()).unwrap_or_else(|| Arc::new(p)))
}

#[derive(Serialize)]
pub struct Daily {
    root: PathBuf,
    text: String,
    sha: Option<String>,
}

#[tauri::command(async)]
pub fn daily(app: AppHandle) -> Result<Daily> {
    let root = daily_dir(&app)?;
    // 還沒開始的時候只是看看，不建立任何東西
    if !root.is_dir() {
        return Ok(Daily { root, text: String::new(), sha: None });
    }
    let now = the_daily(&app)?.load()?.main;
    Ok(Daily { root, text: now.text.unwrap_or_default(), sha: now.sha })
}

/// 把 Daily 裡的一張圖片抄進開著的文件
#[tauri::command(async)]
pub fn daily_use(app: AppHandle, path: String) -> Result<String> {
    let bytes = daily::picture(&daily_dir(&app)?, &path)?;
    assets::import(app.state::<Current>().get()?.assets_dir(), &bytes)
}

#[tauri::command(async)]
pub fn daily_open(app: AppHandle, day: String) -> Result<String> {
    let p = the_daily(&app)?;
    daily::begin(&p, &day)?;
    Ok(p.root().to_string_lossy().into())
}

/// 寫好的內容，其他視窗也要跟上；from 是哪個視窗寫的
#[derive(Clone, Serialize)]
pub struct Wrote {
    root: PathBuf,
    text: Option<String>,
    sha: Option<String>,
    from: String,
    /// 剛清掉的內容
    was: Option<String>,
}

pub fn wrote(window: &WebviewWindow, p: &Project, now: Content) -> Wrote {
    let w = Wrote { root: p.root().into(), text: now.text, sha: now.sha, from: window.label().into(), was: None };
    let _ = window.emit("daily", w.clone());
    w
}

#[tauri::command(async)]
pub fn daily_add(app: AppHandle, window: WebviewWindow, day: String, text: String) -> Result<Wrote> {
    let p = the_daily(&app)?;
    let _one = writing();
    let (_, now) = daily::append(&p, &day, &text)?;
    Ok(wrote(&window, &p, now))
}

#[tauri::command(async)]
pub fn daily_clear(app: AppHandle, window: WebviewWindow) -> Result<Wrote> {
    let p = the_daily(&app)?;
    let _one = writing();
    let (was, now) = daily::clear(&p)?;
    Ok(Wrote { was: Some(was), ..wrote(&window, &p, now) })
}

#[tauri::command(async)]
pub fn daily_save(app: AppHandle, window: WebviewWindow, text: String, base: Option<String>) -> Result<SaveResult> {
    let p = the_daily(&app)?;
    let _one = writing();
    let done = p.save(Doc::Main, &text, base.as_deref())?;
    if let SaveResult::Saved { sha } = &done {
        wrote(&window, &p, Content { text: Some(text), sha: Some(sha.clone()) });
    }
    Ok(done)
}

#[tauri::command(async)]
pub fn daily_image(app: AppHandle, request: tauri::ipc::Request) -> Result<String> {
    let Some(bytes) = crate::bytes::of(&request) else {
        return Err(say("圖片資料格式不符", "The image data isn’t in the expected format").into());
    };
    assets::import(the_daily(&app)?.root(), &bytes)
}

/// 從網頁拖來的圖片只有網址，把圖片本身存下來
#[tauri::command(async)]
pub fn daily_fetch(app: AppHandle, url: String) -> Result<String> {
    assets::import(the_daily(&app)?.root(), &board::fetch(&url)?)
}

#[tauri::command(async)]
pub fn daily_board(app: AppHandle, drag: bool) -> Result<Option<String>> {
    let Some(png) = board::on_main(&app, move || board::picture(drag))? else { return Ok(None) };
    assets::import(the_daily(&app)?.root(), &png).map(Some)
}

#[tauri::command(async)]
pub fn daily_source(app: AppHandle, drag: bool) -> Result<Option<String>> {
    board::on_main(&app, move || board::source(drag))
}

/// 整個檔案的內容，圖片一起存好
#[tauri::command(async)]
pub fn daily_file(app: AppHandle, file: Incoming) -> Result<String> {
    let p = the_daily(&app)?;
    let (draft, _) = draft_of(p.root(), vec![file]);
    let source = draft.sources.first().ok_or(say("沒有內容", "There’s nothing in it"))?;
    if let Some(e) = &source.error {
        return Err(e.clone());
    }
    let text = source.text();
    for (path, bytes) in draft.media.files.iter().filter(|(path, _)| text.contains(path.as_str())) {
        if assets::import(p.root(), bytes)? != *path {
            return Err(say("_assets 同時被改動，請再試一次", "_assets was changed at the same moment. Please try again.").into());
        }
    }
    Ok(text)
}
