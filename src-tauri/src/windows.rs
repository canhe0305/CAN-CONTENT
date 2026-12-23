//! 視窗：螢幕邊的圓、旁邊的小紙、⌥D 的那張紙。擺放位置的系統呼叫在 `place.rs`。

use crate::place::{self, Rect};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// 收起來之前的位置與大小
pub static WINDOW: Mutex<Option<(PhysicalPosition<i32>, PhysicalSize<u32>)>> = Mutex::new(None);
pub const PAPER: (f64, f64) = (300.0, 340.0);
/// 圓平時的視窗：圓心就在螢幕的邊上
pub const IDLE: f64 = 64.0;
/// 動起來時的視窗；螢幕的邊離它的外緣 16
pub const WIDE: f64 = 160.0;
pub const RADIUS: f64 = 24.0;

/// 靠在哪一邊、多高（0 是最上面）
#[derive(Clone, Copy, Serialize, Deserialize)]
pub struct Dock {
    right: bool,
    y: f64,
}

/// 圓的視窗該在哪裡；area 是螢幕可用的範圍，cy 是圓心的高度
pub fn berth(area: Rect, right: bool, cy: f64, wide: bool) -> Rect {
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
pub fn grow(window: WebviewWindow) -> tauri::Result<()> {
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
pub fn ball(app: AppHandle, on: bool, dock: Dock) -> tauri::Result<()> {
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

/// 回到完整的視窗，和收起來之前一樣大、在同一個地方
pub fn whole(app: &AppHandle) -> tauri::Result<()> {
    let Some(main) = app.get_webview_window("main") else { return Ok(()) };
    let ball = app.get_webview_window("ball");
    if ball.is_some() || main.inner_size()?.to_logical::<f64>(main.scale_factor()?).width < 640.0 {
        grow(main.clone())?;
    }
    main.unminimize()?;
    main.show()?;
    main.set_focus()?;
    ball.map_or(Ok(()), |b| b.destroy())
}

#[tauri::command(async)]
pub fn open_whole(app: AppHandle) -> tauri::Result<()> {
    whole(&app)
}

/// 存好之後才由介面呼叫；關掉視窗不會走到這裡
#[tauri::command(async)]
pub fn quit(app: AppHandle) {
    app.exit(0);
}

/// 圓上按右鍵
#[tauri::command(async)]
pub fn ball_menu(app: AppHandle, window: WebviewWindow) -> tauri::Result<()> {
    use tauri::menu::MenuBuilder;
    let menu = MenuBuilder::new(&app).text("whole", "打開 CAN-INPUT").separator().text("quit", "完全結束").build()?;
    window.popup_menu(&menu)
}

/// 在圓的旁邊打開小紙
pub fn unball(app: &AppHandle) -> tauri::Result<()> {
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
pub fn ball_size(window: WebviewWindow, wide: bool, right: bool) -> tauri::Result<()> {
    let (area, at) = (place::area(&window)?, place::frame(&window)?);
    place::put(&window, berth(area, right, at.y + at.h / 2.0, wide))
}

/// 跟著滑鼠走，放開後滑到最近的一邊
#[tauri::command(async)]
pub fn ball_drag(window: WebviewWindow) -> tauri::Result<Dock> {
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
pub const NOTE: (f64, f64) = (420.0, 380.0);
/// 打開之前在用的程式，收起來時還給它
pub static BEFORE: Mutex<Option<i32>> = Mutex::new(None);

pub fn note(app: &AppHandle) -> tauri::Result<WebviewWindow> {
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
pub fn summon(app: &AppHandle) -> tauri::Result<()> {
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

pub fn put_away(w: &WebviewWindow, back: bool) -> tauri::Result<()> {
    w.hide()?;
    match BEFORE.lock().unwrap_or_else(|e| e.into_inner()).take().filter(|_| back) {
        Some(pid) => place::give_back(w, pid),
        None => Ok(()),
    }
}

#[tauri::command(async)]
pub fn note_hide(window: WebviewWindow) -> tauri::Result<()> {
    put_away(&window, true)
}

/// 快捷鍵有沒有拿到；被別的程式先用掉時要說
#[tauri::command]
pub fn hotkey(app: AppHandle) -> bool {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    app.global_shortcut().is_registered(KEY)
}
pub const KEY: &str = "Alt+KeyD";

/// 浮在別的程式上面，換桌面也跟著
#[tauri::command(async)]
pub fn float(window: WebviewWindow, on: bool) -> tauri::Result<()> {
    place::bare(&window, on)?;
    window.set_always_on_top(on)?;
    window.set_visible_on_all_workspaces(on)
}
