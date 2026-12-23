#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod board;
mod place;
mod print;

use base64::Engine;
use place::Rect;
use can_input_core::align::{align, Comparison};
use can_input_core::audit::{self, Asset};
use can_input_core::merge::{self, Draft, PdfItem, Plan, Target};
use can_input_core::assets;
use can_input_core::blocks::{self, Analysis};
use can_input_core::{daily, docx};
use can_input_core::noise::Noise;
use can_input_core::drift::{resolve, Card, Link};
use can_input_core::export::write_outside;
use can_input_core::project::{Content, Doc, External, HistoryItem, Project, SaveResult, Snapshot, VersionCompare};
use can_input_core::watch::{watch, Watch};
use can_input_core::shelf::{self, Libraries, Listing, Paper};
use can_input_core::Result;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use tauri::http::{header, Response, StatusCode};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_opener::OpenerExt;

#[derive(Default)]
struct Current(Mutex<Option<(Arc<Project>, Option<Watch>)>>);

impl Current {
    fn lock(&self) -> MutexGuard<'_, Option<(Arc<Project>, Option<Watch>)>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn get(&self) -> Result<Arc<Project>> {
        self.lock().as_ref().map(|(p, _)| p.clone()).ok_or_else(|| "尚未開啟專案".into())
    }
}

/// 帶上 root，讓介面丟棄切換專案前的遲到事件
#[derive(Clone, Serialize)]
struct Payload {
    root: String,
    event: External,
}

// 全部標為 async：磁碟工作不佔用介面主執行緒

#[tauri::command(async)]
fn initial_path() -> Option<String> {
    std::env::args().nth(1).filter(|p| Path::new(p).is_dir() || merge::kind_of(Path::new(p)).is_some())
}

fn shelf_file(app: &AppHandle) -> Result<PathBuf> {
    app.path().app_data_dir().map(|d| d.join("recent.json")).map_err(|e| e.to_string())
}

fn libraries_file(app: &AppHandle) -> Result<PathBuf> {
    app.path().app_data_dir().map(|d| d.join("folders.json")).map_err(|e| e.to_string())
}

fn library(app: &AppHandle) -> Result<Libraries> {
    let home = app.path().document_dir().map_err(|e| e.to_string())?.join("CAN-INPUT");
    let home = std::fs::canonicalize(&home).unwrap_or(home);
    Ok(Libraries::load(&libraries_file(app)?, &home, &shelf_file(app)?))
}

fn change_library(app: &AppHandle, change: impl FnOnce(&mut Libraries)) -> Result<()> {
    // 讀、改、寫是一件事，兩邊同時改不會互相蓋掉；沒變就不寫
    static LOCK: Mutex<()> = Mutex::new(());
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let file = libraries_file(app)?;
    let mut l = library(app)?;
    let was = l.clone();
    change(&mut l);
    if l != was || !file.exists() {
        l.save(&file)?;
    }
    Ok(())
}

#[derive(Serialize)]
struct Folder {
    path: PathBuf,
    name: String,
    missing: bool,
    current: bool,
}

/// 第一個是預設的
#[tauri::command(async)]
fn libraries(app: AppHandle) -> Result<Vec<Folder>> {
    let l = library(&app)?;
    Ok(l.all
        .iter()
        .enumerate()
        .map(|(i, p)| Folder {
            path: p.clone(),
            name: p.file_name().unwrap_or(p.as_os_str()).to_string_lossy().into(),
            // 預設的在第一份文件建立時才產生
            missing: i > 0 && !p.is_dir(),
            current: *p == l.current,
        })
        .collect())
}

#[tauri::command(async)]
fn is_library(path: PathBuf) -> bool {
    shelf::is_library(&path)
}

#[tauri::command(async)]
fn browse(path: PathBuf) -> Result<Listing> {
    shelf::browse(&path)
}

/// 常去的地方：家目錄底下的幾個與外接磁碟
#[tauri::command(async)]
fn places(app: AppHandle) -> Vec<(String, PathBuf)> {
    let p = app.path();
    let mut out: Vec<(String, PathBuf)> = [("桌面", p.desktop_dir()), ("文件", p.document_dir()), ("下載", p.download_dir()), ("個人", p.home_dir())]
        .into_iter()
        .filter_map(|(n, d)| Some((n.into(), d.ok()?)))
        .collect();
    #[cfg(target_os = "macos")]
    out.extend(std::fs::read_dir("/Volumes").into_iter().flatten().flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).map(|e| (e.file_name().to_string_lossy().into(), e.path())));
    #[cfg(windows)]
    out.extend(('C'..='Z').map(|c| (format!("{c}:"), PathBuf::from(format!("{c}:\\")))).filter(|(_, p)| p.is_dir()));
    out
}

/// 在這裡開一個新的資料夾並換過去
#[tauri::command(async)]
fn new_library(app: AppHandle, parent: PathBuf, name: String) -> Result<()> {
    enter_library(app, shelf::create(&parent, &name)?, true)
}

