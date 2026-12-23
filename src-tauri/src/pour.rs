//! 視窗被吸進圓裡、再從圓裡流出來。畫面是視窗自己的快照（不擷取螢幕），切成細條，
//! 每一格的樣子先算好交給系統去播，主執行緒忙別的事也不會掉格。曲線在 `flow.rs`。

use crate::flow::{self, Flow, Point};
use crate::place::{flip, on_main, top, Rect};
use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{define_class, msg_send, sel, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSAppearanceCustomization, NSBackingStoreType, NSColor, NSCompositingOperation, NSGraphicsContext, NSImage, NSScreen, NSView, NSWindow, NSWindowAnimationBehavior, NSWindowButton, NSWindowCollectionBehavior, NSWindowStyleMask,
    NSWorkspace,
};
use objc2_core_foundation::{CFDictionary, CFString, CFRetained, CGFloat, CGPoint, CGRect, CGSize};
use objc2_core_graphics::{CGBitmapContextCreate, CGColor, CGColorSpace, CGContext, CGImage, CGImageAlphaInfo, CGMutablePath, CGPath};
use objc2_foundation::{NSArray, NSDictionary, NSError, NSNumber, NSPoint, NSRect, NSSize, NSString, NSValue};
use objc2_io_surface::{
    kIOSurfaceBytesPerElement, kIOSurfaceColorSpace, kIOSurfaceHeight, kIOSurfacePixelFormat, kIOSurfaceWidth, IOSurfaceLockOptions, IOSurfaceRef,
};
use objc2_quartz_core::{
    kCAAnimationDiscrete, kCAFillModeBoth, CACurrentMediaTime, CAEdgeAntialiasingMask, CAKeyframeAnimation, CALayer, CAMediaTiming, CATransaction,
    CATransform3D, CATransform3DIdentity, NSValueCATransform3DAdditions,
};
use objc2_web_kit::{WKContentWorld, WKWebView};
use std::cell::RefCell;
use std::sync::mpsc::channel;
use std::time::{Duration, Instant};
use tauri::{Manager, WebviewWindow};

/// 切成幾條；每條十幾點寬，邊緣看起來就是一條曲線
const STRIPS: usize = 96;
/// 每秒算幾格，比螢幕密，播的時候才不會忽快忽慢
const RATE: f64 = 240.0;
/// 系統視窗的影子
const SHADE: (CGFloat, CGFloat, f32) = (22.0, 16.0, 0.42);
/// 動之前留一格，讓視窗的藏與現先生效
const LATE: f64 = 0.016;
const MARGIN: f64 = 70.0;

define_class!(
    /// 透明的台子。系統會把視窗推到選單列下面，這裡不讓它推，才對得準
    #[unsafe(super(NSWindow))]
    #[thread_kind = MainThreadOnly]
    #[name = "PourWindow"]
    struct Stage;

    impl Stage {
        #[unsafe(method(constrainFrameRect:toScreen:))]
        fn constrain(&self, frame: NSRect, _screen: Option<&NSScreen>) -> NSRect {
            frame
        }
        #[unsafe(method(canBecomeKeyWindow))]
        fn key(&self) -> bool {
            false
        }
    }
);

struct Pour {
    window: Retained<Stage>,
    strips: Vec<Retained<CALayer>>,
    /// 影子，與緊貼著輪廓的一圈深色
    shade: Retained<CALayer>,
    rim: Retained<CALayer>,
    /// 圓的視窗還沒畫好之前，先站在那裡的圓
    dot: Retained<CALayer>,
    flow: Flow,
    stage: Rect,
    size: (f64, f64),
    radius: f64,
    /// 那一圈有多深
    ring: f32,
    /// 從哪裡開始、什麼時候開始、是不是往圓裡走
    from: f64,
    since: f64,
    inward: bool,
}

thread_local! {
    static SHOT: RefCell<Option<CFRetained<IOSurfaceRef>>> = const { RefCell::new(None) };
    static STAGE: RefCell<Option<Retained<Stage>>> = const { RefCell::new(None) };
    static POUR: RefCell<Option<Pour>> = const { RefCell::new(None) };
}

