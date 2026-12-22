#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use can_input_core::assets;
use can_input_core::blocks::{self, Analysis};
use can_input_core::drift::{resolve, Card, Link};
use can_input_core::history::{diff_lines, DiffLine};
use can_input_core::project::{Doc, External, HistoryDiff, HistoryItem, Project, SaveResult, Snapshot};
use can_input_core::watch::{watch, Watch};
use can_input_core::Result;
use serde::Serialize;
use std::path::Path;
use std::sync::{Arc, Mutex};
use tauri::http::{header, Response, StatusCode};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

#[derive(Default)]
struct Current(Mutex<Option<(Arc<Project>, Watch)>>);

impl Current {
    fn get(&self) -> Result<Arc<Project>> {
        let guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.as_ref().map(|(p, _)| p.clone()).ok_or_else(|| "尚未開啟專案".into())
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
    std::env::args().nth(1).filter(|p| Path::new(p).is_dir())
}

#[tauri::command(async)]
fn open_project(app: AppHandle, current: State<Current>, path: String) -> Result<Snapshot> {
    let project = Arc::new(Project::open(Path::new(&path))?);
    let root = project.root().to_string_lossy().into_owned();
    let watcher = watch(project.clone(), move |event| {
        let _ = app.emit("external", Payload { root: root.clone(), event });
    })?;
    let snapshot = project.load()?;
    *current.0.lock().unwrap_or_else(|e| e.into_inner()) = Some((project, watcher));
    Ok(snapshot)
}

#[tauri::command(async)]
fn save(current: State<Current>, root: String, doc: Doc, text: String, base: Option<String>) -> Result<SaveResult> {
    let project = current.get()?;
    if project.root() != Path::new(&root) {
        return Err("專案已切換，未寫入".into());
    }
    project.save(doc, &text, base.as_deref())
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
fn diff(old: String, new: String) -> Vec<DiffLine> {
    diff_lines(&old, &new)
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
fn history(current: State<Current>) -> Result<Vec<HistoryItem>> {
    current.get()?.history()
}

#[tauri::command(async)]
fn history_diff(current: State<Current>, id: String) -> Result<HistoryDiff> {
    current.get()?.history_diff(&id)
}

#[tauri::command(async)]
fn rollback(current: State<Current>, id: String, main_only: bool) -> Result<Snapshot> {
    let project = current.get()?;
    project.rollback(&id, main_only)?;
    project.load()
}

/// canasset://localhost/<相對路徑>：只供應目前專案資料夾內的圖片
fn serve_asset(app: &AppHandle, uri_path: &str) -> Response<Vec<u8>> {
    let relative = percent_encoding::percent_decode_str(uri_path.trim_start_matches('/')).decode_utf8_lossy();
    let found = app.state::<Current>().get().ok().and_then(|p| {
        let path = assets::locate(p.root(), &relative)?;
        Some((assets::mime(&path)?, std::fs::read(&path).ok()?))
    });
    let response = Response::builder().header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");
    match found {
        Some((mime, bytes)) => response.header(header::CONTENT_TYPE, mime).body(bytes),
        None => response.status(StatusCode::NOT_FOUND).body(vec![]),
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
        .manage(Current::default())
        .register_asynchronous_uri_scheme_protocol("canasset", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || responder.respond(serve_asset(&app, request.uri().path())));
        })
        .setup(|_app| {
            #[cfg(target_os = "macos")]
            install_menu(_app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            initial_path, open_project, save, analyze, diff, import_file, import_bytes, open_link, snapshot,
            history, history_diff, rollback
        ])
        .run(tauri::generate_context!())
        .expect("CAN-INPUT 啟動失敗");
}