/// 換到這個資料夾；create 時不存在就建立，既有的內容不動
#[tauri::command(async)]
fn enter_library(app: AppHandle, path: PathBuf, create: bool) -> Result<()> {
    if create {
        std::fs::create_dir_all(&path).map_err(|e| format!("無法建立資料夾：{e}"))?;
        shelf::guide(&path);
    }
    let path = std::fs::canonicalize(&path).unwrap_or(path);
    change_library(&app, |l| l.enter(&path))
}

#[tauri::command(async)]
fn leave_library(app: AppHandle, path: PathBuf) -> Result<()> {
    change_library(&app, |l| l.leave(&path))
}

#[tauri::command(async)]
fn papers(app: AppHandle) -> Result<Vec<Paper>> {
    Ok(library(&app)?.papers(&shelf_file(&app)?))
}

#[tauri::command(async)]
fn remember(app: AppHandle, path: PathBuf) -> Result<()> {
    change_library(&app, |l| l.hidden.retain(|p| *p != path))?;
    shelf::remember(&shelf_file(&app)?, &path)
}

#[tauri::command(async)]
fn forget(app: AppHandle, path: PathBuf) -> Result<()> {
    change_library(&app, |l| {
        if l.owns(&path) && !l.hidden.contains(&path) {
            l.hidden.push(path.clone());
        }
    })?;
    shelf::forget(&shelf_file(&app)?, &path)
}

/// 新文件放在目前的資料夾，不必先想好位置
#[tauri::command(async)]
fn create_project(app: AppHandle, name: String) -> Result<String> {
    let l = library(&app)?;
    // 外接磁碟拔掉時不要在原處造出一個空的
    if l.current != l.all[0] && !l.current.is_dir() {
        return Err(format!("找不到資料夾 {}", l.current.display()));
    }
    let path = shelf::create(&l.current, &name)?;
    shelf::guide(&l.current);
    Ok(path.to_string_lossy().into())
}

/// 取消匯入時收回剛建立的資料夾；remove_dir 只在裡面是空的時候才會成功
#[tauri::command(async)]
fn drop_empty(app: AppHandle, path: PathBuf) -> Result<()> {
    if std::fs::remove_dir(&path).is_ok() {
        shelf::forget(&shelf_file(&app)?, &path)?;
    }
    Ok(())
}

// ── 日常 ──

/// 以前一天一個資料夾，第一次用到時併成一份
fn daily_dir(app: &AppHandle) -> Result<PathBuf> {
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
static WRITING: Mutex<()> = Mutex::new(());
fn writing() -> std::sync::MutexGuard<'static, ()> {
    WRITING.lock().unwrap_or_else(|e| e.into_inner())
}
static DAILY_AT: Mutex<Option<PathBuf>> = Mutex::new(None);

/// 正好開著時用同一個，自己寫的才不會被當成外部修改
fn the_daily(app: &AppHandle) -> Result<Arc<Project>> {
    let p = daily::open(&daily_dir(app)?)?;
    Ok(app.state::<Current>().get().ok().filter(|c| c.root() == p.root()).unwrap_or_else(|| Arc::new(p)))
}

#[derive(Serialize)]
struct Daily {
    root: PathBuf,
    text: String,
    sha: Option<String>,
}

#[tauri::command(async)]
fn daily(app: AppHandle) -> Result<Daily> {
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
fn daily_use(app: AppHandle, path: String) -> Result<String> {
    let bytes = daily::picture(&daily_dir(&app)?, &path)?;
    assets::import(app.state::<Current>().get()?.root(), &bytes)
}

#[tauri::command(async)]
fn daily_open(app: AppHandle, day: String) -> Result<String> {
    let p = the_daily(&app)?;
    daily::begin(&p, &day)?;
    Ok(p.root().to_string_lossy().into())
}

/// 寫好的內容，其他視窗也要跟上；from 是哪個視窗寫的
#[derive(Clone, Serialize)]
struct Wrote {
    root: PathBuf,
    text: Option<String>,
    sha: Option<String>,
    from: String,
    /// 剛清掉的內容
    was: Option<String>,
}

fn wrote(window: &WebviewWindow, p: &Project, now: Content) -> Wrote {
    let w = Wrote { root: p.root().into(), text: now.text, sha: now.sha, from: window.label().into(), was: None };
    let _ = window.emit("daily", w.clone());
    w
}

#[tauri::command(async)]
fn daily_add(app: AppHandle, window: WebviewWindow, day: String, text: String) -> Result<Wrote> {
    let p = the_daily(&app)?;
    let _one = writing();
    let (_, now) = daily::append(&p, &day, &text)?;
    Ok(wrote(&window, &p, now))
}

#[tauri::command(async)]
fn daily_clear(app: AppHandle, window: WebviewWindow) -> Result<Wrote> {
    let p = the_daily(&app)?;
    let _one = writing();
    let (was, now) = daily::clear(&p)?;
    Ok(Wrote { was: Some(was), ..wrote(&window, &p, now) })
}

#[tauri::command(async)]
fn daily_save(app: AppHandle, window: WebviewWindow, text: String, base: Option<String>) -> Result<SaveResult> {
    let p = the_daily(&app)?;
    let _one = writing();
    let done = p.save(Doc::Main, &text, base.as_deref())?;
    if let SaveResult::Saved { sha } = &done {
        wrote(&window, &p, Content { text: Some(text), sha: Some(sha.clone()) });
    }
    Ok(done)
}

#[tauri::command(async)]
fn daily_image(app: AppHandle, request: tauri::ipc::Request) -> Result<String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("圖片資料格式不符".into());
    };
    assets::import(the_daily(&app)?.root(), bytes)
}