/// 系統設定了減少動態效果就不動；視窗在別的桌面時也不動，系統自己會換過去
pub fn able(main: &WebviewWindow) -> bool {
    on_main(main, |w, _| (!w.isVisible() || w.isOnActiveSpace()) && !NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceMotion()).unwrap_or(false)
}

fn dark(w: &NSWindow) -> bool {
    w.effectiveAppearance().name().to_string().contains("Dark")
}

/// 視窗的圓角；macOS 26 起比較大
fn corner() -> f64 {
    if objc2::available!(macos = 26.0) { 16.0 } else { 10.0 }
}

/// 拍下視窗現在的樣子。只問自己的網頁，不需要螢幕錄製的權限；拍不到就回傳 false
fn shoot(main: &WebviewWindow) -> bool {
    let (send, wait) = channel();
    let app = main.clone();
    let asked = main.with_webview(move |view| {
        let _mtm = MainThreadMarker::new().expect("主執行緒");
        // SAFETY: 這裡是主執行緒，網頁還在
        let view: &WKWebView = unsafe { &*view.inner().cast::<WKWebView>() };
        let done = RcBlock::new(move |image: *mut NSImage, _: *mut NSError| {
            // SAFETY: 系統給的圖，或是空的
            let ok = unsafe { image.as_ref() }.is_some_and(|image| {
                let made = app.ns_window().ok().and_then(|w| compose(unsafe { &*w.cast::<NSWindow>() }, image));
                let ok = made.is_some();
                SHOT.with(|s| *s.borrow_mut() = made);
                ok
            });
            let _ = send.send(ok);
        });
        // SAFETY: 完成時在主執行緒叫回來
        unsafe { view.takeSnapshotWithConfiguration_completionHandler(None, &done) };
    });
    asked.is_ok() && wait.recv_timeout(Duration::from_millis(500)).unwrap_or(false)
}

/// 和系統共用的一塊畫布：畫好就能直接上螢幕，不必再抄一份
fn canvas(w: usize, h: usize, space: &CGColorSpace) -> Option<CFRetained<IOSurfaceRef>> {
    // SAFETY: 鍵都是系統的常數，字串在兩邊是同一種東西
    unsafe {
        let key = |k: &'static CFString| &*std::ptr::from_ref(k).cast::<NSString>();
        let number = |n: usize| NSNumber::new_usize(n);
        let keys = [key(kIOSurfaceWidth), key(kIOSurfaceHeight), key(kIOSurfaceBytesPerElement), key(kIOSurfacePixelFormat)];
        let all = NSDictionary::from_retained_objects(&keys, &[number(w), number(h), number(4), number(0x4247_5241)]);
        let made = IOSurfaceRef::new(&*Retained::as_ptr(&all).cast::<CFDictionary>())?;
        if let Some(space) = space.property_list() {
            made.set_value(kIOSurfaceColorSpace, &space);
        }
        Some(made)
    }
}

/// 等網頁把剛才的改變畫出來：從小紙放大、打開設置或 Daily 之後，拍到的才是新的樣子
fn settle(main: &WebviewWindow) {
    let (send, wait) = channel();
    let asked = main.with_webview(move |view| {
        let mtm = MainThreadMarker::new().expect("主執行緒");
        // SAFETY: 這裡是主執行緒，網頁還在
        let view: &WKWebView = unsafe { &*view.inner().cast::<WKWebView>() };
        let done = RcBlock::new(move |_: *mut AnyObject, _: *mut NSError| {
            let _ = send.send(());
        });
        // 小紙打開著時 .app 是 inert；放大後要等它換回完整的畫面
        let drawn = "const end = performance.now() + 200;
            const frame = () => new Promise((r) => { setTimeout(r, 60); requestAnimationFrame(r); });
            const small = () => document.querySelector('.app[inert]');
            if (small()) while (small() && performance.now() < end) await frame();
            await frame();";
        // SAFETY: 固定的一句，完成時在主執行緒叫回來
        unsafe { view.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(&NSString::from_str(drawn), None, None, &WKContentWorld::pageWorld(mtm), Some(&done)) };
    });
    if asked.is_ok() {
        let _ = wait.recv_timeout(Duration::from_millis(300));
    }
}

