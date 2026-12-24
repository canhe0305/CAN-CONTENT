//! 視窗：螢幕邊的圓、旁邊的小紙、⌥D 的那張紙。擺放位置的系統呼叫在 `place.rs`。

use crate::place::{self, Rect};
#[cfg(target_os = "macos")]
use crate::pour;
use can_content_core::language::say;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::SeqCst};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// 標題列、選單和每一個視窗一起換成淺色或深色；別的字就是跟著系統
#[tauri::command]
pub fn appearance(app: AppHandle, to: String) -> tauri::Result<()> {
    app.set_theme(match to.as_str() {
        "light" => Some(tauri::Theme::Light),
        "dark" => Some(tauri::Theme::Dark),
        _ => None,
    });
    app.emit("appearance", to)
}

/// 收起來之前的位置與大小
static WINDOW: Mutex<Option<(PhysicalPosition<i32>, PhysicalSize<u32>)>> = Mutex::new(None);
/// 圓心在螢幕上的高度；視窗的大小一直在變，不能從視窗算
static CENTER: Mutex<f64> = Mutex::new(0.0);
/// 圓裡的那張紙。這幾個數字和 `daily.css` 的 `.ball` 必須一致
const PAPER: (f64, f64) = (300.0, 340.0);
/// 圓平時的視窗：圓心就在螢幕的邊上
const IDLE: f64 = 64.0;
/// 動起來時的視窗；螢幕的邊離它的外緣 16
const WIDE: f64 = 160.0;

/// 收起來與打開一次只做一件；動畫自己播，不佔著它
static TURN: Mutex<()> = Mutex::new(());
/// 第幾次。動畫還沒播完就反悔時，舊的那次不再收尾
static TRIP: AtomicU64 = AtomicU64::new(0);
/// 現在該是圓
static ROUND: AtomicBool = AtomicBool::new(false);
/// 圓的視窗畫好了；正在關掉
static HERE: AtomicBool = AtomicBool::new(false);
static LEAVING: AtomicBool = AtomicBool::new(false);
/// 打開時圓要留到視窗整個流出來（毫秒）；多的是拍下視窗的時間
const STAY: u64 = 440;

fn turn() -> MutexGuard<'static, ()> {
    TURN.lock().unwrap_or_else(|e| e.into_inner())
}

/// 沒有動畫的平台：直接藏、直接開
#[cfg(not(target_os = "macos"))]
mod pour {
    use std::time::Instant;
    use tauri::WebviewWindow;
    pub fn able(_: &WebviewWindow) -> bool {
        false
    }
    pub fn flowing(_: &WebviewWindow) -> bool {
        false
    }
    pub fn sink(_: &WebviewWindow, _: (f64, f64), _: f64, _: bool) -> Option<Instant> {
        None
    }
    pub fn rise(_: &WebviewWindow, _: (f64, f64), _: f64) -> Option<Instant> {
        None
    }
    pub fn veil(_: &WebviewWindow) -> tauri::Result<()> {
        Ok(())
    }
    pub fn reveal(_: &WebviewWindow) {}
    pub fn relieve(_: &WebviewWindow) {}
    pub fn clear(_: &WebviewWindow) {}
}

/// 靠在哪一邊、多高（0 是最上面）
#[derive(Clone, Copy, Serialize, Deserialize)]
pub struct Dock {
    right: bool,
    y: f64,
}

/// 圓的視窗現在要裝下什麼
#[derive(Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Shape {
    Idle,
    Wide,
    /// 紙往下打開
    Down,
    /// 靠近螢幕底部時往上打開
    Up,
}

/// 圓的視窗該在哪裡；area 是螢幕可用的範圍，cy 是圓心的高度。靠螢幕邊的那一側始終不動，圓才不會跳
pub fn berth(area: Rect, right: bool, cy: f64, shape: Shape) -> Rect {
    let edge = if right { area.x + area.w } else { area.x };
    let cy = cy.clamp(area.y + 40.0, (area.y + area.h - 40.0).max(area.y + 40.0));
    if shape == Shape::Idle {
        return Rect { x: edge - IDLE / 2.0, y: cy - IDLE / 2.0, w: IDLE, h: IDLE };
    }
    let (w, h) = if shape == Shape::Wide { (WIDE, WIDE) } else { (PAPER.0 + 54.0, WIDE / 2.0 + PAPER.1 + 18.0) };
    Rect {
        x: if right { edge + 16.0 - w } else { edge - 16.0 },
        y: if shape == Shape::Up { cy + WIDE / 2.0 - h } else { cy - WIDE / 2.0 },
        w,
        h,
    }
}

