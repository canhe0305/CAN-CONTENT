#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod board;
mod browser;
mod bytes;
mod daily;
mod document;
#[cfg(target_os = "macos")]
mod flow;
mod home;
mod agent;
mod language;
mod original;
mod place;
#[cfg(target_os = "macos")]
mod pour;
mod print;
mod transfer;
mod windows;

use can_content_core::{assets, merge};
use daily::daily_dir;
use document::Current;
use std::path::Path;
use tauri::http::{header, Response, StatusCode};
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use transfer::Importing;
use windows::{note, summon, whole, KEY};

// 命令全部標為 async：磁碟工作不佔用介面主執行緒。新命令寫在對應的檔案，再登記到下面的 generate_handler

#[tauri::command(async)]
fn initial_path() -> Option<String> {
    std::env::args().nth(1).filter(|p| {
        let path = Path::new(p);
        path.is_dir()
            || path.extension().is_some_and(|e| e.eq_ignore_ascii_case("md"))
            || merge::kind_of(path).is_some()
    })
}

/// canasset://localhost/<相對路徑>：只供應目前專案資料夾（或單檔所在庫）內的圖片
fn serve_asset(app: &AppHandle, uri_path: &str) -> Response<Vec<u8>> {
    let relative = percent_encoding::percent_decode_str(uri_path.trim_start_matches('/')).decode_utf8_lossy();
    // 小紙顯示的是 Daily，不一定是開著的文件
    let loc = match relative.strip_prefix("~daily/") {
        Some(rel) => daily_dir(app).ok().map(|root| (root.clone(), root, rel.to_string())),
        None => app.state::<Current>().get().ok().map(|p| (p.assets_dir().to_path_buf(), p.assets_base().to_path_buf(), relative.into_owned())),
    };
    let found = loc.and_then(|(dir, base, rel)| {
        let path = assets::locate_in(&dir, &base, &rel)?;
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

/// 打開視窗要等它拍下自己，不能在主執行緒上等
pub(crate) fn open(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || whole(&app));
}

pub(crate) fn chosen(app: &AppHandle, id: &str) {
    let Some(main) = app.get_webview_window("main") else { return app.exit(0) };
    let _ = match id {
        "rest" | "minimize" => main.close(),
        "quit" => app.emit_to("main", "quit", ()),
        "whole" => Ok(open(app)),
        "daily" => app.emit_to("main", "open-daily", ()).map(|()| open(app)),
        // 先打開設置，視窗流出來時就已經有它
        "before" => app.emit_to("main", "go-back", ()).map(|()| open(app)),
        "settings" => app.emit_to("main", "settings", ()).map(|()| open(app)),
        _ => Ok(()),
    };
}

fn main() {
    tauri::Builder::default()
        .plugin(language::hint())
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
            language::start(_app.handle())?;
            #[cfg(target_os = "macos")]
            if let Some(main) = _app.get_webview_window("main") {
                pour::catch_minimize(&main)?;
            }
            // 併不了就先照舊，用到 Daily 時會說明原因。
            // 系統可能先問能不能取用「文件」，回答之前會一直等，所以不能擋住視窗
            let app = _app.handle().clone();
            std::thread::spawn(move || daily_dir(&app));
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
            initial_path,
            home::libraries, home::is_library, home::browse, home::places, home::new_library, home::enter_library,
            home::leave_library, home::papers, home::tree, home::list_dir, home::read_note, home::create_note, home::create_folder, home::rename_entry,
            home::trash_entry, home::duplicate, home::remember, home::forget, home::create_project, home::drop_empty,
            daily::daily, daily::daily_places, daily::daily_move, daily::daily_use, daily::daily_open, daily::daily_add, daily::daily_clear,
            daily::daily_save, daily::daily_image, daily::daily_fetch, daily::daily_board, daily::daily_source,
            daily::daily_file,
            windows::grow, windows::ball, windows::ball_size, windows::ball_drag, windows::note_hide,
            windows::open_whole, windows::quit, windows::ball_menu, windows::ball_gone, windows::ball_back,
            windows::ball_here,
            language::language,
            windows::appearance, windows::hotkey, windows::float,
            document::open_project, document::save, document::analyze, document::compare, document::import_file,
            document::import_bytes, document::open_link, document::snapshot, document::keep_version,
            document::version_at, document::open_original,
            document::keep, document::history, document::history_compare, document::rollback,
            document::audit_assets, document::discard_assets,
            transfer::stash, transfer::import_scan, transfer::read_pdf, transfer::import_parse,
            transfer::import_image, transfer::import_plan, transfer::import_apply, transfer::import_cancel,
            transfer::export_text, transfer::export_bytes, transfer::export_pdf, transfer::export_docx,
            transfer::reveal,
            agent::agent_ready, agent::agent_key, agent::agent_models, agent::agent_test, agent::agent_tidy, agent::agent_write, agent::agent_stop,
            browser::web_open, browser::web_now, browser::web_place, browser::web_go, browser::web_warm, browser::web_close, browser::web_leave, browser::web_forget,
            original::original_keep, original::originals, original::original_check, original::original_save,
        ])
        .on_menu_event(|app, e| chosen(app, e.id().as_ref()))
        .on_window_event(|w, e| match (w.label(), e) {
            // ⌘W 只把紙收回圓裡，圓一直都在
            ("ball", WindowEvent::CloseRequested { api, .. }) => {
                api.prevent_close();
                let _ = w.app_handle().emit_to("ball", "shut", ());
            }
            // 點到別處就收起來
            ("note", WindowEvent::Focused(false)) => {
                let _ = w.hide();
            }
            ("note", WindowEvent::CloseRequested { api, .. }) => {
                api.prevent_close();
                let _ = w.hide();
            }
            // 收成圓由介面做。介面還沒載入或出了錯時沒有人接，系統會直接關掉視窗、整個 App 跟著結束
            ("main", WindowEvent::CloseRequested { api, .. }) => api.prevent_close(),
            ("main", WindowEvent::Destroyed) => w.app_handle().exit(0),
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("CAN CONTENT 啟動失敗")
        .run(|_app, _event| {
            // 點 Dock 圖示
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                open(_app);
            }
        });
}
