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
    let l = library(app)?;
    let home = l.daily_home();
    let chosen = *home != l.all[0];
    // 外接磁碟拔掉時不要在原處造出一個空的
    if chosen && !home.is_dir() {
        return Err(say(format!("找不到資料夾 {}", home.display()), format!("Can’t find the folder {}", home.display())));
    }
    let dir = daily::dir(home);
    let dir = std::fs::canonicalize(&dir).unwrap_or(dir);
    // 別的資料夾裡以日期命名的是使用者自己的，不能併
    let old = if chosen { vec![] } else { daily::merge(&dir)? };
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

/// 正好開著時用同一個，自己寫的才不會被當成外部修改。沒開著時也一直用同一個，留底才知道隔了多久
pub fn the_daily(app: &AppHandle) -> Result<Arc<Project>> {
    static LAST: Mutex<Option<Arc<Project>>> = Mutex::new(None);
    let p = daily::open(&daily_dir(app)?)?;
    if let Some(c) = app.state::<Current>().get().ok().filter(|c| c.root() == p.root()) {
        return Ok(c);
    }
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if last.as_ref().is_none_or(|l| l.root() != p.root()) {
        *last = Some(Arc::new(p));
    }
    Ok(last.clone().unwrap())
}

/// 可以放在哪些資料夾，和現在的是哪一個
#[derive(Serialize)]
pub struct Places {
    current: PathBuf,
    all: Vec<PathBuf>,
}

#[tauri::command(async)]
pub fn daily_places(app: AppHandle) -> Result<Places> {
    let l = library(&app)?;
    let current = l.daily_home().to_path_buf();
    let mut all: Vec<_> = l.all.iter().enumerate().filter(|(i, p)| *i == 0 || p.is_dir()).map(|(_, p)| p.clone()).collect();
    if !all.contains(&current) {
        all.push(current.clone());
    }
    Ok(Places { current, all })
}

/// 換到另一個資料夾。介面要先把每個視窗的 Daily 都存好
#[tauri::command(async)]
pub fn daily_move(app: AppHandle, window: WebviewWindow, to: PathBuf) -> Result<Wrote> {
    let _one = writing();
    // 原來的位置不見了（磁碟拔掉）也換得了，只是沒有東西可以搬
    let from = daily_dir(&app).ok();
    let l = library(&app)?;
    if !l.all.contains(&to) {
        return Err(say("找不到這個資料夾", "Can’t find this folder").into());
    }
    let was = l.daily_home().to_path_buf();
    let place = |to: PathBuf| change_library(&app, |l| l.daily = (to != l.all[0]).then_some(to));
    let dir = daily::dir(&to);
    let dir = std::fs::canonicalize(&dir).unwrap_or(dir);
    std::fs::create_dir_all(&to).map_err(|e| e.to_string())?;
    let moved = from.as_ref().map_or(Ok(false), |from| daily::relocate(from, &dir))?;
    if let Err(e) = place(to) {
        if let (true, Some(from)) = (moved, &from) {
            let _ = daily::relocate(&dir, from);
        }
        let _ = place(was);
        return Err(e);
    }
    let p = the_daily(&app)?;
    let now = p.load()?.main;
    Ok(wrote(&window, &p, now))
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
