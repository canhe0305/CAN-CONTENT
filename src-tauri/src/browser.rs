//! 右欄的網頁：系統自己的網頁引擎，疊在主視窗上。
//! 直接用 wry，不用 Tauri 的 webview：那樣網頁碰得到 `invoke` 與 `canasset`，`confirm` 也會被換掉。
//! 所以這裡不給它 ipc、不給自訂協定、不注入任何東西。

use can_content_core::language::say;
use can_content_core::Result;
use serde::{Deserialize, Serialize};
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::path::PathBuf;
use std::rc::Rc;
use tauri::{AppHandle, Emitter, Manager, Url};
use tauri_plugin_opener::OpenerExt;
use wry::dpi::{LogicalPosition, LogicalSize};

/// 登入狀態存在自己的地方，和 App 的分開；換了就等於全部登出
#[cfg(target_os = "macos")]
const STORE: [u8; 16] = *b"can-content-web1";

struct Open {
    // 先放掉網頁，再放掉它的代理
    view: wry::WebView,
    #[cfg(target_os = "macos")]
    host: objc2::rc::Retained<mac::Host>,
    #[cfg(windows)]
    _context: wry::WebContext,
}

// 都只在主執行緒上
thread_local! {
    static WEB: RefCell<Option<Rc<Open>>> = const { RefCell::new(None) };
    static TITLE: RefCell<String> = const { RefCell::new(String::new()) };
    static LOADING: RefCell<bool> = const { RefCell::new(false) };
    /// 同一個網址可能同時下載好幾次
    static SAVING: RefCell<HashMap<String, Vec<PathBuf>>> = RefCell::new(HashMap::new());
    /// 剛說過；這段時間裡又變了
    static QUIET: Cell<bool> = const { Cell::new(false) };
    static AGAIN: Cell<bool> = const { Cell::new(false) };
}

/// 拿出來再用，不一直借著：網頁可能在這時又叫回來
fn web() -> Option<Rc<Open>> {
    WEB.with(|w| w.borrow().clone())
}

#[derive(Clone, Serialize)]
pub struct Page {
    url: String,
    title: String,
    loading: bool,
    back: bool,
    forward: bool,
}

/// 視窗裡的位置，從左上角算
#[derive(Clone, Copy, Deserialize)]
pub struct Place {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

impl Place {
    fn bounds(self) -> wry::Rect {
        wry::Rect { position: LogicalPosition::new(self.x, self.y).into(), size: LogicalSize::new(self.w.max(1.0), self.h.max(1.0)).into() }
    }
}

/// 使用者要去的地方：只有網頁
fn wanted(url: &str) -> Option<Url> {
    Url::parse(url).ok().filter(|u| matches!(u.scheme(), "http" | "https") && u.has_host())
}

/// 網頁自己要去的地方。`about`、`blob`、`data` 是頁面裡的框與它自己做出來的檔案；`file` 與 App 自己的協定都不行
fn allowed(url: &str) -> bool {
    let scheme = url.split(':').next().unwrap_or_default().to_ascii_lowercase();
    matches!(scheme.as_str(), "http" | "https" | "about" | "blob" | "data")
}

fn page() -> Option<Page> {
    let web = web()?;
    let url = web.view.url().unwrap_or_default();
    #[cfg(target_os = "macos")]
    let url = web.host.stayed().unwrap_or(url);
    Some(Page {
        url: if url == "about:blank" { String::new() } else { url },
        title: TITLE.with(|t| t.borrow().clone()),
        #[cfg(target_os = "macos")]
        loading: web.host.loading(),
        #[cfg(not(target_os = "macos"))]
        loading: LOADING.with(|l| *l.borrow()),
        back: web.view.can_go_back().unwrap_or(false),
        forward: web.view.can_go_forward().unwrap_or(false),
    })
}

fn say_now(app: &AppHandle) {
    if let Some(page) = page() {
        let _ = app.emit_to("main", "web", page);
    }
}

/// 網頁可以一秒改一萬次標題：第一次馬上說，之後 0.1 秒最多一次，最後一次一定會說
fn tell(app: &AppHandle) {
    if QUIET.replace(true) {
        return AGAIN.set(true);
    }
    say_now(app);
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(100));
        let own = app.clone();
        let _ = app.run_on_main_thread(move || {
            QUIET.set(false);
            if AGAIN.take() {
                tell(&own);
            }
        });
    });
}

fn started(app: &AppHandle) {
    LOADING.with(|l| *l.borrow_mut() = true);
    tell(app);
}

fn stopped(app: &AppHandle) {
    LOADING.with(|l| *l.borrow_mut() = false);
    tell(app);
}

/// 沒打開；原因是系統說的
#[cfg(target_os = "macos")]
fn lost(app: &AppHandle, why: String) {
    say_now(app);
    let _ = app.emit_to("main", "web-lost", why);
}

/// 網頁的程序沒了，畫面是空的：先說這裡已經沒有頁面，前端才會把原因寫在那一格，不會留一片白
#[cfg(target_os = "macos")]
fn died(app: &AppHandle, why: String) {
    let _ = app.emit_to("main", "web", Page { url: String::new(), title: String::new(), loading: false, back: false, forward: false });
    let _ = app.emit_to("main", "web-lost", why);
}