/// 網頁的樣子，加上圓角與紅黃綠三顆
fn compose(w: &NSWindow, image: &NSImage) -> Option<CFRetained<IOSurfaceRef>> {
    let size = w.frame().size;
    let k = w.backingScaleFactor();
    // SAFETY: 只讀圖，不給範圍與環境
    let shot = unsafe { image.CGImageForProposedRect_context_hints(std::ptr::null_mut(), None, None) }?;
    let space = CGImage::color_space(Some(&shot)).or_else(CGColorSpace::new_device_rgb)?;
    let (pw, ph) = ((size.width * k).round() as usize, (size.height * k).round() as usize);
    let paper = canvas(pw, ph, &space)?;
    // SAFETY: 畫的時候鎖著，畫完才放
    unsafe { paper.lock(IOSurfaceLockOptions(0), std::ptr::null_mut()) };
    // SAFETY: 大小與格式和畫布一致，畫布活得比它久
    let g = unsafe { CGBitmapContextCreate(paper.base_address().as_ptr(), pw, ph, 8, paper.bytes_per_row(), Some(&space), CGImageAlphaInfo::PremultipliedFirst.0 | 0x2000) }?;
    CGContext::clear_rect(Some(&g), CGRect::new(CGPoint::ZERO, CGSize::new(pw as f64, ph as f64)));
    let all = CGRect::new(CGPoint::ZERO, CGSize::new(pw as f64, ph as f64));
    let r = corner() * k;
    // SAFETY: 不帶變形
    let round = unsafe { CGPath::with_rounded_rect(all, r, r, std::ptr::null()) };
    CGContext::add_path(Some(&g), Some(&round));
    CGContext::clip(Some(&g));
    CGContext::draw_image(Some(&g), all, Some(&shot));
    // 系統在視窗內緣畫的一圈亮邊：深色時四周一樣，淺色時上緣最亮
    let night = dark(w);
    CGContext::add_path(Some(&g), Some(&round));
    CGContext::set_rgb_stroke_color(Some(&g), 1.0, 1.0, 1.0, if night { 0.18 } else { 0.1 });
    CGContext::set_line_width(Some(&g), if night { 4.0 } else { 2.0 });
    CGContext::stroke_path(Some(&g));
    if !night {
        for (y, a) in [(1.0, 0.5), (2.0, 0.24)] {
            CGContext::set_rgb_fill_color(Some(&g), 1.0, 1.0, 1.0, a);
            CGContext::fill_rect(Some(&g), CGRect::new(CGPoint::new(r, ph as f64 - y), CGSize::new(pw as f64 - 2.0 * r, 1.0)));
        }
    }
    CGContext::scale_ctm(Some(&g), k, k);
    let buttons: Vec<_> = [NSWindowButton::CloseButton, NSWindowButton::MiniaturizeButton, NSWindowButton::ZoomButton]
        .into_iter()
        .filter_map(|b| w.standardWindowButton(b))
        .filter(|b| !b.isHidden())
        .collect();
    let paint = NSGraphicsContext::graphicsContextWithCGContext_flipped(&g, false);
    NSGraphicsContext::saveGraphicsState_class();
    NSGraphicsContext::setCurrentContext(Some(&paint));
    for b in buttons {
        let area = b.bounds();
        let Some(rep) = b.bitmapImageRepForCachingDisplayInRect(area) else { continue };
        b.cacheDisplayInRect_toBitmapImageRep(area, &rep);
        // SAFETY: 不帶提示。疊上去，不要把圓外面的角落挖掉
        unsafe { rep.drawInRect_fromRect_operation_fraction_respectFlipped_hints(b.convertRect_toView(area, None), NSRect::ZERO, NSCompositingOperation::SourceOver, 1.0, false, None) };
    }
    NSGraphicsContext::restoreGraphicsState_class();
    CGContext::flush(Some(&g));
    drop((paint, g));
    // SAFETY: 和上面的鎖成對
    unsafe { paper.unlock(IOSurfaceLockOptions(0), std::ptr::null_mut()) };
    Some(paper)
}

