//! HTML → PDF：在看不見的視窗載入 HTML，由系統 WebView 分頁輸出，不出現列印面板。
use can_input_core::language::say;
use can_input_core::Result;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver};
use std::sync::Mutex;
use std::time::Duration;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// 等待列印的 HTML，由 canprint:// 供應；同時也確保一次只匯出一份
#[derive(Default)]
pub struct Pending {
    pub html: Mutex<Vec<u8>>,
    busy: Mutex<()>,
}

/// 單位為 pt
#[derive(Clone, Copy)]
pub struct Page {
    pub width: f64,
    pub height: f64,
    pub margin: f64,
}

pub fn to_pdf(app: &AppHandle, html: String, page: Page) -> Result<Vec<u8>> {
    let pending = app.state::<Pending>();
    let _one_at_a_time = pending.busy.lock().unwrap_or_else(|e| e.into_inner());
    *pending.html.lock().unwrap_or_else(|e| e.into_inner()) = html.into_bytes();

    let (tx, loaded) = channel();
    let scheme = if cfg!(windows) { "http://canprint.localhost/" } else { "canprint://localhost/" };
    let window = WebviewWindowBuilder::new(app, "print", WebviewUrl::CustomProtocol(scheme.parse().unwrap()))
        .visible(false)
        .focused(false)
        .inner_size(page.width, page.height)
        .on_page_load(move |_, p| {
            if p.event() == PageLoadEvent::Finished {
                let _ = tx.send(());
            }
        })
        .build()
        .map_err(|e| e.to_string())?;
    let tmp = std::env::temp_dir().join(format!("can-input-{}.pdf", std::process::id()));
    let result = loaded
        .recv_timeout(Duration::from_secs(30))
        .map_err(|_| say("PDF 內容載入逾時", "The PDF took too long to load").to_string())
        .and_then(|_| print(&window, &tmp, page))
        .and_then(|done| match done.recv_timeout(Duration::from_secs(60)) {
            Ok(true) => std::fs::read(&tmp).map_err(|e| say(format!("讀取 PDF 失敗：{e}"), format!("Couldn’t read the PDF: {e}"))),
            Ok(false) => Err(say("系統未能產生 PDF", "The system couldn’t create the PDF").into()),
            Err(_) => Err(say("產生 PDF 逾時", "The PDF took too long to create").into()),
        });
    let _ = std::fs::remove_file(&tmp);
    let _ = window.destroy();
    pending.html.lock().unwrap_or_else(|e| e.into_inner()).clear();
    result
}

#[cfg(target_os = "macos")]
fn print(window: &WebviewWindow, to: &Path, page: Page) -> Result<Receiver<bool>> {
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, NSObject};
    use objc2::{define_class, msg_send, sel, AnyThread, DefinedClass};
    use objc2_app_kit::{NSPrintInfo, NSPrintJobSavingURL, NSPrintSaveJob, NSPrintingPaginationMode, NSWindow};
    use objc2_foundation::{NSSize, NSString, NSURL};
    use objc2_web_kit::WKWebView;
    use std::ffi::c_void;
    use std::sync::mpsc::Sender;

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "CanInputPrintDelegate"]
        #[ivars = Sender<bool>]
        struct Delegate;

        impl Delegate {
            #[unsafe(method(printed:success:context:))]
            fn printed(&self, _op: &AnyObject, success: bool, _context: *mut c_void) {
                let _ = self.ivars().send(success);
                // 對應下方的 into_raw：任務結束，釋放自己
                unsafe { drop(Retained::from_raw(self as *const Self as *mut Self)) };
            }
        }
    );

    let (tx, rx) = channel();
    let to: PathBuf = to.into();
    window
        .with_webview(move |w| unsafe {
            let view: &WKWebView = &*w.inner().cast();
            let host: &NSWindow = &*w.ns_window().cast();
            let info = NSPrintInfo::new();
            info.setPaperSize(NSSize::new(page.width, page.height));
            info.setTopMargin(page.margin);
            info.setBottomMargin(page.margin);
            info.setLeftMargin(page.margin);
            info.setRightMargin(page.margin);
            info.setHorizontalPagination(NSPrintingPaginationMode::Fit);
            info.setVerticalPagination(NSPrintingPaginationMode::Automatic);
            info.setHorizontallyCentered(false);
            info.setVerticallyCentered(false);
            info.setJobDisposition(NSPrintSaveJob);
            let url = NSURL::fileURLWithPath(&NSString::from_str(&to.to_string_lossy()));
            let dict = info.dictionary();
            let _: () = msg_send![&*dict, setObject: &*url, forKey: NSPrintJobSavingURL];

            let op = view.printOperationWithPrintInfo(&info);
            op.setShowsPrintPanel(false);
            op.setShowsProgressPanel(false);
            if let Some(v) = op.view() {
                v.setFrame(view.bounds()); // 不設定框架時 WKWebView 會印出空白頁
            }
            let delegate: Retained<Delegate> = msg_send![super(Delegate::alloc().set_ivars(tx)), init];
            let raw = Retained::into_raw(delegate);
            op.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
                host,
                Some(&*raw.cast::<AnyObject>()),
                Some(sel!(printed:success:context:)),
                std::ptr::null_mut(),
            );
        })
        .map_err(|e| e.to_string())?;
    Ok(rx)
}

#[cfg(not(target_os = "macos"))]
fn print(_: &WebviewWindow, _: &Path, _: Page) -> Result<Receiver<bool>> {
    Err(say("這個平台的 PDF 匯出尚未完成；可先匯出 HTML，再用瀏覽器列印成 PDF", "PDF export isn’t ready on this platform. Export a web page and print it to PDF from a browser.").into())
}
