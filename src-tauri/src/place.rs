//! 視窗在螢幕上的位置。單位一律是點，原點在主螢幕的左上角。

use tauri::WebviewWindow;

#[derive(Clone, Copy, Debug)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

pub use os::*;

#[cfg(target_os = "macos")]
mod os {
    use super::*;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplicationActivationOptions, NSAutoresizingMaskOptions, NSEvent, NSRunningApplication, NSScreen, NSWindow, NSWindowButton, NSWorkspace};
    use objc2_foundation::{NSPoint, NSRect, NSSize};
    use std::time::Duration;

    /// 在主執行緒上做；一次設好位置與大小，畫面不會先跳一下
    pub fn on_main<T: Send + 'static>(window: &WebviewWindow, f: impl FnOnce(&NSWindow, MainThreadMarker) -> T + Send + 'static) -> tauri::Result<T> {
        let w = window.clone();
        let run = move || -> tauri::Result<T> {
            let mtm = MainThreadMarker::new().expect("主執行緒");
            // SAFETY: 視窗還在，而且這裡是主執行緒
            let ns = unsafe { &*w.ns_window()?.cast::<NSWindow>() };
            Ok(f(ns, mtm))
        };
        if MainThreadMarker::new().is_some() {
            return run();
        }
        let (send, wait) = std::sync::mpsc::channel();
        window.run_on_main_thread(move || drop(send.send(run())))?;
        wait.recv().map_err(|_| tauri::Error::WindowNotFound)?
    }
    /// 系統的 y 從主螢幕的底往上算
    pub fn top(mtm: MainThreadMarker) -> f64 {
        NSScreen::screens(mtm).firstObject().map_or(0.0, |s| s.frame().size.height)
    }
    pub fn flip(r: NSRect, top: f64) -> Rect {
        Rect { x: r.origin.x, y: top - r.origin.y - r.size.height, w: r.size.width, h: r.size.height }
    }

    /// 視窗中心所在的螢幕，扣掉選單列與 Dock
    pub fn area(window: &WebviewWindow) -> tauri::Result<Rect> {
        on_main(window, |w, mtm| {
            let f = w.frame();
            let (cx, cy) = (f.origin.x + f.size.width / 2.0, f.origin.y + f.size.height / 2.0);
            let has = |s: &NSScreen| {
                let r = s.frame();
                (r.origin.x..=r.origin.x + r.size.width).contains(&cx) && (r.origin.y..=r.origin.y + r.size.height).contains(&cy)
            };
            let screens = NSScreen::screens(mtm);
            // 圓心在兩個螢幕的交界時，以系統認定的為準
            let own = w.screen().filter(|s| has(s)).or_else(|| screens.iter().find(|s| has(s))).or_else(|| w.screen()).or_else(|| NSScreen::mainScreen(mtm));
            own.map_or(Rect { x: 0.0, y: 0.0, w: 1200.0, h: 800.0 }, |s| flip(s.visibleFrame(), top(mtm)))
        })
    }
    pub fn frame(window: &WebviewWindow) -> tauri::Result<Rect> {
        on_main(window, |w, mtm| flip(w.frame(), top(mtm)))
    }
    pub fn put(window: &WebviewWindow, r: Rect) -> tauri::Result<()> {
        on_main(window, move |w, mtm| w.setFrame_display(NSRect::new(NSPoint::new(r.x, top(mtm) - r.y - r.h), NSSize::new(r.w, r.h)), true))
    }
    /// 視窗是一個洞，後面的網頁不動：洞變大變小時網頁不必重排，畫面才不會閃到別處一格。web 也是螢幕上的位置
    pub fn frame_over(window: &WebviewWindow, hole: Rect, web: Rect) -> tauri::Result<()> {
        on_main(window, move |w, mtm| {
            if let Some(view) = w.contentView().and_then(|c| c.subviews().firstObject()) {
                // 不然網頁伸出視窗上緣的部分會被當成標題列擋住，整頁往下推
                w.setTitlebarAppearsTransparent(true);
                view.setAutoresizingMask(NSAutoresizingMaskOptions::empty());
                view.setFrame(NSRect::new(NSPoint::new(web.x - hole.x, hole.y + hole.h - web.y - web.h), NSSize::new(web.w, web.h)));
            }
            w.setFrame_display(NSRect::new(NSPoint::new(hole.x, top(mtm) - hole.y - hole.h), NSSize::new(hole.w, hole.h)), true);
        })
    }
    /// 按著的時候跟著滑鼠
    pub fn follow(window: &WebviewWindow) -> tauri::Result<()> {
        let held = on_main(window, |w, _| {
            let (m, f) = (NSEvent::mouseLocation(), w.frame());
            (f.origin.x - m.x, f.origin.y - m.y)
        })?;
        while on_main(window, move |w, _| {
            let m = NSEvent::mouseLocation();
            w.setFrameOrigin(NSPoint::new(m.x + held.0, m.y + held.1));
            NSEvent::pressedMouseButtons() & 1 == 1
        })? {
            std::thread::sleep(Duration::from_millis(7));
        }
        Ok(())
    }
    /// 滑鼠所在的螢幕
    pub fn here(window: &WebviewWindow) -> tauri::Result<Rect> {
        on_main(window, |_, mtm| {
            let m = NSEvent::mouseLocation();
            let screens = NSScreen::screens(mtm);
            let own = screens.iter().find(|s| {
                let r = s.frame();
                (r.origin.x..=r.origin.x + r.size.width).contains(&m.x) && (r.origin.y..=r.origin.y + r.size.height).contains(&m.y)
            });
            own.or_else(|| NSScreen::mainScreen(mtm)).map_or(Rect { x: 0.0, y: 0.0, w: 1200.0, h: 800.0 }, |s| flip(s.visibleFrame(), top(mtm)))
        })
    }
    /// 正在用的程式（給回到原本程式用）；macOS 是 pid，Windows 是 hwnd
    pub fn front(window: &WebviewWindow) -> tauri::Result<Option<isize>> {
        on_main(window, |_, _| {
            let pid = NSWorkspace::sharedWorkspace().frontmostApplication().map(|a| a.processIdentifier());
            pid.filter(|p| *p != std::process::id() as i32).map(|p| p as isize)
        })
    }
    pub fn give_back(window: &WebviewWindow, pid: isize) -> tauri::Result<()> {
        on_main(window, move |_, _| {
            if let Some(a) = NSRunningApplication::runningApplicationWithProcessIdentifier(pid as i32) {
                a.activateWithOptions(NSApplicationActivationOptions::empty());
            }
        })
    }
    /// 小紙不需要紅黃綠三顆
    pub fn bare(window: &WebviewWindow, on: bool) -> tauri::Result<()> {
        on_main(window, move |w, _| {
            for b in [NSWindowButton::CloseButton, NSWindowButton::MiniaturizeButton, NSWindowButton::ZoomButton] {
                if let Some(b) = w.standardWindowButton(b) {
                    b.setHidden(on);
                }
            }
        })
    }
}