#[derive(Clone, Serialize)]
struct Saved {
    name: String,
    ok: bool,
}

fn on_main<T: Send + 'static>(app: &AppHandle, f: impl FnOnce(&AppHandle) -> T + Send + 'static) -> Result<T> {
    let (tx, rx) = std::sync::mpsc::channel();
    let own = app.clone();
    app.run_on_main_thread(move || {
        let _ = tx.send(f(&own));
    })
    .map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())
}

fn build(app: &AppHandle, url: &Url, at: Place) -> Result<Open> {
    let main = app.get_webview_window("main").ok_or_else(|| say("找不到視窗", "The window is missing").to_string())?;
    #[cfg(target_os = "macos")]
    if !mac::new_enough() {
        return Err(say("內置瀏覽器需要 macOS 14 以上，請用預設瀏覽器打開", "The built-in browser needs macOS 14 or later. Use your default browser instead").into());
    }
    #[cfg(windows)]
    let mut context = wry::WebContext::new(Some(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("web")));
    #[cfg(windows)]
    let builder = wry::WebViewBuilder::new_with_web_context(&mut context);
    #[cfg(not(windows))]
    let builder = wry::WebViewBuilder::new();
    #[cfg(target_os = "macos")]
    let builder = {
        use wry::WebViewBuilderExtDarwin;
        builder.with_data_store_identifier(STORE).with_user_agent(mac::agent())
    };
    let [going, loading, titled, saving, saved] = std::array::from_fn(|_| app.clone());
    let view = builder
        .with_focused(false)
        // 從別的程式切回來，第一下就算數
        .with_accept_first_mouse(true)
        .with_devtools(false)
        .with_bounds(at.bounds())
        .with_url(url.as_str())
        .with_navigation_handler(move |url| {
            if url.to_ascii_lowercase().starts_with("mailto:") {
                let _ = going.opener().open_url(url, None::<&str>);
                return false;
            }
            allowed(&url)
        })
        // macOS 換成自己的（見 `mac`）；別的系統由它自己開小視窗
        .with_new_window_req_handler(|url, _| if allowed(&url) { wry::NewWindowResponse::Allow } else { wry::NewWindowResponse::Deny })
        .with_permission_handler(|_| wry::PermissionResponse::Deny)
        .with_on_page_load_handler(move |event, _| match event {
            // macOS 上這是內容開始到了，已經看得到，不必等每一張圖都下載完才說好了
            #[cfg(target_os = "macos")]
            wry::PageLoadEvent::Started => stopped(&loading),
            #[cfg(not(target_os = "macos"))]
            wry::PageLoadEvent::Started => started(&loading),
            wry::PageLoadEvent::Finished => stopped(&loading),
        })
        .with_document_title_changed_handler(move |title| {
            TITLE.with(|t| *t.borrow_mut() = title);
            tell(&titled);
        })
        // 位置已經選好了：「下載」裡一個沒有用過的名字
        .with_download_started_handler(move |url, path| {
            SAVING.with(|s| s.borrow_mut().entry(url).or_default().push(path.clone()));
            stopped(&saving);
            true
        })
        .with_download_completed_handler(move |url, path, ok| {
            let (path, only) = SAVING.with(|s| {
                let mut s = s.borrow_mut();
                let Some(all) = s.get_mut(&url) else { return (path, false) };
                let only = all.len() == 1;
                let first = all.remove(0);
                if only {
                    s.remove(&url);
                }
                (Some(first), only)
            });
            // 斷在一半的檔案看起來像是好的，不留
            if let Some(half) = path.as_ref().filter(|_| !ok && only) {
                let _ = std::fs::remove_file(half);
            }
            let name = path.and_then(|p| Some(p.file_name()?.to_string_lossy().into_owned())).unwrap_or_default();
            let _ = saved.emit_to("main", "web-saved", Saved { name, ok });
        })
        .build_as_child(&main)
        .map_err(|e| say(format!("網頁打不開：{e}"), format!("Couldn’t open the page: {e}")))?;
    #[cfg(target_os = "macos")]
    let host = mac::Host::attach(app, &view);
    Ok(Open {
        view,
        #[cfg(target_os = "macos")]
        host,
        #[cfg(windows)]
        _context: context,
    })
}

/// 打開一個網址；第一次才把網頁建起來。Windows 上不能在主執行緒的命令裡建，所以是 async
#[tauri::command(async)]
pub fn web_open(app: AppHandle, url: String, at: Place) -> Result<()> {
    let Some(url) = wanted(&url) else {
        return Err(say("只能打開 http 與 https 的網址", "Only http and https addresses can be opened").into());
    };
    on_main(&app, move |app| {
        LOADING.with(|l| *l.borrow_mut() = true);
        // 叫它別再問了的那一頁可能還在空轉，換頁換不掉，整個重來
        #[cfg(target_os = "macos")]
        if web().is_some_and(|w| w.host.muted()) {
            close();
        }
        if let Some(web) = web() {
            #[cfg(target_os = "macos")]
            web.host.leaving();
            web.view.set_bounds(at.bounds()).and_then(|()| web.view.load_url(url.as_str())).and_then(|()| web.view.set_visible(true)).map_err(|e| e.to_string())
        } else {
            let open = build(app, &url, at)?;
            WEB.with(|w| *w.borrow_mut() = Some(Rc::new(open)));
            Ok(())
        }
    })?
}