/// 從網頁拖來的圖片只有網址，把圖片本身存下來
#[tauri::command(async)]
fn daily_fetch(app: AppHandle, url: String) -> Result<String> {
    assets::import(the_daily(&app)?.root(), &board::fetch(&url)?)
}

#[tauri::command(async)]
fn daily_board(app: AppHandle, drag: bool) -> Result<Option<String>> {
    let Some(png) = board::on_main(&app, move || board::picture(drag))? else { return Ok(None) };
    assets::import(the_daily(&app)?.root(), &png).map(Some)
}

#[tauri::command(async)]
fn daily_source(app: AppHandle, drag: bool) -> Result<Option<String>> {
    board::on_main(&app, move || board::source(drag))
}

/// 整個檔案的內容，圖片一起存好
#[tauri::command(async)]
fn daily_file(app: AppHandle, file: Incoming) -> Result<String> {
    let p = the_daily(&app)?;
    let (draft, _) = draft_of(p.root(), vec![file]);
    let source = draft.sources.first().ok_or("沒有內容")?;
    if let Some(e) = &source.error {
        return Err(e.clone());
    }
    let text = source.text();
    for (path, bytes) in draft.media.files.iter().filter(|(path, _)| text.contains(path.as_str())) {
        if assets::import(p.root(), bytes)? != *path {
            return Err("_assets 同時被改動，請再試一次".into());
        }
    }
    Ok(text)
}

// ── Daily 的圓與小紙 ──

/// 收起來之前的位置與大小
static WINDOW: Mutex<Option<(PhysicalPosition<i32>, PhysicalSize<u32>)>> = Mutex::new(None);
const PAPER: (f64, f64) = (300.0, 340.0);
/// 圓平時的視窗：圓心就在螢幕的邊上
const IDLE: f64 = 64.0;
/// 動起來時的視窗；螢幕的邊離它的外緣 16
const WIDE: f64 = 160.0;
const RADIUS: f64 = 24.0;

/// 靠在哪一邊、多高（0 是最上面）
#[derive(Clone, Copy, Serialize, Deserialize)]
struct Dock {
    right: bool,
    y: f64,
}

/// 圓的視窗該在哪裡；area 是螢幕可用的範圍，cy 是圓心的高度
fn berth(area: Rect, right: bool, cy: f64, wide: bool) -> Rect {
    let edge = if right { area.x + area.w } else { area.x };
    let size = if wide { WIDE } else { IDLE };
    let x = match (wide, right) {
        (false, _) => edge - IDLE / 2.0,
        (true, true) => edge + 16.0 - WIDE,
        (true, false) => edge - 16.0,
    };
    let cy = cy.clamp(area.y + 40.0, (area.y + area.h - 40.0).max(area.y + 40.0));
    Rect { x, y: cy - size / 2.0, w: size, h: size }
}

/// 從小紙回到原本的大小
#[tauri::command(async)]
fn grow(window: WebviewWindow) -> tauri::Result<()> {
    match *WINDOW.lock().unwrap_or_else(|e| e.into_inner()) {
        Some((at, size)) => {
            window.set_size(size)?;
            window.set_position(at)
        }
        None => window.set_size(LogicalSize::new(1200.0, 800.0)),
    }
}