#[cfg(not(target_os = "macos"))]
mod os {
    use super::*;
    use std::time::Duration;
    use tauri::{LogicalPosition, LogicalSize};

    pub fn area(window: &WebviewWindow) -> tauri::Result<Rect> {
        let Some(m) = window.current_monitor()?.or(window.primary_monitor()?) else { return Ok(Rect { x: 0.0, y: 0.0, w: 1200.0, h: 800.0 }) };
        let (k, a) = (m.scale_factor(), m.work_area());
        let (at, size) = (a.position.to_logical::<f64>(k), a.size.to_logical::<f64>(k));
        Ok(Rect { x: at.x, y: at.y, w: size.width, h: size.height })
    }
    pub fn frame(window: &WebviewWindow) -> tauri::Result<Rect> {
        let k = window.scale_factor()?;
        let (at, size) = (window.outer_position()?.to_logical::<f64>(k), window.outer_size()?.to_logical::<f64>(k));
        Ok(Rect { x: at.x, y: at.y, w: size.width, h: size.height })
    }
    pub fn put(window: &WebviewWindow, r: Rect) -> tauri::Result<()> {
        window.set_size(LogicalSize::new(r.w, r.h))?;
        window.set_position(LogicalPosition::new(r.x, r.y))
    }
    /// 這裡沒有洞可用，視窗就和網頁一樣大
    pub fn frame_over(window: &WebviewWindow, _hole: Rect, web: Rect) -> tauri::Result<()> {
        put(window, web)
    }
    /// 交給系統拖；停下來一會兒就當作放開了
    pub fn follow(window: &WebviewWindow) -> tauri::Result<()> {
        window.start_dragging()?;
        let (mut last, mut still) = (window.outer_position()?, 0);
        while still < 12 {
            std::thread::sleep(Duration::from_millis(30));
            let now = window.outer_position()?;
            still = if now == last { still + 1 } else { 0 };
            last = now;
        }
        Ok(())
    }
    pub fn here(window: &WebviewWindow) -> tauri::Result<Rect> {
        area(window)
    }
    #[cfg(windows)]
    pub fn front(_: &WebviewWindow) -> tauri::Result<Option<isize>> {
        use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
        let hwnd = unsafe { GetForegroundWindow() };
        if hwnd.is_invalid() {
            return Ok(None);
        }
        let mut pid: u32 = 0;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        if pid == std::process::id() {
            return Ok(None);
        }
        Ok(Some(hwnd.0 as isize))
    }
    #[cfg(windows)]
    pub fn give_back(_: &WebviewWindow, handle: isize) -> tauri::Result<()> {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::SetForegroundWindow;
        unsafe {
            let _ = SetForegroundWindow(HWND(handle as *mut _));
        }
        Ok(())
    }
    #[cfg(not(windows))]
    pub fn front(_: &WebviewWindow) -> tauri::Result<Option<isize>> {
        Ok(None)
    }
    #[cfg(not(windows))]
    pub fn give_back(_: &WebviewWindow, _: isize) -> tauri::Result<()> {
        Ok(())
    }
    pub fn bare(_: &WebviewWindow, _: bool) -> tauri::Result<()> {
        Ok(())
    }
}