/// 現在開著哪一頁；還沒開過是 null
#[tauri::command]
pub fn web_now() -> Option<Page> {
    page()
}

/// 跟著右欄走；沒有位置就是藏起來，網頁還在，填到一半的也在。不是 async，才會照順序
#[tauri::command]
pub fn web_place(app: AppHandle, at: Option<Place>) -> Result<()> {
    let Some(web) = web() else { return Ok(()) };
    if let Some(at) = at {
        web.view.set_bounds(at.bounds()).map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    if let Some(main) = app.get_webview_window("main").filter(|_| at.is_none() && web.host.typing()) {
        // 藏起來時還在網頁裡打字的話，鍵盤要回到 App
        let _ = AsRef::<tauri::Webview>::as_ref(&main).set_focus();
    }
    #[cfg(not(target_os = "macos"))]
    let _ = &app;
    web.view.set_visible(at.is_some()).map_err(|e| e.to_string())
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Way {
    Back,
    Forward,
    Reload,
}

#[tauri::command]
pub fn web_go(way: Way) -> Result<()> {
    let Some(web) = web() else { return Ok(()) };
    match way {
        Way::Back => web.view.go_back(),
        Way::Forward => web.view.go_forward(),
        Way::Reload => web.view.reload(),
    }
    .map_err(|e| e.to_string())
}

fn close() {
    let web = WEB.with(|w| w.borrow_mut().take());
    #[cfg(target_os = "macos")]
    if let Some(web) = &web {
        web.host.hush();
        web.host.shut_all();
    }
    drop(web);
    TITLE.with(|t| t.borrow_mut().clear());
    LOADING.with(|l| *l.borrow_mut() = false);
}

/// 使用者正要打網址：先和可能要去的網站連好，真的要去時就不用再等
#[tauri::command]
pub fn web_warm(app: AppHandle, origins: Vec<String>) {
    let origins: Vec<String> = origins.iter().filter_map(|o| wanted(o)).map(|u| u.origin().ascii_serialization()).collect();
    #[cfg(target_os = "macos")]
    if !origins.is_empty() && mac::new_enough() {
        mac::warm(&app, STORE, &origins);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, origins);
}

/// 真的關掉，記憶體也還回去
#[tauri::command]
pub fn web_close() {
    close();
}

/// 關好了，說一聲
fn gone(app: &AppHandle) {
    close();
    let _ = app.emit_to("main", "web-closed", ());
}

/// 使用者按了關閉。填到一半的，網頁會先問；選了留下就不關。真的關了才有 `web-closed`
#[tauri::command]
pub fn web_leave(app: AppHandle) {
    #[cfg(target_os = "macos")]
    if web().is_some_and(|w| !w.host.try_close()) {
        return;
    }
    gone(&app);
}

/// 每個網站都登出，留下的資料也清掉
#[tauri::command(async)]
pub fn web_forget(app: AppHandle) -> Result<()> {
    #[cfg(target_os = "macos")]
    {
        let (tx, rx) = std::sync::mpsc::channel();
        on_main(&app, move |_| {
            close();
            // 用 `remove_data_store` 會說好了，cookie 卻還在；要一種一種清
            mac::forget(STORE, move || {
                let _ = tx.send(());
            });
        })?;
        rx.recv_timeout(std::time::Duration::from_secs(20)).map_err(|_| say("沒清掉，請重新打開 App 再試一次", "Couldn’t clear it. Reopen the app and try again").to_string())
    }
    #[cfg(not(target_os = "macos"))]
    on_main(&app, |_| match web() {
        Some(web) => web.view.clear_all_browsing_data().map_err(|e| e.to_string()),
        None => Err(say("先打開一個網頁再清除", "Open a page first, then clear").into()),
    })?
}

/// 網頁要問使用者的事：確認、選檔、另開視窗。wry 不做確認，另開的視窗也關不乾淨，所以自己來
#[cfg(target_os = "macos")]
mod mac {
    use super::{allowed, died, gone, lost, say, started, tell};
    use block2::{DynBlock, RcBlock};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, Bool, NSObject, NSObjectProtocol, ProtocolObject, Sel};
    use objc2::{define_class, msg_send, sel, DefinedClass, MainThreadMarker, MainThreadOnly, Message};
    use objc2_app_kit::{
        NSAlert, NSAlertFirstButtonReturn, NSBackingStoreType, NSEvent, NSEventMask, NSEventType, NSModalResponse, NSModalResponseOK, NSOpenPanel, NSTextField, NSView, NSWindow, NSWindowDelegate, NSWindowStyleMask,
    };
    use objc2_foundation::{NSArray, NSDate, NSError, NSNotification, NSPoint, NSProcessInfo, NSRect, NSSize, NSString, NSURL, NSUUID};
    use objc2_web_kit::{
        WKDownload, WKFrameInfo, WKMediaCaptureType, WKNavigation, WKNavigationAction, WKNavigationDelegate, WKNavigationResponse, WKOpenPanelParameters, WKPermissionDecision, WKSecurityOrigin, WKUIDelegate,
        WKWebView, WKWebViewConfiguration, WKWebsiteDataStore, WKWindowFeatures,
    };
    use std::cell::{Cell, RefCell};
    use std::ffi::c_void;
    use std::ptr::NonNull;
    use std::time::{Duration, Instant};
    use tauri::AppHandle;
    use wry::WebViewExtMacOS;

    pub fn new_enough() -> bool {
        NSProcessInfo::processInfo().operatingSystemVersion().majorVersion >= 14
    }

    /// 和這台的 Safari 同一個引擎，就照它的寫法說；有的網站認不得沒有版本的。後面仍說明是內置的
    pub fn agent() -> String {
        let v = NSProcessInfo::processInfo().operatingSystemVersion();
        let safari = if v.majorVersion >= 26 { format!("{}.{}", v.majorVersion, v.minorVersion) } else { format!("{}.0", v.majorVersion + 3) };
        format!("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/{safari} Safari/605.1.15 WebView")
    }

    thread_local! {
        /// 只用來先連線，不顯示；第幾次，才不會收掉新的
        static WARM: RefCell<(u32, Option<Retained<WKWebView>>)> = const { RefCell::new((0, None)) };
        /// 使用者上次在網頁裡按了什麼，和那之後開了幾個視窗
        static TOUCH: Cell<(Option<Instant>, u32)> = const { Cell::new((None, 0)) };
    }

    pub fn warm(app: &AppHandle, store: [u8; 16], origins: &[String]) {
        let mtm = MainThreadMarker::new().expect("主執行緒");
        let view = unsafe {
            let conf = WKWebViewConfiguration::new(mtm);
            conf.setWebsiteDataStore(&WKWebsiteDataStore::dataStoreForIdentifier(&NSUUID::from_bytes(store), mtm));
            WKWebView::initWithFrame_configuration(mtm.alloc(), NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(1.0, 1.0)), &conf)
        };
        let html: String = origins.iter().map(|o| format!("<link rel=preconnect href=\"{o}\">")).collect();
        // 要有網址，不然連線不會留給真的那一頁
        unsafe { view.loadHTMLString_baseURL(&NSString::from_str(&html), NSURL::URLWithString(&NSString::from_str(&origins[0])).as_deref()) };
        let turn = WARM.with(|w| {
            let mut w = w.borrow_mut();
            *w = (w.0.wrapping_add(1), Some(view));
            w.0
        });
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(20));
            let _ = app.run_on_main_thread(move || {
                let old = WARM.with(|w| {
                    let mut w = w.borrow_mut();
                    if w.0 == turn { w.1.take() } else { None }
                });
                drop(old);
            });
        });
    }

    /// 這個地方存過的全部清掉，清完才叫 done
    pub fn forget(store: [u8; 16], done: impl Fn() + 'static) {
        let mtm = MainThreadMarker::new().expect("主執行緒");
        unsafe {
            let store = WKWebsiteDataStore::dataStoreForIdentifier(&NSUUID::from_bytes(store), mtm);
            let own = store.clone();
            store.removeDataOfTypes_modifiedSince_completionHandler(
                &WKWebsiteDataStore::allWebsiteDataTypes(mtm),
                &NSDate::dateWithTimeIntervalSince1970(0.0),
                &RcBlock::new(move || {
                    let _ = &own;
                    done();
                }),
            );
        }
    }

    pub struct Ivars {
        app: AppHandle,
        /// wry 自己的那個：哪裡能去、下載，都還是它做
        inner: Retained<AnyObject>,
        view: Retained<WKWebView>,
        /// 網頁另開的小視窗
        windows: RefCell<Vec<(Retained<NSWindow>, Retained<WKWebView>)>>,
        /// 正在問的，和它貼著的視窗
        asking: RefCell<Vec<(Retained<NSWindow>, Retained<NSWindow>)>>,
        /// 接連問了幾次、上次答完是什麼時候、是不是叫它別再問了
        nags: Cell<(u32, Option<Instant>)>,
        muted: Cell<bool>,
        /// 問過要不要離開，選了留下。這之後系統給的網址還是沒去成的那一頁，也一直說正在載入
        stayed: Cell<bool>,
        /// 要去的那一頁，內容已經到了
        arrived: Cell<bool>,
        /// 使用者按了關閉，正在等網頁答應
        closing: Cell<bool>,
        /// 看使用者在網頁裡按了什麼的那個
        watch: RefCell<Option<Retained<AnyObject>>>,
    }

    /// 網頁換了網址不一定會重新載入，這幾樣變了就說一聲
    const WATCHED: [&str; 4] = ["URL", "loading", "canGoBack", "canGoForward"];
    /// 網頁另開的小視窗最多幾個
    const MOST: usize = 12;

    impl Drop for Host {
        fn drop(&mut self) {
            if let Some(watch) = self.ivars().watch.take() {
                unsafe { NSEvent::removeMonitor(&watch) };
            }
            for key in WATCHED {
                let _: () = unsafe { msg_send![&*self.ivars().view, removeObserver: &*self, forKeyPath: &*NSString::from_str(key)] };
            }
        }
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "CanContentWebHost"]
        #[ivars = Ivars]
        pub struct Host;

        unsafe impl NSObjectProtocol for Host {}

        /// 沒有寫在這裡的都轉給 wry
        impl Host {
            #[unsafe(method(respondsToSelector:))]
            fn responds(&self, to: Sel) -> bool {
                let own: bool = unsafe { msg_send![super(self), respondsToSelector: to] };
                own || unsafe { msg_send![&*self.ivars().inner, respondsToSelector: to] }
            }
            #[unsafe(method(forwardingTargetForSelector:))]
            fn forward(&self, _to: Sel) -> *mut AnyObject {
                Retained::as_ptr(&self.ivars().inner).cast_mut()
            }
            #[unsafe(method(observeValueForKeyPath:ofObject:change:context:))]
            fn changed(&self, _k: Option<&NSString>, _o: Option<&AnyObject>, _c: Option<&AnyObject>, _x: *mut c_void) {
                tell(&self.ivars().app);
            }
            /// 離開會丟掉填到一半的東西時，網頁會要求先問（系統沒有公開這一個，不做就是直接離開）
            #[unsafe(method(_webView:runBeforeUnloadConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
            fn leave(&self, view: &WKWebView, _text: &NSString, frame: &WKFrameInfo, done: &DynBlock<dyn Fn(Bool)>) {
                let (done, app, own) = (done.copy(), self.ivars().app.clone(), self.retain());
                let main = self.is_main(view);
                let text = NSString::from_str(say("離開這一頁嗎？填到一半的內容可能會不見。", "Leave this page? What you’ve filled in may be lost."));
                self.ask(view, &text, frame, None, Some((say("離開", "Leave"), say("留下", "Stay"))), move |yes, _| {
                    done.call((Bool::new(yes),));
                    if main {
                        // 按關閉時選了留下：網頁沒有去別的地方，不用另外記
                        if !own.ivars().closing.replace(false) {
                            own.ivars().stayed.set(!yes);
                        } else if yes {
                            own.ivars().closing.set(true);
                        }
                    }
                    tell(&app);
                });
            }
        }

        unsafe impl WKNavigationDelegate for Host {
            #[unsafe(method(webView:didStartProvisionalNavigation:))]
            fn starts(&self, view: &WKWebView, _n: Option<&WKNavigation>) {
                if self.is_main(view) {
                    self.ivars().stayed.set(false);
                    self.ivars().arrived.set(false);
                    started(&self.ivars().app);
                }
            }
            #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
            fn fails(&self, view: &WKWebView, _n: Option<&WKNavigation>, error: &NSError) {
                self.failed(view, error);
            }
            #[unsafe(method(webView:didFailNavigation:withError:))]
            fn breaks(&self, view: &WKWebView, _n: Option<&WKNavigation>, error: &NSError) {
                self.failed(view, error);
            }
            #[unsafe(method(webView:didCommitNavigation:))]
            fn arrives(&self, view: &WKWebView, n: Option<&WKNavigation>) {
                // 換到別頁了：可以再問。次數不歸零，免得它靠重新載入一直問
                if self.is_main(view) {
                    self.ivars().muted.set(false);
                    self.ivars().arrived.set(true);
                }
                let _: () = unsafe { msg_send![&*self.ivars().inner, webView: view, didCommitNavigation: n] };
            }
            #[unsafe(method(webViewWebContentProcessDidTerminate:))]
            fn died(&self, view: &WKWebView) {
                if self.is_main(view) {
                    died(&self.ivars().app, say("網頁當掉了，按「重新載入」再打開", "The page crashed. Press Reload to open it again").into());
                } else {
                    unsafe { view.reload() };
                }
            }
            #[unsafe(method(webView:navigationAction:didBecomeDownload:))]
            fn saves(&self, view: &WKWebView, action: &WKNavigationAction, file: &WKDownload) {
                let _: () = unsafe { msg_send![&*self.ivars().inner, webView: view, navigationAction: action, didBecomeDownload: file] };
                self.shut_empty(view);
            }
            #[unsafe(method(webView:navigationResponse:didBecomeDownload:))]
            fn saves_answer(&self, view: &WKWebView, answer: &WKNavigationResponse, file: &WKDownload) {
                let _: () = unsafe { msg_send![&*self.ivars().inner, webView: view, navigationResponse: answer, didBecomeDownload: file] };
                self.shut_empty(view);
            }
        }

        unsafe impl WKUIDelegate for Host {
            #[unsafe(method(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:))]
            fn alert(&self, view: &WKWebView, text: &NSString, frame: &WKFrameInfo, done: &DynBlock<dyn Fn()>) {
                let done = done.copy();
                self.ask(view, text, frame, None, None, move |_, _| done.call(()));
            }
            #[unsafe(method(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
            fn confirm(&self, view: &WKWebView, text: &NSString, frame: &WKFrameInfo, done: &DynBlock<dyn Fn(Bool)>) {
                let done = done.copy();
                self.ask(view, text, frame, None, Some((say("確定", "OK"), say("取消", "Cancel"))), move |yes, _| done.call((Bool::new(yes),)));
            }
            #[unsafe(method(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:))]
            fn prompt(&self, view: &WKWebView, text: &NSString, usual: Option<&NSString>, frame: &WKFrameInfo, done: &DynBlock<dyn Fn(*mut NSString)>) {
                let done = done.copy();
                let field = NSTextField::textFieldWithString(usual.unwrap_or(&NSString::new()), self.mtm());
                field.setFrame(NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(280.0, 24.0)));
                self.ask(view, text, frame, Some(field), Some((say("確定", "OK"), say("取消", "Cancel"))), move |yes, typed| {
                    let answer = typed.filter(|_| yes);
                    done.call((answer.as_ref().map_or(std::ptr::null_mut(), |a| Retained::as_ptr(a).cast_mut()),));
                });
            }
            #[unsafe(method(webView:runOpenPanelWithParameters:initiatedByFrame:completionHandler:))]
            fn choose(&self, view: &WKWebView, how: &WKOpenPanelParameters, _f: &WKFrameInfo, done: &DynBlock<dyn Fn(*mut NSArray<NSURL>)>) {
                let Some(window) = view.window() else { return done.call((std::ptr::null_mut(),)) };
                let panel = NSOpenPanel::openPanel(self.mtm());
                panel.setCanChooseFiles(true);
                unsafe {
                    panel.setAllowsMultipleSelection(how.allowsMultipleSelection());
                    panel.setCanChooseDirectories(how.allowsDirectories());
                }
                let (done, own) = (done.copy(), panel.clone());
                panel.beginSheetModalForWindow_completionHandler(
                    &window,
                    &RcBlock::new(move |answer: NSModalResponse| {
                        let urls = (answer == NSModalResponseOK).then(|| own.URLs());
                        done.call((urls.as_ref().map_or(std::ptr::null_mut(), |u| Retained::as_ptr(u).cast_mut()),));
                    }),
                );
                self.asked(&window, &panel);
            }
            #[unsafe(method(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:))]
            fn camera(&self, _w: &WKWebView, _o: &WKSecurityOrigin, _f: &WKFrameInfo, _t: WKMediaCaptureType, done: &DynBlock<dyn Fn(WKPermissionDecision)>) {
                done.call((WKPermissionDecision::Deny,));
            }
            #[unsafe(method_id(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
            fn create(&self, from: &WKWebView, conf: &WKWebViewConfiguration, action: &WKNavigationAction, how: &WKWindowFeatures) -> Option<Retained<WKWebView>> {
                let url = unsafe { action.request() }.URL().and_then(|u| u.absoluteString()).map(|u| u.to_string()).unwrap_or_default();
                // 按下去之後才去問伺服器、過幾秒才開的也算數；沒有人按就自己彈的不開
                let (at, many) = TOUCH.get();
                let room = self.ivars().windows.borrow().len() < MOST && many < 3 && at.is_some_and(|t| t.elapsed() < Duration::from_secs(15));
                TOUCH.set((at, many + 1));
                (room && (url.is_empty() || allowed(&url))).then(|| self.small(from, conf, how))
            }
            #[unsafe(method(webViewDidClose:))]
            fn closed(&self, view: &WKWebView) {
                if !self.is_main(view) {
                    self.shut(|_, v| std::ptr::eq(v, view));
                } else if self.ivars().closing.get() {
                    // 這時還在它自己的事件裡，等這一輪走完再拆
                    let app = self.ivars().app.clone();
                    std::thread::spawn(move || {
                        let own = app.clone();
                        let _ = app.run_on_main_thread(move || gone(&own));
                    });
                }
            }
        }

        unsafe impl NSWindowDelegate for Host {
            #[unsafe(method(windowWillClose:))]
            fn closing(&self, note: &NSNotification) {
                let Some(object) = note.object() else { return };
                let gone = {
                    let mut all = self.ivars().windows.borrow_mut();
                    all.iter().position(|(w, _)| std::ptr::eq(Retained::as_ptr(w).cast::<AnyObject>(), &*object)).map(|i| all.remove(i))
                };
                if let Some((window, view)) = gone {
                    unsafe { view.stopLoading() };
                    window.setDelegate(None);
                    // 視窗自己還在關，等這一輪結束再放掉
                    let _ = Retained::autorelease_ptr(view);
                    let _ = Retained::autorelease_ptr(window);
                }
            }
        }
    );

    impl Host {
        pub fn attach(app: &AppHandle, view: &wry::WebView) -> Retained<Self> {
            let mtm = MainThreadMarker::new().expect("主執行緒");
            let web: Retained<WKWebView> = Retained::into_super(view.webview());
            let inner: Retained<AnyObject> = unsafe { msg_send![&*web, navigationDelegate] };
            let own = mtm.alloc::<Self>().set_ivars(Ivars { app: app.clone(), inner, view: web.clone(), windows: RefCell::default(), asking: RefCell::default(), nags: Cell::default(), muted: Cell::new(false), stayed: Cell::new(false), arrived: Cell::new(false), closing: Cell::new(false), watch: RefCell::default() });
            let own: Retained<Self> = unsafe { msg_send![super(own), init] };
            debug_assert!(own.respondsToSelector(sel!(webView:decidePolicyForNavigationAction:decisionHandler:)));
            unsafe {
                web.setNavigationDelegate(Some(ProtocolObject::from_ref(&*own)));
                web.setUIDelegate(Some(ProtocolObject::from_ref(&*own)));
                // 系統只認按下後一秒內的；該不該開由 `create` 自己看
                web.configuration().preferences().setJavaScriptCanOpenWindowsAutomatically(true);
            }
            let seen = RcBlock::new(|event: NonNull<NSEvent>| {
                // SAFETY: 系統給的事件，這時還在
                if super::web().is_some_and(|w| w.host.touched(unsafe { event.as_ref() })) {
                    TOUCH.set((Some(Instant::now()), 0));
                }
                event.as_ptr()
            });
            own.ivars().watch.replace(unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::LeftMouseDown | NSEventMask::KeyDown, &seen) });
            for key in WATCHED {
                let _: () = unsafe { msg_send![&*web, addObserver: &*own, forKeyPath: &*NSString::from_str(key), options: 0usize, context: std::ptr::null_mut::<c_void>()] };
            }
            web.setWantsLayer(true);
            if let Some(layer) = web.layer() {
                layer.setCornerRadius(10.0);
                layer.setMasksToBounds(true);
            }
            own
        }

        /// 剛關掉的小視窗還會說幾句話，所以只認右欄這一個
        fn is_main(&self, view: &WKWebView) -> bool {
            std::ptr::eq(&*self.ivars().view, view)
        }
        /// 這一下是不是按在網頁裡
        fn touched(&self, event: &NSEvent) -> bool {
            let Some(window) = event.window(self.mtm()) else { return false };
            if self.ivars().windows.borrow().iter().any(|(w, _)| *w == window) {
                return true;
            }
            let view = &self.ivars().view;
            if view.isHidden() || view.window().is_none_or(|w| w != window) {
                return false;
            }
            if event.r#type() == NSEventType::KeyDown {
                return self.typing();
            }
            let at = view.convertPoint_fromView(event.locationInWindow(), None);
            let size = view.bounds().size;
            (0.0..size.width).contains(&at.x) && (0.0..size.height).contains(&at.y)
        }
        /// 問網頁能不能關。現在就能關是 true；要等它回答是 false，答應了會叫 `closed`
        pub fn try_close(&self) -> bool {
            let view = &self.ivars().view;
            // 系統沒公開的方法，沒有就直接關
            if self.ivars().muted.get() || !view.respondsToSelector(sel!(_tryClose)) {
                return true;
            }
            self.ivars().closing.set(true);
            unsafe { msg_send![&**view, _tryClose] }
        }
        /// 要去別頁了，那一頁還沒到
        pub fn leaving(&self) {
            self.ivars().arrived.set(false);
        }
        pub fn loading(&self) -> bool {
            !self.ivars().stayed.get() && !self.ivars().arrived.get() && unsafe { self.ivars().view.isLoading() }
        }
        pub fn muted(&self) -> bool {
            self.ivars().muted.get()
        }
        /// 選了留下時，現在真的這一頁
        pub fn stayed(&self) -> Option<String> {
            let list = unsafe { self.ivars().view.backForwardList() };
            let now = unsafe { list.currentItem()?.URL() }.absoluteString()?;
            self.ivars().stayed.get().then(|| now.to_string())
        }
        /// 正在問的都當成取消，之後不再問
        pub fn hush(&self) {
            self.ivars().muted.set(true);
            let all: Vec<_> = self.ivars().asking.borrow_mut().drain(..).collect();
            for (window, sheet) in all {
                if sheet.sheetParent().is_some() {
                    window.endSheet(&sheet);
                }
            }
        }
        fn asked(&self, window: &NSWindow, sheet: &NSWindow) {
            let mut all = self.ivars().asking.borrow_mut();
            all.retain(|(_, s)| s.sheetParent().is_some());
            all.push((window.retain(), sheet.retain()));
        }

        fn failed(&self, view: &WKWebView, error: &NSError) {
            // -999 是換去別頁；102 是變成下載，或是不讓去的地方
            if !self.is_main(view) {
                return;
            }
            // 沒有換成的話也要說：不然會一直顯示載入中
            if matches!(error.code(), -999 | 102 | 204) {
                return tell(&self.ivars().app);
            }
            lost(&self.ivars().app, error.localizedDescription().to_string());
        }

        /// 用系統的視窗問，寫明是哪個網站問的
        fn ask(&self, view: &WKWebView, text: &NSString, frame: &WKFrameInfo, field: Option<Retained<NSTextField>>, words: Option<(&str, &str)>, done: impl Fn(bool, Option<Retained<NSString>>) + 'static) {
            let Some(window) = view.window().filter(|_| !self.ivars().muted.get()) else { return done(false, None) };
            // 一答完馬上又問，算是接連；第三次起給一個不再理它的按鈕，不然整個 App 都被擋住
            let (many, last) = self.ivars().nags.get();
            let many = if last.is_some_and(|t| t.elapsed() < Duration::from_secs(2)) { many + 1 } else { 0 };
            self.ivars().nags.set((many, last));
            let alert = NSAlert::new(self.mtm());
            let site = unsafe { frame.securityOrigin().host() }.to_string();
            alert.setMessageText(&NSString::from_str(&if site.is_empty() { say("這個網頁", "This page").to_string() } else { site }));
            alert.setInformativeText(text);
            let (yes, no) = words.map_or((say("確定", "OK"), None), |(yes, no)| (yes, Some(no)));
            alert.addButtonWithTitle(&NSString::from_str(yes));
            if let Some(no) = no {
                alert.addButtonWithTitle(&NSString::from_str(no));
            }
            let stop = if many >= 2 {
                alert.addButtonWithTitle(&NSString::from_str(say("不要再問", "Don’t ask again")));
                NSAlertFirstButtonReturn + if no.is_some() { 2 } else { 1 }
            } else {
                NSModalResponse::MIN
            };
            let own = self.retain();
            if let Some(field) = &field {
                alert.setAccessoryView(Some(field));
                alert.window().setInitialFirstResponder(Some(field));
            }
            alert.beginSheetModalForWindow_completionHandler(
                &window,
                Some(&RcBlock::new(move |answer: NSModalResponse| {
                    if answer == stop {
                        own.ivars().muted.set(true);
                    }
                    let (many, _) = own.ivars().nags.get();
                    own.ivars().nags.set((many, Some(Instant::now())));
                    done(answer == NSAlertFirstButtonReturn, field.as_ref().map(|f| f.stringValue()));
                })),
            );
            self.asked(&window, &alert.window());
        }

        /// 另開的一頁：自己一個小視窗，原來那頁填到一半的不會動
        fn small(&self, from: &WKWebView, conf: &WKWebViewConfiguration, how: &WKWindowFeatures) -> Retained<WKWebView> {
            let mtm = self.mtm();
            let (w, h) = unsafe { (how.width(), how.height()) };
            let size = NSSize::new(w.map_or(900.0, |n| n.doubleValue().clamp(320.0, 1600.0)), h.map_or(720.0, |n| n.doubleValue().clamp(240.0, 1200.0)));
            let frame = NSRect::new(NSPoint::new(0.0, 0.0), size);
            let style = NSWindowStyleMask::Titled | NSWindowStyleMask::Closable | NSWindowStyleMask::Resizable | NSWindowStyleMask::Miniaturizable;
            let window = unsafe { NSWindow::initWithContentRect_styleMask_backing_defer(mtm.alloc(), frame, style, NSBackingStoreType::Buffered, false) };
            let view = unsafe { WKWebView::initWithFrame_configuration(mtm.alloc(), frame, conf) };
            unsafe {
                window.setReleasedWhenClosed(false);
                view.setCustomUserAgent(from.customUserAgent().as_deref());
                view.setUIDelegate(Some(ProtocolObject::from_ref(self)));
                view.setNavigationDelegate(Some(ProtocolObject::from_ref(self)));
                // 標題跟著網頁走
                let _: () = msg_send![&*window, bind: &*NSString::from_str("title"), toObject: &*view, withKeyPath: &*NSString::from_str("title"), options: std::ptr::null::<AnyObject>()];
            }
            window.setDelegate(Some(ProtocolObject::from_ref(self)));
            window.setContentView(Some(&view));
            window.center();
            window.makeKeyAndOrderFront(None);
            self.ivars().windows.borrow_mut().push((window, view.clone()));
            view
        }

        fn shut(&self, which: impl Fn(&NSWindow, &WKWebView) -> bool) {
            // 關的時候 `closing` 會來改這份名單，先抄出來
            let found: Vec<_> = self.ivars().windows.borrow().iter().filter(|(w, v)| which(w, v)).map(|(w, _)| w.clone()).collect();
            found.iter().for_each(|w| w.close());
        }
        /// 鍵盤是不是在右欄的網頁裡
        pub fn typing(&self) -> bool {
            let view = &self.ivars().view;
            view.window().and_then(|w| w.firstResponder()).and_then(|r| r.downcast::<NSView>().ok()).is_some_and(|r| r.isDescendantOf(view))
        }
        pub fn shut_all(&self) {
            self.shut(|_, _| true);
        }
        /// 只為了下載才開的那一個，裡面什麼都沒有，就關掉它。別的小視窗可能正在載入，或是填到一半，不能動
        fn shut_empty(&self, view: &WKWebView) {
            if self.is_main(view) || unsafe { view.backForwardList().currentItem() }.is_some() {
                return;
            }
            let (own, view_) = (self.retain(), view.retain());
            let empty = RcBlock::new(move |answer: *mut AnyObject, _: *mut NSError| {
                // SAFETY: 系統給的數字，或是空的
                let yes = !answer.is_null() && unsafe { msg_send![answer, boolValue] };
                if yes {
                    own.shut(|_, v| std::ptr::eq(v, &*view_));
                }
            });
            unsafe { view.evaluateJavaScript_completionHandler(&NSString::from_str("!document.body||!document.body.hasChildNodes()"), Some(&empty)) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{allowed, wanted};

    #[test]
    fn only_web_pages_can_be_opened() {
        assert!(wanted("https://example.com/apply?id=1").is_some() && wanted("HTTP://example.com").is_some());
        for bad in ["file:///etc/passwd", "canasset://localhost/a.png", "tauri://localhost", "javascript:alert(1)", "about:blank", "example.com", ""] {
            assert!(wanted(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn a_page_cannot_leave_for_the_app_or_the_disk() {
        for good in ["https://a.b/c", "about:srcdoc", "blob:https://a.b/1", "data:text/html,x"] {
            assert!(allowed(good), "{good}");
        }
        for bad in ["tauri://localhost", "TAURI://localhost", "canasset://localhost/a", "canprint://localhost", "file:///a", "ipc://localhost", ""] {
            assert!(!allowed(bad), "{bad}");
        }
    }
}