/// 收成一顆圓：另外開一個透明的小視窗靠在螢幕邊上，原本的藏起來
#[tauri::command(async)]
fn ball(app: AppHandle, on: bool, dock: Dock) -> tauri::Result<()> {
    let Some(main) = app.get_webview_window("main") else { return Ok(()) };
    if !on {
        return unball(&app);
    }
    if app.get_webview_window("ball").is_some() {
        return Ok(());
    }
    if main.is_fullscreen()? {
        // 離開全螢幕有動畫，結束前改大小不會生效
        main.set_fullscreen(false)?;
        std::thread::sleep(std::time::Duration::from_millis(900));
    }
    let (at, size) = (main.outer_position()?, main.inner_size()?);
    if size.to_logical::<f64>(main.scale_factor()?).width >= 640.0 {
        *WINDOW.lock().unwrap_or_else(|e| e.into_inner()) = Some((at, size));
    }
    let area = place::area(&main)?;
    let ball = WebviewWindowBuilder::new(&app, "ball", WebviewUrl::App("index.html".into()))
        .title("Daily")
        .inner_size(IDLE, IDLE)
        .visible(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .accept_first_mouse(true)
        .disable_drag_drop_handler()
        .build()?;
    place::put(&ball, berth(area, dock.right, area.y + dock.y.clamp(0.0, 1.0) * area.h, false))?;
    ball.show()?;
    main.hide()?;
    main.set_size(LogicalSize::new(PAPER.0, PAPER.1))
}

/// 在圓的旁邊打開小紙
fn unball(app: &AppHandle) -> tauri::Result<()> {
    let (Some(main), Some(ball)) = (app.get_webview_window("main"), app.get_webview_window("ball")) else { return Ok(()) };
    let (area, at) = (place::area(&ball)?, place::frame(&ball)?);
    let right = at.x + at.w / 2.0 > area.x + area.w / 2.0;
    let (w, h) = PAPER;
    let gap = RADIUS + 12.0;
    let x = if right { area.x + area.w - gap - w } else { area.x + gap };
    let y = (at.y + at.h / 2.0 - h / 2.0).min(area.y + area.h - h - 12.0).max(area.y + 12.0);
    place::put(&main, Rect { x, y, w, h })?;
    main.show()?;
    main.set_focus()?;
    ball.destroy()
}

#[tauri::command(async)]
fn ball_size(window: WebviewWindow, wide: bool, right: bool) -> tauri::Result<()> {
    let (area, at) = (place::area(&window)?, place::frame(&window)?);
    place::put(&window, berth(area, right, at.y + at.h / 2.0, wide))
}

/// 跟著滑鼠走，放開後滑到最近的一邊
#[tauri::command(async)]
fn ball_drag(window: WebviewWindow) -> tauri::Result<Dock> {
    place::follow(&window)?;
    let (area, from) = (place::area(&window)?, place::frame(&window)?);
    let right = from.x + from.w / 2.0 > area.x + area.w / 2.0;
    let to = berth(area, right, from.y + from.h / 2.0, true);
    const STEPS: i32 = 30;
    for i in 1..=STEPS {
        let t = 1.0 - (1.0 - f64::from(i) / f64::from(STEPS)).powi(3);
        place::put(&window, Rect { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, ..to })?;
        std::thread::sleep(std::time::Duration::from_millis(8));
    }
    Ok(Dock { right, y: ((to.y + to.h / 2.0 - area.y) / area.h).clamp(0.0, 1.0) })
}

/// 在任何地方按 ⌥D 打開的那張紙。先備好藏著，按下去才不用等
const NOTE: (f64, f64) = (420.0, 380.0);
/// 打開之前在用的程式，收起來時還給它
static BEFORE: Mutex<Option<i32>> = Mutex::new(None);

fn note(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    if let Some(w) = app.get_webview_window("note") {
        return Ok(w);
    }
    WebviewWindowBuilder::new(app, "note", WebviewUrl::App("index.html".into()))
        .title("Daily")
        .inner_size(NOTE.0, NOTE.1)
        .visible(false)
        .focused(false)
        .decorations(false)
        .transparent(true)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .disable_drag_drop_handler()
        .build()
}

/// 正在 CAN-INPUT 裡就打開旁邊那一欄；縮成圓時打開圓旁的小紙；其他時候打開這張紙
fn summon(app: &AppHandle) -> tauri::Result<()> {
    if app.get_webview_window("ball").is_some() {
        return unball(app);
    }
    if let Some(w) = app.get_webview_window("note").filter(|w| w.is_visible().unwrap_or(false)) {
        return put_away(&w, true);
    }
    if app.get_webview_window("main").is_some_and(|w| w.is_focused().unwrap_or(false)) {
        return app.emit_to("main", "daily-key", ());
    }
    let w = note(app)?;
    *BEFORE.lock().unwrap_or_else(|e| e.into_inner()) = place::front(&w)?;
    let area = place::here(&w)?;
    place::put(&w, Rect { x: area.x + (area.w - NOTE.0) / 2.0, y: area.y + (area.h - NOTE.1) * 0.3, w: NOTE.0, h: NOTE.1 })?;
    w.show()?;
    w.set_focus()
}

fn put_away(w: &WebviewWindow, back: bool) -> tauri::Result<()> {
    w.hide()?;
    match BEFORE.lock().unwrap_or_else(|e| e.into_inner()).take().filter(|_| back) {
        Some(pid) => place::give_back(w, pid),
        None => Ok(()),
    }
}

#[tauri::command(async)]
fn note_hide(window: WebviewWindow) -> tauri::Result<()> {
    put_away(&window, true)
}

/// 快捷鍵有沒有拿到；被別的程式先用掉時要說
#[tauri::command]
fn hotkey(app: AppHandle) -> bool {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    app.global_shortcut().is_registered(KEY)
}
const KEY: &str = "Alt+KeyD";

/// 浮在別的程式上面，換桌面也跟著
#[tauri::command(async)]
fn float(window: WebviewWindow, on: bool) -> tauri::Result<()> {
    place::bare(&window, on)?;
    window.set_always_on_top(on)?;
    window.set_visible_on_all_workspaces(on)
}

#[tauri::command(async)]
fn open_project(app: AppHandle, current: State<Current>, path: String) -> Result<Snapshot> {
    let project = Arc::new(Project::open(Path::new(&path))?);
    let snapshot = project.load()?;
    *current.lock() = Some((project.clone(), None));
    std::thread::spawn(move || after_open(&app, project));
    Ok(snapshot)
}

/// 內容已經交給畫面，其餘的事在背後做：啟動檔案監看就要二十多毫秒，寫入清單要等磁碟確實落盤
fn after_open(app: &AppHandle, project: Arc<Project>) {
    let root = project.root().to_path_buf();
    let (sender, name) = (app.clone(), root.to_string_lossy().into_owned());
    let emit = move |event| drop(sender.emit("external", Payload { root: name.clone(), event }));
    let started = watch(project.clone(), emit.clone());
    {
        let state = app.state::<Current>();
        let mut current = state.lock();
        // 這段時間裡已經換到別的文件，就不必看了
        let Some((_, slot)) = current.as_mut().filter(|(p, _)| Arc::ptr_eq(p, &project)) else { return };
        match started {
            Ok(w) => *slot = Some(w),
            Err(e) => emit(External::MainUnreadable { error: format!("無法監看檔案的變動：{e}") }),
        }
    }
    // 記不進清單不該妨礙開啟
    let _ = shelf_file(app).and_then(|f| shelf::remember(&f, &root));
    // 回首頁時就在這份文件所在的資料夾
    let _ = change_library(app, |l| {
        l.hidden.retain(|p| *p != root);
        if let (true, Some(parent)) = (l.owns(&root), root.parent()) {
            shelf::guide(parent);
            l.current = parent.into();
        }
    });
    // 監看啟動之前的改動也不漏掉
    std::thread::sleep(std::time::Duration::from_millis(200));
    [Doc::Main, Doc::Slides].into_iter().filter_map(|d| project.poll(d)).for_each(emit);
}

#[tauri::command(async)]
fn save(window: WebviewWindow, current: State<Current>, root: String, doc: Doc, text: String, base: Option<String>) -> Result<SaveResult> {
    let project = current.get()?;
    if project.root() != Path::new(&root) {
        return Err("專案已切換，未寫入".into());
    }
    let _one = writing();
    let done = project.save(doc, &text, base.as_deref())?;
    let daily = DAILY_AT.lock().unwrap_or_else(|e| e.into_inner()).as_deref() == Some(project.root());
    if let (true, Doc::Main, SaveResult::Saved { sha }) = (daily, doc, &done) {
        wrote(&window, &project, Content { text: Some(text), sha: Some(sha.clone()) });
    }
    Ok(done)
}

#[derive(Serialize)]
struct Analyzed {
    #[serde(flatten)]
    analysis: Analysis,
    links: Vec<Link>,
}

#[tauri::command(async)]
fn analyze(text: String, cards: Vec<Card>) -> Analyzed {
    let analysis = blocks::analyze(&text);
    let links = resolve(&analysis.blocks, &cards);
    Analyzed { analysis, links }
}

#[tauri::command(async)]
fn compare(left: String, right: String) -> Comparison {
    align(&left, &right)
}

#[tauri::command(async)]
fn import_file(current: State<Current>, path: String) -> Result<String> {
    let bytes = std::fs::read(&path).map_err(|e| format!("無法讀取圖片：{e}"))?;
    assets::import(current.get()?.root(), &bytes)
}

#[tauri::command(async)]
fn import_bytes(current: State<Current>, request: tauri::ipc::Request) -> Result<String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("圖片資料格式不符".into());
    };
    assets::import(current.get()?.root(), bytes)
}

