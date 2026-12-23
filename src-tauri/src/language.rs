//! 選單與換語言。語言由介面記住並告訴這裡；介面還沒說之前跟著系統。

use can_input_core::language::{say, use_english};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Language {
    Zh,
    En,
}

/// 介面打開時說一次，使用者換的時候再說一次；其他視窗跟著換
#[tauri::command(async)]
pub fn language(app: AppHandle, to: Language) -> tauri::Result<()> {
    use_english(to == Language::En);
    #[cfg(target_os = "macos")]
    install_menu(&app)?;
    app.emit("language", to)
}

/// 系統的語言清單裡有沒有中文。會讀中文的人常把系統設成英文，所以看整份，不只看第一個
#[cfg(target_os = "macos")]
fn reads_chinese() -> bool {
    objc2_foundation::NSLocale::preferredLanguages().iter().any(|l| l.to_string().starts_with("zh"))
}

/// 網頁只問得到系統的第一個語言，所以在每個視窗的介面跑起來之前先告訴它
pub fn hint<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    #[cfg(target_os = "macos")]
    let script = format!("window.readsChinese = {};", reads_chinese());
    #[cfg(not(target_os = "macos"))]
    let script = String::new();
    tauri::plugin::Builder::new("language-hint").js_init_script(script).build()
}

/// 視窗出現之前先有選單
pub fn start(_app: &AppHandle) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    {
        use_english(!reads_chinese());
        install_menu(_app)?;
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
    let edit = SubmenuBuilder::new(app, say("編輯", "Edit"))
        .undo_with_text(say("還原", "Undo"))
        .redo_with_text(say("重做", "Redo"))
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