/// 把一條長方形（沿著流 len、橫切 wide）貼到兩條邊之間：邊上的位置與兩側。相鄰的兩條共用一條邊，所以沒有縫
fn warp(len: f64, wide: f64, a: (f64, f64, f64), b: (f64, f64, f64), upright: bool) -> CATransform3D {
    let k = (a.2 - a.1) / (b.2 - b.1).max(0.01);
    let g = (k - 1.0) / len;
    let along = (b.0.max(a.0 + 0.001) * k - a.0) / len;
    let lean = (b.1 * k - a.1) / len;
    let across = (a.2 - a.1) / wide;
    // SAFETY: 常數
    let one = unsafe { CATransform3DIdentity };
    if upright {
        CATransform3D { m22: along, m21: lean, m11: across, m42: a.0, m41: a.1, m24: g, ..one }
    } else {
        CATransform3D { m11: along, m12: lean, m22: across, m41: a.0, m42: a.1, m14: g, ..one }
    }
}

impl Pour {
    fn local(&self, p: Point) -> Point {
        (p.0 - self.stage.x, self.stage.h - (p.1 - self.stage.y))
    }
    /// 第 i 條這時的樣子；直著流時從下往上數
    fn strip(&self, i: usize, q: f64) -> CATransform3D {
        let n = STRIPS as f64;
        let edge = |j: usize| {
            let part = j as f64 / n;
            // 系統的 y 往上，所以直著流時第一條在最下面
            let along = if self.flow.upright { 1.0 - part } else { part };
            let (at, a, b) = self.flow.cut(if self.flow.forward() { along } else { 1.0 - along }, q);
            if self.flow.upright {
                (self.local((0.0, at)).1, self.local((a, 0.0)).0, self.local((b, 0.0)).0)
            } else {
                (self.local((at, 0.0)).0, self.local((0.0, b)).1, self.local((0.0, a)).1)
            }
        };
        let (w, h) = self.size;
        if self.flow.upright { warp(h / n, w, edge(i), edge(i + 1), true) } else { warp(w / n, h, edge(i), edge(i + 1), false) }
    }
    /// 整個輪廓，給影子用
    fn outline(&self, q: f64) -> CFRetained<CGPath> {
        let (w, h) = self.size;
        let r = self.radius.min(w / 2.0).min(h / 2.0);
        let path = CGMutablePath::new();
        let mut first = true;
        let mut to = |x: f64, y: f64| {
            let (u, v) = (x / w, y / h);
            let (along, across) = if self.flow.upright { (v, u) } else { (u, v) };
            let p = self.local(self.flow.point(if self.flow.forward() { along } else { 1.0 - along }, across, q));
            // SAFETY: 不帶變形
            unsafe {
                if first {
                    CGMutablePath::move_to_point(Some(&path), std::ptr::null(), p.0, p.1);
                } else {
                    CGMutablePath::add_line_to_point(Some(&path), std::ptr::null(), p.0, p.1);
                }
            }
            first = false;
        };
        // 四個角，與角之間的直邊
        let corners = [(w - r, r, -90.0), (w - r, h - r, 0.0), (r, h - r, 90.0), (r, r, 180.0f64)];
        for (i, (cx, cy, from)) in corners.into_iter().enumerate() {
            let on = |k: usize| {
                let a = (from + 90.0 * k as f64 / 6.0).to_radians();
                (cx + r * a.cos(), cy + r * a.sin())
            };
            for k in 0..=6 {
                to(on(k).0, on(k).1);
            }
            let (nx, ny, nf) = corners[(i + 1) % 4];
            let a = nf.to_radians();
            let (from, end) = (on(6), (nx + r * a.cos(), ny + r * a.sin()));
            for k in 1..40 {
                let t = f64::from(k) / 40.0;
                to(from.0 + (end.0 - from.0) * t, from.1 + (end.1 - from.1) * t);
            }
        }
        CGMutablePath::close_subpath(Some(&path));
        CFRetained::from(&*path as &CGPath)
    }
    fn lift(&self, q: f64) -> f64 {
        let least = |q| {
            let ((a, l, r), (b, ..)) = (self.flow.cut(0.0, q), self.flow.cut(1.0, q));
            (r - l).min((a - b).abs() + 24.0)
        };
        (least(q) / least(0.0).min(320.0)).clamp(0.12, 1.0)
    }
    /// 新的動畫接手的那一刻，現在這個走到哪裡
    fn next(&self) -> f64 {
        let t = (CACurrentMediaTime() + LATE - self.since).max(0.0);
        if self.inward { flow::sink(self.from, t) } else { flow::rise(self.from, t) }
    }
    fn long(&self) -> f64 {
        if self.inward { flow::sink_time(self.from) } else { flow::rise_time(self.from) }
    }
    /// 每一格都先算好，交給系統播。回傳要多久
    fn play(&mut self, inward: bool, from: f64) -> f64 {
        (self.inward, self.from, self.since) = (inward, from, CACurrentMediaTime() + LATE);
        let long = self.long();
        let steps = ((long * RATE).ceil() as usize).max(1);
        let q = |k: usize| {
            let t = long * k as f64 / steps as f64;
            if inward { flow::sink(from, t) } else { flow::rise(from, t) }
        };
        for (i, layer) in self.strips.iter().enumerate() {
            // SAFETY: 只是包起來
            let values: Vec<_> = (0..=steps).map(|k| unsafe { NSValue::valueWithCATransform3D(self.strip(i, q(k))) }).collect();
            let a = moving("transform", self.since, long);
            // SAFETY: 值的型別和屬性一致
            unsafe {
                a.setCalculationMode(kCAAnimationDiscrete);
                a.setValues(Some(&NSArray::from_retained_slice(&values).cast_unchecked()));
            }
            layer.addAnimation_forKey(&a, Some(&NSString::from_str("flow")));
        }
        let a = moving("shadowPath", self.since, long);
        let paths: Vec<_> = (0..=steps).map(|k| self.outline(q(k))).collect();
        let list: Vec<&AnyObject> = paths.iter().map(|p| (&**p).as_ref()).collect();
        // SAFETY: 同上
        unsafe {
            a.setCalculationMode(kCAAnimationDiscrete);
            a.setValues(Some(&NSArray::from_slice(&list)));
        }
        self.shade.addAnimation_forKey(&a, Some(&NSString::from_str("flow")));
        self.rim.addAnimation_forKey(&a, Some(&NSString::from_str("flow")));
        // 越小影子越貼近
        let lift: Vec<_> = (0..=steps).map(|k| self.lift(q(k))).collect();
        for (key, to) in [("shadowRadius", SHADE.0), ("shadowOffset.height", -SHADE.1)] {
            let a = moving(key, self.since, long);
            let values: Vec<_> = lift.iter().map(|v| NSNumber::new_f64(v * to)).collect();
            // SAFETY: 同上
            unsafe { a.setValues(Some(&NSArray::from_retained_slice(&values).cast_unchecked())) };
            self.shade.addAnimation_forKey(&a, Some(&NSString::from_str(key)));
        }
        self.shade.setShadowOpacity(SHADE.2);
        self.rim.setShadowOpacity(self.ring);
        if !inward && !self.dot.isHidden() {
            // 還沒換手就折返：替身留到視窗離開它，再縮掉
            self.dot.addAnimation_forKey(&scaling(self.since + long * 0.6, long * 0.4, |t| 1.0 - t * t), Some(&NSString::from_str("sprout")));
        }
        LATE + long
    }
}