/// 拖進視窗的檔案，介面只拿得到內容、拿不到路徑；先放在暫存資料夾，匯入結束就清掉
fn stash_dir() -> PathBuf {
    std::env::temp_dir().join(format!("can-input-{}", std::process::id()))
}

#[tauri::command(async)]
fn stash(request: tauri::ipc::Request) -> Result<String> {
    let header = |k: &str| {
        let v = request.headers().get(k).and_then(|v| v.to_str().ok()).ok_or("缺少檔名")?;
        Ok::<_, String>(percent_encoding::percent_decode_str(v).decode_utf8_lossy().into_owned())
    };
    let (name, slot) = (header("name")?, header("slot")?);
    let name = Path::new(&name).file_name().ok_or("檔名不正確")?.to_owned();
    let slot: u32 = slot.parse().map_err(|_| "檔名不正確")?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("檔案資料格式不符".into());
    };
    // 不同資料夾可能有同名檔案，各放一格
    let dir = stash_dir().join(slot.to_string());
    std::fs::create_dir_all(&dir).map_err(|e| format!("無法暫存檔案：{e}"))?;
    let path = dir.join(name);
    std::fs::write(&path, bytes).map_err(|e| format!("無法暫存檔案：{e}"))?;
    Ok(path.to_string_lossy().into())
}

