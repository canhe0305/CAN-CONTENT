//! 剪貼簿與拖曳中，網頁介面拿不到的部分：圖片本身、來自哪個網頁。
use can_input_core::language::say;
use can_input_core::Result;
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
    use can_input_core::language::say;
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

pub fn picture(drag: bool) -> Option<Vec<u8>> {
    #[cfg(target_os = "macos")]
    return mac::picture(drag);
    #[cfg(not(target_os = "macos"))]
    return { let _ = drag; None };
}

pub fn source(drag: bool) -> Option<String> {
    #[cfg(target_os = "macos")]
    return mac::source(drag);
    #[cfg(not(target_os = "macos"))]
    return { let _ = drag; None };
}

/// 只下載 https 的圖片；是不是圖片由存檔時判斷
pub fn fetch(url: &str) -> Result<Vec<u8>> {
    if !url.to_ascii_lowercase().starts_with("https://") {
        return Err(say("只能下載 https 的圖片", "Only images from https addresses can be downloaded").into());
    }
    #[cfg(target_os = "macos")]
    return mac::fetch(url);
    #[cfg(not(target_os = "macos"))]
    return Err(say("目前只有 macOS 能下載網頁上的圖片", "Downloading images from web pages only works on macOS for now").into());
}