fn moving(key: &str, since: f64, long: f64) -> Retained<CAKeyframeAnimation> {
    let a = CAKeyframeAnimation::animationWithKeyPath(Some(&NSString::from_str(key)));
    a.setBeginTime(since);
    a.setDuration(long);
    // SAFETY: 常數
    a.setFillMode(unsafe { kCAFillModeBoth });
    a.setRemovedOnCompletion(false);
    a
}

/// 空的台子；開一次就留著，下次才快
fn empty(mtm: MainThreadMarker) -> Retained<Stage> {
    // SAFETY: 一般的視窗，由我們自己留著
    let window: Retained<Stage> = unsafe {
        let window: Retained<Stage> = msg_send![
            Stage::alloc(mtm),
            initWithContentRect: NSRect::new(NSPoint::ZERO, NSSize::new(100.0, 100.0)),
            styleMask: NSWindowStyleMask::Borderless,
            backing: NSBackingStoreType::Buffered,
            defer: false
        ];
        window.setReleasedWhenClosed(false);
        window
    };
    window.setOpaque(false);
    window.setBackgroundColor(Some(&NSColor::clearColor()));
    window.setHasShadow(false);
    window.setIgnoresMouseEvents(true);
    window.setAnimationBehavior(NSWindowAnimationBehavior::None);
    // 在一般視窗上面，在圓（浮動的那一層）下面
    window.setLevel(2);
    window.setCollectionBehavior(NSWindowCollectionBehavior::CanJoinAllSpaces | NSWindowCollectionBehavior::Transient | NSWindowCollectionBehavior::IgnoresCycle | NSWindowCollectionBehavior::FullScreenAuxiliary);
    window
}