/// 唯一的外部連結出口，只放行三種協議。
#[tauri::command(async)]
fn open_link(app: AppHandle, url: String) -> Result<()> {
    let lower = url.to_ascii_lowercase();
    if !["http://", "https://", "mailto:"].iter().any(|p| lower.starts_with(p)) {
        return Err("只能開啟 http、https 與 mailto 連結".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn snapshot(current: State<Current>, label: String) -> Result<bool> {
    current.get()?.snapshot(label.trim(), "manual")
}

#[tauri::command(async)]
fn rename_version(current: State<Current>, id: String, label: String) -> Result<()> {
    current.get()?.rename_version(&id, label.trim())
}

#[tauri::command(async)]
fn keep(current: State<Current>, root: String, main: Option<String>, slides: Option<String>, label: String) -> Result<String> {
    let project = current.get()?;
    if project.root() != Path::new(&root) {
        return Err("專案已切換，未寫入".into());
    }
    project.keep(main, slides, &label)
}

#[tauri::command(async)]
fn history(current: State<Current>) -> Result<Vec<HistoryItem>> {
    current.get()?.history()
}

#[tauri::command(async)]
fn history_compare(current: State<Current>, id: String) -> Result<VersionCompare> {
    current.get()?.history_compare(&id)
}

#[tauri::command(async)]
fn rollback(current: State<Current>, id: String, main_only: bool) -> Result<Snapshot> {
    let project = current.get()?;
    project.rollback(&id, main_only)?;
    project.load()
}

/// 解析結果留在這裡，直到用戶確認或關閉匯入視窗
#[derive(Default)]
struct Importing(Mutex<Option<Draft>>);

#[tauri::command(async)]
fn import_scan(current: State<Current>) -> Result<Vec<PathBuf>> {
    merge::scan(current.get()?.root())
}

/// 只供 PDF 解析使用；PDF.js 在介面端執行，需要原始位元組
#[tauri::command(async)]
fn read_pdf(path: PathBuf) -> Result<tauri::ipc::Response> {
    if merge::kind_of(&path) != Some("pdf") {
        return Err("不是 PDF 檔案".into());
    }
    std::fs::read(&path).map(tauri::ipc::Response::new).map_err(|e| format!("無法讀取：{e}"))
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum PdfPart {
    Heading { level: usize, text: String },
    Paragraph { text: String },
    Item { text: String },
    Image { base64: String },
}

#[derive(Deserialize)]
struct Incoming {
    path: PathBuf,
    #[serde(default)]
    items: Vec<PdfPart>,
    #[serde(default)]
    warnings: Vec<String>,
    error: Option<String>,
}

#[derive(Serialize)]
struct Parsed {
    name: String,
    kind: &'static str,
    slides: usize,
    /// 併入正文時的內容
    text: String,
    warnings: Vec<String>,
    error: Option<String>,
    noise: Noise,
}

fn draft_of(root: &Path, files: Vec<Incoming>) -> (Draft, Vec<&'static str>) {
    let mut draft = Draft::new(root);
    let kinds: Vec<_> = files.iter().map(|f| merge::kind_of(&f.path).unwrap_or("")).collect();
    for (f, kind) in files.into_iter().zip(&kinds) {
        if *kind != "pdf" {
            draft.office(&f.path);
            continue;
        }
        let items = f.items.into_iter().filter_map(|i| {
            Some(match i {
                PdfPart::Heading { level, text } => PdfItem::Heading { level, text },
                PdfPart::Paragraph { text } => PdfItem::Paragraph { text },
                PdfPart::Item { text } => PdfItem::Item { text },
                PdfPart::Image { base64 } => {
                    PdfItem::Image { bytes: base64::engine::general_purpose::STANDARD.decode(base64).ok()? }
                }
            })
        });
        draft.pdf(&f.path, items.collect(), f.warnings, f.error);
    }
    (draft, kinds)
}

#[tauri::command(async)]
fn import_parse(current: State<Current>, importing: State<Importing>, files: Vec<Incoming>) -> Result<Vec<Parsed>> {
    let (draft, kinds) = draft_of(current.get()?.root(), files);
    let out = draft
        .sources
        .iter()
        .zip(kinds)
        .map(|(s, kind)| Parsed {
            name: s.name.clone(),
            kind,
            slides: s.slides.len(),
            text: s.text(),
            warnings: s.warnings.clone(),
            error: s.error.clone(),
            noise: s.noise.clone(),
        })
        .collect();
    *importing.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(draft);
    Ok(out)
}

/// 尚未寫入 _assets 的圖片，供對照時預覽
#[tauri::command(async)]
fn import_image(importing: State<Importing>, path: String) -> Result<tauri::ipc::Response> {
    let guard = importing.0.lock().unwrap_or_else(|e| e.into_inner());
    let bytes = guard.as_ref().and_then(|d| d.media.files.get(&path)).ok_or("找不到圖片")?;
    Ok(tauri::ipc::Response::new(bytes.clone()))
}

#[tauri::command(async)]
fn import_plan(current: State<Current>, importing: State<Importing>, targets: Vec<Target>, main: String) -> Result<Plan> {
    let guard = importing.0.lock().unwrap_or_else(|e| e.into_inner());
    current.get()?.plan_import(guard.as_ref().ok_or("請重新選擇檔案")?, &targets, &main)
}

#[tauri::command(async)]
fn import_apply(
    current: State<Current>,
    importing: State<Importing>,
    targets: Vec<Target>,
    base: String,
    main: String,
) -> Result<Snapshot> {
    let project = current.get()?;
    let mut guard = importing.0.lock().unwrap_or_else(|e| e.into_inner());
    project.apply_import(guard.as_ref().ok_or("請重新選擇檔案")?, &targets, &base, &main)?;
    *guard = None;
    project.load()
}

#[tauri::command(async)]
fn import_cancel(importing: State<Importing>) {
    let _ = std::fs::remove_dir_all(stash_dir());
    *importing.0.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

#[tauri::command(async)]
fn audit_assets(current: State<Current>) -> Result<Vec<Asset>> {
    audit::audit(current.get()?.root())
}

/// 移到系統垃圾桶而不是直接刪除，誤刪仍可救回
fn trash(path: &Path) -> Result<()> {
    #[cfg(target_os = "macos")]
    {
        use objc2_foundation::{NSFileManager, NSString, NSURL};
        let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
        NSFileManager::defaultManager()
            .trashItemAtURL_resultingItemURL_error(&url, None)
            .map_err(|e| format!("無法移到垃圾桶：{}", e.localizedDescription()))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
        Err("目前只有 macOS 支援移到垃圾桶，請在檔案管理員中手動刪除".into())
    }
}

#[tauri::command(async)]
fn discard_assets(current: State<Current>, paths: Vec<String>) -> Result<usize> {
    audit::discard(current.get()?.root(), &paths, trash)
}

#[tauri::command(async)]
fn compact_history(current: State<Current>, keep: usize) -> Result<usize> {
    current.get()?.compact_history(keep)
}

#[tauri::command(async)]
fn export_text(current: State<Current>, dest: String, text: String) -> Result<()> {
    write_outside(current.get()?.root(), Path::new(&dest), text.as_bytes())
}

/// 二進位內容走原始通道；目標路徑經百分號編碼放在標頭
#[tauri::command(async)]
fn export_bytes(current: State<Current>, request: tauri::ipc::Request) -> Result<()> {
    let dest = request.headers().get("dest").and_then(|v| v.to_str().ok()).ok_or("缺少目標路徑")?;
    let dest = percent_encoding::percent_decode_str(dest).decode_utf8_lossy();
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("匯出資料格式不符".into());
    };
    write_outside(current.get()?.root(), Path::new(dest.as_ref()), bytes)
}

#[tauri::command(async)]
fn export_pdf(app: AppHandle, current: State<Current>, dest: String, html: String, slides: bool) -> Result<()> {
    let page = if slides {
        print::Page { width: 960.0, height: 540.0, margin: 0.0 }
    } else {
        print::Page { width: 595.0, height: 842.0, margin: 64.0 }
    };
    let project = current.get()?;
    write_outside(project.root(), Path::new(&dest), &print::to_pdf(&app, html, page)?)
}

#[derive(Deserialize)]
struct Png {
    base64: String,
    width: u32,
    height: u32,
}

#[tauri::command(async)]
fn export_docx(current: State<Current>, dest: String, text: String, images: HashMap<String, Png>, looks: docx::Looks) -> Result<()> {
    let images = images
        .into_iter()
        .map(|(k, i)| {
            let png = base64::engine::general_purpose::STANDARD.decode(i.base64).map_err(|e| e.to_string())?;
            Ok((k, docx::Image { png, width: i.width, height: i.height }))
        })
        .collect::<Result<_>>()?;
    write_outside(current.get()?.root(), Path::new(&dest), &docx::build(&text, &images, &looks)?)
}

#[tauri::command(async)]
fn reveal(app: AppHandle, path: String) -> Result<()> {
    app.opener().reveal_item_in_dir(path).map_err(|e| e.to_string())
}

/// canasset://localhost/<相對路徑>：只供應目前專案資料夾內的圖片
fn serve_asset(app: &AppHandle, uri_path: &str) -> Response<Vec<u8>> {
    let relative = percent_encoding::percent_decode_str(uri_path.trim_start_matches('/')).decode_utf8_lossy();
    // 小紙顯示的是 Daily，不一定是開著的文件
    let root = match relative.strip_prefix("~daily/") {
        Some(_) => daily_dir(app).ok(),
        None => app.state::<Current>().get().ok().map(|p| p.root().to_path_buf()),
    };
    let found = root.and_then(|root| {
        let path = assets::locate(&root, relative.strip_prefix("~daily/").unwrap_or(&relative))?;
        Some((assets::mime(&path)?, std::fs::read(&path).ok()?))
    });
    let response = Response::builder().header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        // 網址帶有版本，內容改變時網址也會變
        .header(header::CACHE_CONTROL, "max-age=31536000, immutable");
    match found {
        Some((mime, bytes)) => response.header(header::CONTENT_TYPE, mime).body(bytes),
        None => response.status(StatusCode::NOT_FOUND).header(header::CACHE_CONTROL, "no-store").body(vec![]),
    }
    .unwrap()
}

/// 系統預設的「結束」會直接終止程序，跳過存檔；改為走視窗關閉流程，先存好再離開。
#[cfg(target_os = "macos")]
fn install_menu(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
    let quit = MenuItemBuilder::with_id("quit", "結束 CAN-INPUT").accelerator("Cmd+Q").build(app)?;
    let main = SubmenuBuilder::new(app, "CAN-INPUT")
        .about(None)
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .item(&quit)
        .build()?;
    let edit =
        SubmenuBuilder::new(app, "編輯").undo().redo().separator().cut().copy().paste().select_all().build()?;
    let window = SubmenuBuilder::new(app, "視窗").minimize().fullscreen().close_window().build()?;
    app.set_menu(MenuBuilder::new(app).items(&[&main, &edit, &window]).build()?)?;
    app.on_menu_event(|app, event| {
        if event.id() == "quit" {
            match app.get_webview_window("main") {
                Some(w) => drop(w.close()),
                None => app.exit(0),
            }
        }
    });
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(Current::default())
        .manage(Importing::default())
        .register_asynchronous_uri_scheme_protocol("canasset", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || responder.respond(serve_asset(&app, request.uri().path())));
        })
        .manage(print::Pending::default())
        .register_uri_scheme_protocol("canprint", |ctx, _| {
            let html = ctx.app_handle().state::<print::Pending>().html.lock().unwrap().clone();
            Response::builder().header(header::CONTENT_TYPE, "text/html; charset=utf-8").body(html).unwrap()
        })
        .setup(|_app| {
            #[cfg(target_os = "macos")]
            install_menu(_app)?;
            // 併不了就先照舊，用到 Daily 時會說明原因
            let _ = daily_dir(_app.handle());
            {
                use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
                // 拿不到時由介面說明
                let _ = _app.global_shortcut().on_shortcut(KEY, |app, _, e| {
                    if e.state == ShortcutState::Pressed {
                        let app = app.clone();
                        std::thread::spawn(move || summon(&app));
                    }
                });
                let app = _app.handle().clone();
                std::thread::spawn(move || {
                    // 等主視窗先畫好
                    std::thread::sleep(std::time::Duration::from_millis(1500));
                    let _ = note(&app);
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            initial_path, libraries, daily, daily_clear, daily_save, daily_use, daily_open, daily_add, note_hide, hotkey, daily_image, daily_fetch, daily_board, daily_source, daily_file, grow, ball, ball_size, ball_drag, float,
            is_library, browse, places, new_library, enter_library, leave_library, papers, remember, forget, create_project, drop_empty, open_project, save, analyze, compare, import_file, import_bytes, stash, open_link, snapshot, rename_version, keep,
            history, history_compare, rollback, import_scan, read_pdf, import_parse, import_image, import_plan, import_apply,
            import_cancel, audit_assets, discard_assets, compact_history, export_text, export_bytes, export_pdf, export_docx, reveal
        ])
        .on_window_event(|w, e| match (w.label(), e) {
            // 關掉圓就是把它打開，不會留下一個看不見的程式
            ("ball", WindowEvent::CloseRequested { api, .. }) => {
                api.prevent_close();
                let _ = unball(w.app_handle());
            }
            // 點到別處就收起來
            ("note", WindowEvent::Focused(false)) => {
                let _ = w.hide();
            }
            ("note", WindowEvent::CloseRequested { api, .. }) => {
                api.prevent_close();
                let _ = w.hide();
            }
            ("main", WindowEvent::Destroyed) => w.app_handle().exit(0),
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("CAN-INPUT 啟動失敗")
        .run(|_app, _event| {
            // 點 Dock 圖示
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                let _ = unball(_app);
            }
        });
}
