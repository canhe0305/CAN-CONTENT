//! 剪貼簿與拖曳中，網頁介面拿不到的部分：圖片本身、來自哪個網頁。
use can_content_core::language::say;
use can_content_core::Result;
use tauri::AppHandle;

/// 剪貼簿只在主執行緒上讀
pub fn on_main<T: Send + 'static>(app: &AppHandle, f: impl FnOnce() -> T + Send + 'static) -> Result<T> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || drop(tx.send(f()))).map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
mod mac {
    use objc2::rc::Retained;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSPasteboard, NSPasteboardNameDrag};
    use can_content_core::language::say;
    use objc2_foundation::{NSDataReadingOptions, NSData, NSDictionary, NSString, NSURL};

    fn board(drag: bool) -> Retained<NSPasteboard> {
        if drag {
            NSPasteboard::pasteboardWithName(unsafe { NSPasteboardNameDrag })
        } else {
            NSPasteboard::generalPasteboard()
        }
    }

    pub fn picture(drag: bool) -> Option<Vec<u8>> {
        let b = board(drag);
        let get = |kind: &str| b.dataForType(&NSString::from_str(kind));
        if let Some(png) = get("public.png") {
            return Some(png.to_vec());
        }
        if let Some(jpg) = get("public.jpeg") {
            return Some(jpg.to_vec());
        }
        let rep = NSBitmapImageRep::imageRepWithData(&*get("public.tiff")?)?;
        let png = unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }?;
        Some(png.to_vec())
    }

    pub fn source(drag: bool) -> Option<String> {
        board(drag).stringForType(&NSString::from_str("org.chromium.source-url")).map(|s| s.to_string())
    }

    pub fn fetch(url: &str) -> Result<Vec<u8>, String> {
        let url = NSURL::URLWithString(&NSString::from_str(url)).ok_or(say("網址不正確", "That web address isn’t valid"))?;
        NSData::dataWithContentsOfURL_options_error(&url, NSDataReadingOptions::empty())
            .map(|d| d.to_vec())
            .map_err(|e| e.localizedDescription().to_string())
    }
}

#[cfg(windows)]
mod win {
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW};
    use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
    use windows_core::w;

    pub fn picture(drag: bool) -> Option<Vec<u8>> {
        if drag {
            return None;
        }
        unsafe {
            let png = RegisterClipboardFormatW(w!("PNG"));
            if png == 0 || IsClipboardFormatAvailable(png).is_err() {
                return None;
            }
            OpenClipboard(None).ok()?;
            let out = (|| {
                let handle = GetClipboardData(png).ok()?;
                let mem = HGLOBAL(handle.0);
                let size = GlobalSize(mem);
                if size == 0 {
                    return None;
                }
                let ptr = GlobalLock(mem);
                if ptr.is_null() {
                    return None;
                }
                let bytes = std::slice::from_raw_parts(ptr as *const u8, size).to_vec();
                let _ = GlobalUnlock(mem);
                Some(bytes)
            })();
            let _ = CloseClipboard();
            out
        }
    }
}

#[cfg(target_os = "linux")]
mod linux {
    pub fn picture(drag: bool) -> Option<Vec<u8>> {
        if drag {
            return None;
        }
        let clip = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
        let pix = clip.wait_for_image()?;
        pix.save_to_bufferv("png", &[]).ok()
    }
}

pub fn picture(drag: bool) -> Option<Vec<u8>> {
    #[cfg(target_os = "macos")]
    return mac::picture(drag);
    #[cfg(windows)]
    return win::picture(drag);
    #[cfg(target_os = "linux")]
    return linux::picture(drag);
    #[cfg(not(any(target_os = "macos", windows, target_os = "linux")))]
    return { let _ = drag; None };
}

pub fn source(drag: bool) -> Option<String> {
    #[cfg(target_os = "macos")]
    return mac::source(drag);
    #[cfg(not(target_os = "macos"))]
    return { let _ = drag; None };
}

#[cfg(not(target_os = "macos"))]
fn fetch_http(url: &str) -> Result<Vec<u8>> {
    use std::time::Duration;
    const MAX_BYTES: u64 = 25 * 1024 * 1024;
    let load = |proxy: Option<ureq::Proxy>| -> Result<Vec<u8>> {
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .proxy(proxy)
            .timeout_global(Some(Duration::from_secs(15)))
            .build()
            .into();
        let mut res = agent.get(url).call().map_err(|e| say(format!("下載圖片失敗：{e}"), format!("Couldn’t download the image: {e}")))?;
        res.body_mut()
            .with_config()
            .limit(MAX_BYTES)
            .read_to_vec()
            .map_err(|e| say(format!("下載圖片失敗：{e}"), format!("Couldn’t download the image: {e}")))
    };
    match crate::agent::system_proxy() {
        Some(p) => load(Some(p)).or_else(|_| load(None)),
        None => load(None),
    }
}

/// 只下載 https 的圖片；是不是圖片由存檔時判斷
pub fn fetch(url: &str) -> Result<Vec<u8>> {
    if !url.to_ascii_lowercase().starts_with("https://") {
        return Err(say("只能下載 https 的圖片", "Only images from https addresses can be downloaded").into());
    }
    #[cfg(target_os = "macos")]
    return mac::fetch(url);
    #[cfg(not(target_os = "macos"))]
    return fetch_http(url);
}