/// 搭好台子：和視窗一模一樣地疊在它上面（q = 0），或整個藏在圓後面（q = 1）
fn stage(w: &NSWindow, mtm: MainThreadMarker, image: &IOSurfaceRef, spot: Point, r: f64, q: f64) -> Pour {
    let win = flip(w.frame(), top(mtm));
    let (x, y) = ((win.x - MARGIN).min(spot.0 - 60.0).floor(), (win.y - MARGIN).min(spot.1 - 60.0).floor());
    let (right, bottom) = ((win.x + win.w + MARGIN).max(spot.0 + 60.0).ceil(), (win.y + win.h + MARGIN).max(spot.1 + 60.0).ceil());
    let area = Rect { x, y, w: right - x, h: bottom - y };
    let frame = NSRect::new(NSPoint::new(area.x, top(mtm) - area.y - area.h), NSSize::new(area.w, area.h));
    let window = STAGE.with(|o| o.borrow_mut().get_or_insert_with(|| empty(mtm)).clone());
    window.setFrame_display(frame, false);
    let root = CALayer::new();
    let view = NSView::initWithFrame(NSView::alloc(mtm), NSRect::new(NSPoint::ZERO, frame.size));
    view.setLayer(Some(&root));
    view.setWantsLayer(true);
    window.setContentView(Some(&view));

    let dark = dark(w);
    let shade = CALayer::new();
    shade.setShadowColor(Some(&CGColor::new_generic_gray(0.0, 1.0)));
    shade.setShadowRadius(SHADE.0);
    shade.setShadowOffset(CGSize::new(0.0, -SHADE.1));
    shade.setShadowOpacity(0.0);
    root.addSublayer(&shade);
    let rim = CALayer::new();
    rim.setShadowColor(Some(&CGColor::new_generic_gray(0.0, 1.0)));
    rim.setShadowRadius(0.4);
    rim.setShadowOffset(CGSize::ZERO);
    rim.setShadowOpacity(0.0);
    root.addSublayer(&rim);

    let flow = Flow::new(win, spot, r);
    let n = STRIPS as f64;
    let strips = (0..STRIPS)
        .map(|i| {
            let l = CALayer::new();
            l.setAnchorPoint(CGPoint::ZERO);
            let (size, part) = if flow.upright {
                (CGSize::new(win.w, win.h / n), CGRect::new(CGPoint::new(0.0, i as f64 / n), CGSize::new(1.0, 1.0 / n)))
            } else {
                (CGSize::new(win.w / n, win.h), CGRect::new(CGPoint::new(i as f64 / n, 0.0), CGSize::new(1.0 / n, 1.0)))
            };
            l.setBounds(CGRect::new(CGPoint::ZERO, size));
            l.setContentsRect(part);
            // SAFETY: 畫布是可以放的內容
            unsafe {
                l.setContents(Some(image.as_ref()));
            }
            // 條與條之間不能柔化，不然會有縫；只柔化外緣
            l.setAllowsEdgeAntialiasing(true);
            l.setEdgeAntialiasingMask(if flow.upright {
                CAEdgeAntialiasingMask::LayerLeftEdge | CAEdgeAntialiasingMask::LayerRightEdge
            } else {
                CAEdgeAntialiasingMask::LayerTopEdge | CAEdgeAntialiasingMask::LayerBottomEdge
            });
            root.addSublayer(&l);
            l
        })
        .collect();

    // 和 orb.ts 畫的圓同一個大小、顏色與影子
    let dot = CALayer::new();
    let (red, green, blue) = if dark { (58.0, 59.0, 53.0) } else { (252.0, 251.0, 247.0) };
    dot.setBounds(CGRect::new(CGPoint::ZERO, CGSize::new(48.0, 48.0)));
    dot.setCornerRadius(24.0);
    dot.setBackgroundColor(Some(&CGColor::new_srgb(red / 255.0, green / 255.0, blue / 255.0, 1.0)));
    dot.setShadowColor(Some(&CGColor::new_generic_gray(0.0, 1.0)));
    dot.setShadowOpacity(0.26);
    dot.setShadowRadius(2.5);
    dot.setShadowOffset(CGSize::new(0.0, -1.5));
    dot.setHidden(true);
    root.addSublayer(&dot);

    let p = Pour { window, strips, shade, rim, dot, flow, stage: area, size: (win.w, win.h), radius: corner(), ring: if dark { 1.0 } else { 0.6 }, from: q, since: f64::MAX, inward: q > 0.5 };
    let at = p.local(spot);
    p.dot.setPosition(CGPoint::new(at.0, at.1));
    for (i, l) in p.strips.iter().enumerate() {
        l.setTransform(p.strip(i, q));
    }
    let edge = p.outline(q);
    p.shade.setShadowPath(Some(&edge));
    p.rim.setShadowPath(Some(&edge));
    p
}

