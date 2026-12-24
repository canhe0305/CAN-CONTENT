//! 選單與換語言。語言由介面記住並告訴這裡；介面還沒說之前跟著系統。

use can_content_core::language::{say, use_english};
use tauri::{AppHandle, Emitter};

/// 介面打開時說一次，使用者換的時候再說一次；其他視窗跟著換。這邊只有中文與英文，介面用別的語言時說英文
#[tauri::command(async)]
pub fn language(app: AppHandle, to: String) -> tauri::Result<()> {
    use_english(to != "zh");
    #[cfg(target_os = "macos")]
    install_menu(&app)?;
    #[cfg(not(target_os = "macos"))]
    refresh_tray(&app)?;
    app.emit("language", to)
}

/// 系統的語言清單裡有沒有中文。會讀中文的人常把系統設成英文，所以看整份，不只看第一個
#[cfg(target_os = "macos")]
fn reads_chinese() -> bool {
    objc2_foundation::NSLocale::preferredLanguages().iter().any(|l| l.to_string().starts_with("zh"))
}

#[cfg(windows)]
fn reads_chinese() -> bool {
    use windows::Win32::Globalization::{GetUserPreferredUILanguages, MUI_LANGUAGE_NAME};
    use windows_core::PWSTR;
    let (mut count, mut len) = (0u32, 0u32);
    if unsafe { GetUserPreferredUILanguages(MUI_LANGUAGE_NAME, &mut count, None, &mut len) }.is_err() || len == 0 {
        return false;
    }
    let mut buf = vec![0u16; len as usize];
    if unsafe { GetUserPreferredUILanguages(MUI_LANGUAGE_NAME, &mut count, Some(PWSTR(buf.as_mut_ptr())), &mut len) }.is_err() {
        return false;
    }
    buf.split(|&c| c == 0)
        .filter(|s| !s.is_empty())
        .any(|s| String::from_utf16_lossy(s).to_ascii_lowercase().starts_with("zh"))
}

#[cfg(target_os = "linux")]
fn reads_chinese() -> bool {
    ["LANGUAGE", "LC_ALL", "LC_MESSAGES", "LANG"].iter().any(|k| {
        std::env::var(k).is_ok_and(|v| v.split(':').any(|item| item.trim().to_ascii_lowercase().starts_with("zh")))
    })
}

#[cfg(not(any(target_os = "macos", windows, target_os = "linux")))]
fn reads_chinese() -> bool {
    false
}

/// 網頁只問得到系統的第一個語言，所以在每個視窗的介面跑起來之前先告訴它
pub fn hint<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    let script = format!("window.readsChinese = {};", reads_chinese());
    tauri::plugin::Builder::new("language-hint").js_init_script(script).build()
}

/// 視窗出現之前先有選單（macOS）或系統匣（Windows / Linux）
pub fn start(app: &AppHandle) -> tauri::Result<()> {
    use_english(!reads_chinese());
    #[cfg(target_os = "macos")]
    install_menu(app)?;
    #[cfg(not(target_os = "macos"))]
    install_tray(app)?;
    Ok(())
}

/// Windows / Linux 沒有 macOS 的選單列與 Dock，收成 Daily 後由系統匣負責喚回、開設置與完全結束
#[cfg(not(target_os = "macos"))]
const TRAY_ID: &str = "can-content-tray";

#[cfg(not(target_os = "macos"))]
fn tray_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::MenuBuilder;
    MenuBuilder::new(app)
        .text("whole", say("打開 CAN CONTENT", "Open CAN CONTENT"))
        .text("daily", "Daily")
        .text("settings", say("設置…", "Settings…"))
        .separator()
        .text("quit", say("完全結束", "Quit CAN CONTENT"))
        .build()
}

#[cfg(not(target_os = "macos"))]
fn install_tray(app: &AppHandle) -> tauri::Result<()> {
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    let menu = tray_menu(app)?;
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("CAN CONTENT")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| crate::chosen(app, e.id().as_ref()))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                crate::open(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    builder.build(app)?;
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn refresh_tray(app: &AppHandle) -> tauri::Result<()> {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        tray.set_menu(Some(tray_menu(app)?))?;
    }
    Ok(())
}

/// 關掉或縮小視窗（紅色與黃色按鈕、⌘W、⌘M、⌘Q）是收成 Daily，程式還在。真的要結束時先請介面存好，見 `App.tsx` 的 `quit`。
#[cfg(target_os = "macos")]
fn install_menu(app: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
    let rest = MenuItemBuilder::with_id("rest", say("收成 Daily", "Minimize to Daily")).accelerator("Cmd+Q").build(app)?;
    let quit = MenuItemBuilder::with_id("quit", say("完全結束", "Quit CAN CONTENT")).accelerator("Alt+Cmd+Q").build(app)?;
    let settings = MenuItemBuilder::with_id("settings", say("設置…", "Settings…")).accelerator("Cmd+,").build(app)?;
    let main = SubmenuBuilder::new(app, "CAN CONTENT")
        .about_with_text(say("關於 CAN CONTENT", "About CAN CONTENT"), None)
        .separator()
        .item(&settings)
        .separator()
        .hide_with_text(say("隱藏 CAN CONTENT", "Hide CAN CONTENT"))
        .hide_others_with_text(say("隱藏其他", "Hide Others"))
        .show_all_with_text(say("顯示全部", "Show All"))
        .separator()
        .items(&[&rest, &quit])
        .build()?;
    let before = MenuItemBuilder::with_id("before", say("回到之前…", "Go Back to Earlier…")).build(app)?;
    let edit = SubmenuBuilder::new(app, say("編輯", "Edit"))
        .undo_with_text(say("還原", "Undo"))
        .redo_with_text(say("重做", "Redo"))
        .item(&before)
        .separator()
        .cut_with_text(say("剪下", "Cut"))
        .copy_with_text(say("拷貝", "Copy"))
        .paste_with_text(say("貼上", "Paste"))
        .select_all_with_text(say("全選", "Select All"))
        .build()?;
    // 縮到最小也是收成 Daily，不進 Dock
    let small = MenuItemBuilder::with_id("minimize", say("縮到最小", "Minimize")).accelerator("Cmd+M").build(app)?;
    let window = SubmenuBuilder::new(app, say("視窗", "Window"))
        .item(&small)
        .fullscreen_with_text(say("進入全螢幕", "Enter Full Screen"))
        .close_window_with_text(say("關閉視窗", "Close Window"))
        .build()?;
    app.set_menu(MenuBuilder::new(app).items(&[&main, &edit, &window]).build()?)?;
    Ok(())
}