/// 圓後面的網頁，永遠一樣大，圓的畫布在正中：紙往上下左右哪邊開都裝得下
fn sheet(area: Rect, right: bool, cy: f64) -> Rect {
    let wide = berth(area, right, cy, Shape::Wide);
    let (w, h) = (2.0 * (PAPER.0 + 54.0) - WIDE, 2.0 * (PAPER.1 + 18.0));
    Rect { x: wide.x + (WIDE - w) / 2.0, y: wide.y + (WIDE - h) / 2.0, w, h }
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

/// 圓整顆出來時的圓心離螢幕邊多遠，和 `orb.ts` 的 home 一致
const HOME: f64 = 30.0;
/// 已經在螢幕上的圓：圓心與半徑。停在邊上的只露出一半
fn spot(ball: &WebviewWindow) -> tauri::Result<((f64, f64), f64)> {
    let (area, at) = (place::area(ball)?, place::frame(ball)?);
    let right = at.x + at.w / 2.0 > area.x + area.w / 2.0;
    let edge = if right { area.x + area.w } else { area.x };
    let y = berth(area, right, *CENTER.lock().unwrap_or_else(|e| e.into_inner()), Shape::Idle).y + IDLE / 2.0;
    let x = if at.w <= IDLE { edge } else if right { edge - HOME } else { edge + HOME };
    Ok(((x, y), 24.0))
}

/// 收成一顆圓：另外開一個透明的小視窗靠在螢幕邊上，原本的流進去。已經有了就流進原來那顆
#[tauri::command(async)]
pub fn ball(app: AppHandle, dock: Dock) -> tauri::Result<()> {
    let Some(main) = app.get_webview_window("main") else { return Ok(()) };
    let _turn = turn();
    if main.is_fullscreen()? {
        // 離開全螢幕有動畫，結束前改大小不會生效
        main.set_fullscreen(false)?;
        std::thread::sleep(Duration::from_millis(900));
    }
    let (at, size) = (main.outer_position()?, main.inner_size()?);
    if size.to_logical::<f64>(main.scale_factor()?).width >= 640.0 {
        *WINDOW.lock().unwrap_or_else(|e| e.into_inner()) = Some((at, size));
    }
    // 上一顆還在關：等它真的不見，才不會以為它還在
    for _ in 0..200 {
        if !LEAVING.load(SeqCst) || app.get_webview_window("ball").is_none() {
            break;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    LEAVING.store(false, SeqCst);
    let trip = TRIP.fetch_add(1, SeqCst) + 1;
    ROUND.store(true, SeqCst);
    let old = app.get_webview_window("ball");
    let area = place::area(&main)?;
    let (to, r) = match &old {
        Some(ball) => spot(ball)?,
        None => {
            let berth = berth(area, dock.right, area.y + dock.y.clamp(0.0, 1.0) * area.h, Shape::Idle);
            let cy = berth.y + IDLE / 2.0;
            *CENTER.lock().unwrap_or_else(|e| e.into_inner()) = cy;
            ((if dock.right { area.x + area.w - HOME } else { area.x + HOME }, cy), 24.0)
        }
    };
    let end = if main.is_visible()? && pour::able(&main) { pour::sink(&main, to, r, old.is_none()) } else { None };
    if old.is_some() {
        app.emit_to("ball", "stay", ())?;
    } else {
        HERE.store(false, SeqCst);
        if let Err(e) = hatch(&app, berth(area, dock.right, to.1, Shape::Idle), sheet(area, dock.right, to.1), end.is_some()) {
            // 圓開不起來：視窗一定要回來
            ROUND.store(false, SeqCst);
            pour::reveal(&main);
            main.show()?;
            return Err(e);
        }
    }
    let Some(end) = end else {
        pour::clear(&main);
        return main.hide();
    };
    std::thread::spawn(move || {
        std::thread::sleep(end.saturating_duration_since(Instant::now()));
        if TRIP.load(SeqCst) != trip {
            return;
        }
        if let Some(ball) = app.get_webview_window("ball").filter(|b| !b.is_visible().unwrap_or(true)) {
            let _ = ball.show();
        }
        let _ = app.emit_to("ball", "gulp", ());
        // 替身站到圓自己畫好為止
        for _ in 0..300 {
            if HERE.load(SeqCst) || TRIP.load(SeqCst) != trip {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        let _turn = turn();
        if TRIP.load(SeqCst) == trip {
            pour::clear(&main);
        }
    });
    Ok(())
}

/// 開圓的視窗。there：畫面上已經有一顆替身，它一出現就是整顆，不從無到有
fn hatch(app: &AppHandle, at: Rect, web: Rect, there: bool) -> tauri::Result<()> {
    let ball = WebviewWindowBuilder::new(app, "ball", WebviewUrl::App("index.html".into()))
        .title("Daily")
        .initialization_script(format!("window.ballThere = {there};"))
        .inner_size(IDLE, IDLE)
        .visible(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .accept_first_mouse(true)
        .disable_drag_drop_handler()
        .build()?;
    place::frame_over(&ball, at, web)?;
    // 流的時候不開新視窗，免得掉格；替身先站著
    if there { Ok(()) } else { ball.show() }
}

/// 圓自己畫好了
#[tauri::command(async)]
pub fn ball_here(app: AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        pour::relieve(&main);
    }
    HERE.store(true, SeqCst);
    // 它還在開的時候視窗就回來了，沒聽到那一聲
    if !ROUND.load(SeqCst) {
        let _ = app.emit_to("ball", "leave", 0);
    }
}

/// 回到完整的視窗，和收起來之前一樣大、在同一個地方。會等，不要在主執行緒上叫
pub fn whole(app: &AppHandle) -> tauri::Result<()> {
    let Some(main) = app.get_webview_window("main") else { return Ok(()) };
    let _turn = turn();
    let trip = TRIP.fetch_add(1, SeqCst) + 1;
    ROUND.store(false, SeqCst);
    if main.inner_size()?.to_logical::<f64>(main.scale_factor()?).width < 640.0 {
        grow(main.clone())?;
    }
    main.unminimize()?;
    let from = match app.get_webview_window("ball") {
        Some(ball) if (!main.is_visible()? || pour::flowing(&main)) && pour::able(&main) => Some(spot(&ball)?),
        _ => None,
    };
    let Some((from, r)) = from else {
        main.show()?;
        main.set_focus()?;
        // 圓裡的紙可能還沒存好，由它自己存完再走；釘著的紙會留下
        return app.emit_to("ball", "leave", 0);
    };
    // 還沒露面的圓：畫面上的是替身，它自己會收
    if let Some(ball) = app.get_webview_window("ball").filter(|b| !b.is_visible().unwrap_or(true)) {
        LEAVING.store(true, SeqCst);
        ball.destroy()?;
    }
    pour::veil(&main)?;
    let was = place::frame(&main);
    let shown = main.show().and_then(|()| main.set_focus());
    // 有一部分在螢幕外時系統會把它推回來；還看得到、抓得到標題列就留在原處
    if let (Ok(was), Ok(area)) = (was, place::area(&main)) {
        if was.x < area.x + area.w - 80.0 && was.x + was.w > area.x + 80.0 && was.y >= area.y && was.y < area.y + area.h - 40.0 {
            let _ = place::put(&main, was);
        }
    }
    let _ = app.emit_to("ball", "leave", STAY);
    let Some(end) = shown.is_ok().then(|| pour::rise(&main, from, r)).flatten() else {
        pour::reveal(&main);
        return shown;
    };
    std::thread::spawn(move || {
        std::thread::sleep(end.saturating_duration_since(Instant::now()));
        let _turn = turn();
        if TRIP.load(SeqCst) == trip {
            pour::reveal(&main);
        }
    });
    Ok(())
}

/// 圓存好要走了。這時又收起來的話就留下
#[tauri::command(async)]
pub fn ball_gone(window: WebviewWindow) -> tauri::Result<()> {
    let _turn = turn();
    if ROUND.load(SeqCst) {
        return window.emit_to("ball", "stay", ());
    }
    LEAVING.store(true, SeqCst);
    window.destroy()
}

#[tauri::command(async)]
pub fn open_whole(app: AppHandle) -> tauri::Result<()> {
    whole(&app)
}

/// 存好之後才由介面呼叫；關掉視窗不會走到這裡
#[tauri::command(async)]
pub fn quit(app: AppHandle) {
    if let Ok(p) = app.state::<crate::document::Current>().get() {
        let _ = p.rest();
    }
    app.exit(0);
}

/// 圓上按右鍵
#[tauri::command(async)]
pub fn ball_menu(app: AppHandle, window: WebviewWindow) -> tauri::Result<()> {
    use tauri::menu::MenuBuilder;
    let menu = MenuBuilder::new(&app).text("whole", say("打開 CAN CONTENT", "Open CAN CONTENT")).separator().text("quit", say("完全結束", "Quit CAN CONTENT")).build()?;
    window.popup_menu(&menu)
}

/// 直接在主執行緒上做：不用來回排隊，連著叫幾次也一定照順序。focus：要開始打字了
#[tauri::command]
pub fn ball_size(window: WebviewWindow, shape: Shape, right: bool, focus: bool) -> tauri::Result<()> {
    // 滑鼠一靠近就先記住正在用的程式，點下去時前面已經是我們了
    remember_front(&window)?;
    let cy = *CENTER.lock().unwrap_or_else(|e| e.into_inner());
    let area = place::area(&window)?;
    place::frame_over(&window, berth(area, right, cy, shape), sheet(area, right, cy))?;
    if focus {
        window.set_focus()?;
    }
    Ok(())
}

/// 跟著滑鼠走，放開後滑到最近的一邊
#[tauri::command(async)]
pub fn ball_drag(window: WebviewWindow) -> tauri::Result<Dock> {
    place::follow(&window)?;
    let (area, from) = (place::area(&window)?, place::frame(&window)?);
    let right = from.x + from.w / 2.0 > area.x + area.w / 2.0;
    let to = berth(area, right, from.y + from.h / 2.0, Shape::Wide);
    const STEPS: i32 = 30;
    for i in 1..=STEPS {
        let t = 1.0 - (1.0 - f64::from(i) / f64::from(STEPS)).powi(3);
        place::put(&window, Rect { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, ..to })?;
        std::thread::sleep(std::time::Duration::from_millis(8));
    }
    let cy = to.y + to.h / 2.0;
    *CENTER.lock().unwrap_or_else(|e| e.into_inner()) = cy;
    Ok(Dock { right, y: ((cy - area.y) / area.h).clamp(0.0, 1.0) })
}

/// 紙收起來了，回到剛才的程式
#[tauri::command(async)]
pub fn ball_back(window: WebviewWindow) -> tauri::Result<()> {
    give_back(&window)
}

/// 在任何地方按 ⌥D 打開的那張紙。先備好藏著，按下去才不用等
pub const NOTE: (f64, f64) = (420.0, 380.0);
/// 打開之前在用的程式，收起來時還給它
pub static BEFORE: Mutex<Option<isize>> = Mutex::new(None);
/// 前面是別的程式才記；是我們自己就留著上一次的
fn remember_front(w: &WebviewWindow) -> tauri::Result<()> {
    if let Some(pid) = place::front(w)? {
        *BEFORE.lock().unwrap_or_else(|e| e.into_inner()) = Some(pid);
    }
    Ok(())
}
fn give_back(w: &WebviewWindow) -> tauri::Result<()> {
    match BEFORE.lock().unwrap_or_else(|e| e.into_inner()).take() {
        Some(pid) => place::give_back(w, pid),
        None => Ok(()),
    }
}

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

/// 正在 CAN CONTENT 裡就打開旁邊那一欄；收成圓時從圓打開；其他時候打開這張紙
pub fn summon(app: &AppHandle) -> tauri::Result<()> {
    if app.get_webview_window("main").is_some_and(|w| w.is_focused().unwrap_or(false)) {
        return app.emit_to("main", "daily-key", ());
    }
    if let Some(ball) = app.get_webview_window("ball") {
        remember_front(&ball)?;
        return app.emit_to("ball", "summon", ());
    }
    if let Some(w) = app.get_webview_window("note").filter(|w| w.is_visible().unwrap_or(false)) {
        return put_away(&w);
    }
    let w = note(app)?;
    *BEFORE.lock().unwrap_or_else(|e| e.into_inner()) = place::front(&w)?;
    let area = place::here(&w)?;
    place::put(&w, Rect { x: area.x + (area.w - NOTE.0) / 2.0, y: area.y + (area.h - NOTE.1) * 0.3, w: NOTE.0, h: NOTE.1 })?;
    w.show()?;
    w.set_focus()
}

fn put_away(w: &WebviewWindow) -> tauri::Result<()> {
    w.hide()?;
    give_back(w)
}

#[tauri::command(async)]
pub fn note_hide(window: WebviewWindow) -> tauri::Result<()> {
    put_away(&window)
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