fn scaling(since: f64, long: f64, f: impl Fn(f64) -> f64) -> Retained<CAKeyframeAnimation> {
    let a = moving("transform.scale", since, long);
    let values: Vec<_> = (0..=20).map(|k| NSNumber::new_f64(f(f64::from(k) / 20.0))).collect();
    // SAFETY: 值的型別和屬性一致
    unsafe { a.setValues(Some(&NSArray::from_retained_slice(&values).cast_unchecked())) };
    a
}
/// 圓的視窗還沒來：先有一顆同樣的圓從無到有長出來
fn sprout(dot: &CALayer) {
    dot.setHidden(false);
    dot.addAnimation_forKey(&scaling(CACurrentMediaTime(), 0.2, |t| 1.0 - (1.0 - t).powi(3)), Some(&NSString::from_str("sprout")));
}

/// 不要隱含的動畫，一次送出去
fn at_once<T>(f: impl FnOnce() -> T) -> T {
    CATransaction::begin();
    CATransaction::setDisableActions(true);
    let out = f();
    CATransaction::commit();
    out
}

/// 等畫面真的換過：至少一格
fn drawn() {
    std::thread::sleep(Duration::from_millis(17));
}

/// 是不是正在流
pub fn flowing(main: &WebviewWindow) -> bool {
    on_main(main, |_, _| POUR.with(|p| p.borrow().is_some())).unwrap_or(false)
}

/// 流進圓裡，真的視窗藏起來。sprout：圓的視窗還沒開。回傳什麼時候會全部進去；None 是做不到，什麼都沒動
pub fn sink(main: &WebviewWindow, spot: Point, r: f64, new: bool) -> Option<Instant> {
    if !flowing(main) {
        if !shoot(main) {
            return None;
        }
        on_main(main, move |w, mtm| {
            let image = SHOT.with(|s| s.borrow_mut().take())?;
            at_once(|| {
                let p = stage(w, mtm, &image, spot, r, 0.0);
                p.window.orderFrontRegardless();
                POUR.with(|o| *o.borrow_mut() = Some(p));
            });
            Some(())
        })
        .ok()??;
        drawn();
    }
    let long = on_main(main, move |w, _| {
        // 台子和它一模一樣，先藏起來再動，底下才不會露出來
        w.setAnimationBehavior(NSWindowAnimationBehavior::None);
        w.orderOut(None);
        w.setAlphaValue(1.0);
        at_once(|| {
            POUR.with(|o| {
                let mut o = o.borrow_mut();
                let p = o.as_mut()?;
                let q = if p.since == f64::MAX { 0.0 } else { p.next() };
                if new {
                    sprout(&p.dot);
                }
                Some(p.play(true, q))
            })
        })
    });
    long.ok()?.map(|s| Instant::now() + Duration::from_secs_f64(s))
}

/// 真的視窗先透明地回到原位：字已經可以打，畫面還沒看得到
pub fn veil(main: &WebviewWindow) -> tauri::Result<()> {
    on_main(main, |w, _| {
        w.setAnimationBehavior(NSWindowAnimationBehavior::None);
        w.setAlphaValue(0.0);
    })
}

/// 從圓裡流出來。要先叫過 `veil` 並且打開視窗
pub fn rise(main: &WebviewWindow, spot: Point, r: f64) -> Option<Instant> {
    if !on_main(main, |w, _| w.isOnActiveSpace()).unwrap_or(false) {
        return None;
    }
    if !flowing(main) {
        settle(main);
        if !shoot(main) {
            return None;
        }
        on_main(main, move |w, mtm| {
            let image = SHOT.with(|s| s.borrow_mut().take())?;
            at_once(|| {
                let p = stage(w, mtm, &image, spot, r, 1.0);
                p.window.orderFrontRegardless();
                POUR.with(|o| *o.borrow_mut() = Some(p));
            });
            Some(())
        })
        .ok()??;
    }
    on_main(main, |_, _| {
        at_once(|| {
            POUR.with(|o| {
                let mut o = o.borrow_mut();
                let p = o.as_mut()?;
                let q = if p.since == f64::MAX { 1.0 } else { p.next() };
                Some(p.play(false, q))
            })
        })
    })
    .ok()?
    .map(|s| Instant::now() + Duration::from_secs_f64(s))
}

/// 真的視窗現身，等它畫好才把台子收走
pub fn reveal(main: &WebviewWindow) {
    let _ = on_main(main, |w, _| {
        at_once(|| POUR.with(|o| o.borrow().iter().for_each(|p| (p.shade.setShadowOpacity(0.0), p.rim.setShadowOpacity(0.0)).0)));
        w.setAlphaValue(1.0);
    });
    drawn();
    clear(main);
}

/// 圓自己的視窗已經畫好：替身退場
pub fn relieve(main: &WebviewWindow) {
    let _ = on_main(main, |_, _| at_once(|| POUR.with(|o| o.borrow().iter().for_each(|p| p.dot.setHidden(true)))));
}

pub fn clear(main: &WebviewWindow) {
    let _ = on_main(main, |_, _| {
        if let Some(p) = POUR.with(|o| o.borrow_mut().take()) {
            p.window.orderOut(None);
            p.window.setContentView(None);
        }
    });
}

/// 黃色按鈕、⌘M、按兩下標題列：系統要縮小主視窗時都走關掉的那條路，不進 Dock
pub fn catch_minimize(main: &WebviewWindow) -> tauri::Result<()> {
    use objc2::ffi::class_addMethod;
    use objc2::runtime::Sel;
    static APP: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();
    let _ = APP.set(main.app_handle().clone());
    extern "C-unwind" fn small(_: &AnyObject, _: Sel, _: *mut AnyObject) {
        if let Some(main) = APP.get().and_then(|a| a.get_webview_window("main")) {
            let _ = main.close();
        }
    }
    on_main(main, |w, _| {
        STAGE.with(|o| *o.borrow_mut() = Some(empty(MainThreadMarker::from(w))));
        let own = AnyObject::class(w);
        // SAFETY: 型別和 miniaturize: 一致；加在視窗自己的類別上，只蓋過系統的，不改系統
        unsafe {
            class_addMethod(
                std::ptr::from_ref(own).cast_mut(),
                sel!(miniaturize:),
                std::mem::transmute::<extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject), objc2::runtime::Imp>(small),
                c"v@:@".as_ptr(),
            );
        }
    })
}
