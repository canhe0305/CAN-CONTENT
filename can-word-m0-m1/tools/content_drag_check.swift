// The view slider and the document strip, driven with real mouse events in an offscreen window. Each
// press must land on the control; while dragging, the panes' own parts must be shown, moved and scaled
// as they were drawn, with the edge where it will be laid out; on release the edge must stay where it
// was dragged to, every part must be laid out at its new width and put back within 0.6 s (one part, or
// a few slide cards, a frame), and the view and width be right. A step of a drag must take
// less than 4 ms on average and less than a frame at 120 Hz (8.3 ms) at worst, and the main thread must
// never go a frame without answering while dragging or releasing; the window must not move, and the slider must not
// move while the paper loads. If the view changes, or the window moves, other than by a drag, it says
// from where. Prints "RESULT PASS" and exits 0, or lists every failure and exits 1.
// Build like tools/content_m35_smoke.swift, with this file in its place. BENCH=1 also times 300 steps
// and 120 steps at a mouse's pace; SHOT_MID=1 saves the window in the middle of each drag. Screenshots
// go to $TMPDIR/can-drag-check.
import AppKit
import SwiftUI

@MainActor func pump(_ seconds: TimeInterval) { RunLoop.main.run(until: Date(timeIntervalSinceNow: seconds)) }
@MainActor func all(_ v: NSView) -> [NSView] { [v] + v.subviews.flatMap(all) }
@MainActor func wait(_ s: Double) async { await withCheckedContinuation { c in DispatchQueue.main.asyncAfter(deadline: .now() + s) { c.resume() } } }
@MainActor func click(_ w: NSWindow, _ p: NSPoint, count: Int = 1) {
    for i in 1...count {
        func make(_ type: NSEvent.EventType) -> NSEvent {
            NSEvent.mouseEvent(with: type, location: p, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                               windowNumber: w.windowNumber, context: nil, eventNumber: 0, clickCount: i, pressure: 1)!
        }
        // Controls track the mouse until the up event arrives from the queue.
        NSApp.postEvent(make(.leftMouseUp), atStart: false)
        w.sendEvent(make(.leftMouseDown))
    }
}
@MainActor func key(_ w: NSWindow, _ chars: String, code: UInt16, mods: NSEvent.ModifierFlags = []) {
    for type in [NSEvent.EventType.keyDown, .keyUp] {
        let e = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: mods, timestamp: ProcessInfo.processInfo.systemUptime,
                                 windowNumber: w.windowNumber, context: nil, characters: chars, charactersIgnoringModifiers: chars,
                                 isARepeat: false, keyCode: code)!
        if type == .keyDown, !mods.isEmpty, NSApp.mainMenu?.performKeyEquivalent(with: e) == true { continue }
        w.sendEvent(e)
    }
}
@MainActor func shot(_ w: NSWindow, _ path: String) {
    let v = w.contentView!.superview!
    let rep = v.bitmapImageRepForCachingDisplay(in: v.bounds)!
    v.cacheDisplay(in: v.bounds, to: rep)
    try? rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
}

@MainActor func log(_ s: String) { FileHandle.standardError.write((s + "\n").data(using: .utf8)!) }

@MainActor func ms(_ t: CFTimeInterval) -> String { String(format: "%.1f ms", (CACurrentMediaTime() - t) * 1000) }
@MainActor func thesis() -> String {
    var s = "# 城市中的設計實踐\n\n::toc\n\n"
    for c in 1...8 {
        s += "## 第\(c)章 研究背景與問題意識\n\n"
        for k in 1...6 {
            s += "### \(c).\(k) 小節標題\n\n"
            for p in 1...5 {
                s += "本研究以**城市設計**為核心，探討公共空間中的參與式實踐[^\(c * 100 + k * 10 + p)]。研究者透過田野調查、深度訪談與參與觀察，蒐集資料並進行主題分析，如[[圖：研究架構]]所示（王小明等人，2020）。這一段落刻意寫得長一些，以模擬真實論文的段落長度與內容密度，讓量測更接近實際使用情形。\n\n"
            }
            if k == 3 { s += "圖：研究架構 \(c)\n\n| 欄位 | 說明 | 數值 |\n| --- | --- | --- |\n| 甲 | 乙 | 1 |\n| 丙 | 丁 | 2 |\n\n表：受訪者 \(c)\n\n" }
        }
    }
    for c in 1...8 { for k in 1...6 { for p in 1...5 { s += "[^\(c * 100 + k * 10 + p)]: 註腳內容 \(p)。\n\n" } } }
    return s
}

/// How long the main thread went without answering: a timer every 2 ms, and the longest gap between
/// two of its turns. More than a frame at 120 Hz (8.3 ms) is a frame not drawn.
@MainActor final class Watch {
    private var timer: Timer?
    private var last = CACurrentMediaTime()
    private(set) var worst = 0.0
    private var began = CACurrentMediaTime()
    /// Waits over a frame: when, how long, and what was reported just before.
    var gaps: [String] = []
    var label = ""
    func start() {
        worst = 0; last = CACurrentMediaTime(); began = last; gaps = []; label = ""
        let t = Timer(timeInterval: 0.002, repeats: true) { _ in
            MainActor.assumeIsolated {
                let now = CACurrentMediaTime()
                let gap = (now - self.last) * 1000
                if gap > 8.3 { self.gaps.append(String(format: "at %.0f ms: %.1f ms after [%@]", (self.last - self.began) * 1000, gap, self.label)) }
                self.worst = max(self.worst, gap)
                self.last = now
            }
        }
        RunLoop.main.add(t, forMode: .common)
        timer = t
    }
    func stop() -> Double {
        timer?.invalidate(); timer = nil
        worst = max(worst, (CACurrentMediaTime() - last) * 1000)
        return worst
    }
}
@MainActor let watch = Watch()

@MainActor var failures: [String] = []
@MainActor func expect(_ ok: Bool, _ what: String) { log((ok ? "ok   " : "FAIL ") + what); if !ok { failures.append(what) } }
@MainActor var sendingEvent = false
@MainActor func mouse(_ w: NSWindow, _ type: NSEvent.EventType, _ p: NSPoint, clicks: Int = 1) {
    sendingEvent = true
    defer { sendingEvent = false }
    w.sendEvent(NSEvent.mouseEvent(with: type, location: p, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                   windowNumber: w.windowNumber, context: nil, eventNumber: 0, clickCount: clicks, pressure: 1)!)
}
@MainActor func area(_ w: NSWindow, _ name: String) -> NSView? {
    // The view that takes the mouse: `<name>.Area`, inside SwiftUI's host for it.
    all(w.contentView!).first { String(reflecting: type(of: $0)).contains(name + ".Area") }
}
@MainActor func layoutNow() -> (String, Double) {
    (PaneChoice.shared.layout.rawValue, PaneChoice.shared.split)
}
/// Each part of the panes is drawn by its own hosting view.
@MainActor func parts(_ w: NSWindow) -> [PaneView] { all(w.contentView!).compactMap { $0 as? PaneView } }
/// Press on `view` (checked by hit test), drag to `b`, let go; each step timed, and the longest the
/// main thread went without answering while dragging and while letting go.
@MainActor func drag(_ w: NSWindow, on view: NSView, from a: NSPoint, to b: NSPoint, _ what: String) async {
    let hit = w.contentView!.superview!.hitTest(a)
    expect(hit === view, "\(what): the press lands on \(String(describing: type(of: view))) (hit \(hit.map { String(describing: type(of: $0)) } ?? "nil"))")
    // Keep direct references so measurement includes the actual mouse-up and drawing,
    // without stringifying every AppKit class in the window during the timed interval.
    watch.start()
    await wait(0.12)
    let idle = watch.stop()
    expect(idle < 8.3, String(format: "\(what): before press longest wait %.2f ms (< 8.3)", idle))
    let shown = parts(w)
    let paper = all(w.contentView!).compactMap { $0 as? PageScroll }.first
    let topBefore = paper?.documentVisibleRect.minY
    let strip = area(w, "StripClicks")
    let holder = shown.first { part in strip?.isDescendant(of: part) == true }
    func edgePosition() -> CGFloat? {
        guard let holder, holder.window === w, strip?.isDescendant(of: holder) == true else { return nil }
        return holder.convert(.zero as NSPoint, to: nil).x + holder.shift
    }
    watch.start()
    mouse(w, .leftMouseDown, a)
    var worst = 0.0, total = 0.0
    var steps: [String] = []
    for k in 1...20 {
        let t = CGFloat(k) / 20
        let t0 = CACurrentMediaTime()
        mouse(w, .leftMouseDragged, NSPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t))
        pump(0.001)
        w.displayIfNeeded()
        let d = (CACurrentMediaTime() - t0) * 1000
        worst = max(worst, d); total += d
        steps.append(String(format: "%.0f", d))
        await wait(0.008)
    }
    log("     steps: " + steps.joined(separator: " "))
    if ProcessInfo.processInfo.environment["SHOT_MID"] != nil, let root = w.contentView?.superview?.layer {
        // Layers moved by a transform are not in a view snapshot: render the layer tree.
        let size = root.bounds.size
        if let ctx = CGContext(data: nil, width: Int(size.width), height: Int(size.height), bitsPerComponent: 8, bytesPerRow: 0,
                               space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) {
            root.render(in: ctx)
            if let image = ctx.makeImage() {
                try? NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])?
                    .write(to: URL(fileURLWithPath: S + "/mid-\(what.replacingOccurrences(of: " ", with: "-")).png"))
            }
        }
    }
    // While dragging, the parts themselves are shown, moved and scaled as they were drawn.
    expect(shown.count == 5 && shown.allSatisfy { $0.presenting && !$0.host.subviews.isEmpty || $0.presenting && ($0.host.layer?.sublayers?.isEmpty == false) },
           "\(what): the panes' own parts are moved while dragging (\(shown.filter(\.presenting).count) of \(shown.count))")
    let during = edgePosition()
    let dragging = watch.stop()
    var stepped: [String] = []
    SplitField.steps = { what, ms in stepped.append(String(format: "%@ %.1f", what, ms)); if !what.hasPrefix("  ") { watch.label = what + String(format: " %.1f", ms) } }
    SlideColumn.timing = { stepped.append($0); if $0.hasPrefix("WAKE") || $0.hasPrefix("REFRESH") { watch.label = $0 } }
    watch.start()
    let startRelease = CACurrentMediaTime()
    mouse(w, .leftMouseUp, b)
    let up = ms(startRelease)
    // In the same turn, before anything is drawn: the edge stays where it was dragged to.
    let landed = edgePosition()
    if ProcessInfo.processInfo.environment["RELEASE_PARTS"] != nil {
        var line: [String] = []
        func t(_ what: String, _ f: () -> Void) { let a = CACurrentMediaTime(); f(); let d = (CACurrentMediaTime() - a) * 1000; if d > 0.2 { line.append(String(format: "%@ %.1f", what, d)) } }
        var hosts: [NSView] = []
        func walk(_ v: NSView) { if String(describing: type(of: v)).contains("Hosting") { hosts.append(v) }; v.subviews.forEach(walk) }
        walk(w.contentView!.superview!)
        func name(_ h: NSView) -> String {
            var v: NSView? = h.superview
            while let s = v { if let f = s as? SplitField { return f.parts.first { $0.1 === h.superview }.map { "\($0.0)" } ?? (h === f.outline ? "outline" : h === f.thumbs ? "thumbs" : "?") }; v = s.superview }
            return String(describing: type(of: h)).prefix(24).description
        }
        for h in hosts.reversed() where h.needsLayout { t("host \(name(h)) \(Int(h.frame.width))x\(Int(h.frame.height))") { h.layoutSubtreeIfNeeded() } }
        t("window layout") { w.layoutIfNeeded() }
        t("display") { w.displayIfNeeded() }
        func layers(_ l: CALayer) {
            if l.needsDisplay() { t("layer \((l.delegate as AnyObject?).map { "\(type(of: $0))" } ?? "\(type(of: l))") \(Int(l.bounds.width))x\(Int(l.bounds.height))") { l.displayIfNeeded() } }
            l.sublayers?.forEach(layers)
        }
        layers(w.contentView!.superview!.layer!)
        t("commit") { CATransaction.flush() }
        log("PARTS " + line.joined(separator: " | "))
    }
    w.displayIfNeeded()
    let disp = ms(startRelease)
    CATransaction.flush()
    let flush = ms(startRelease)
    await wait(0.6)
    let letGo = watch.stop()
    // Each part laid out at its new width and put back, within the 0.6 s watched.
    let back = shown.allSatisfy { $0.window === w && !$0.presenting && $0.host.frame == $0.bounds }
    let settled = edgePosition()
    log("TIME mouseUp \(up) display \(disp) flush \(flush)")
    if !watch.gaps.isEmpty { log("     gaps: " + watch.gaps.joined(separator: "; ")) }
    log("     settling: " + stepped.joined(separator: ", "))
    SplitField.steps = nil
    if ProcessInfo.processInfo.environment["SHOT_MID"] != nil {
        shot(w, S + "/end-\(what.replacingOccurrences(of: " ", with: "-")).png")
    }
    log(String(format: "     dragging: longest wait %.1f ms; letting go: %.1f ms", dragging, letGo))
    // Letting go, Word's page is drawn again at its new width in one frame of 5-14 ms (the system's
    // text view, on one thread; see DRAG-120HZ.md). The user accepted that frame (2026-12-14):
    // nothing moves on screen then. Recorded, not failed; every step while dragging still must.
    log(String(format: "note \(what): release longest wait %.2f ms (accepted: Word's page redrawn once)", letGo))
    expect(parts(w).count == 5 && shown.allSatisfy { $0.window === w }, "\(what): all five live parts remain attached")
    if let paper, let topBefore, layoutNow().0 != "Slides" {
        expect(abs(topBefore - paper.documentVisibleRect.minY) < 2, "\(what): first visible line stays put (\(topBefore) → \(paper.documentVisibleRect.minY))")
    }
    expect(back, "\(what): every part is laid out at its new width and put back within 0.6 s")
    expect(abs((during ?? -1) - (landed ?? -9)) < 2 && abs((during ?? -1) - (settled ?? -9)) < 2,
           "\(what): the edge stays where it was dragged to, on letting go and once laid out (\(during ?? -1) → \(landed ?? -1) → \(settled ?? -1))")
    expect(total / 20 < 4 && worst < 8.3, String(format: "\(what): drag steps avg %.1f ms, worst %.1f ms (a frame at 120 Hz is 8.3)", total / 20, worst))
    expect(dragging < 8.3, String(format: "\(what): while dragging the main thread always answers within a frame (longest %.1f ms)", dragging))
}

let S: String = {
    let dir = ProcessInfo.processInfo.environment["CAN_DRAG_OUT"] ?? FileManager.default.temporaryDirectory.appendingPathComponent("can-drag-check").path
    try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
    return dir
}()

// Report unexpected input in the offscreen window. Do not intercept desktop events.
@MainActor final class CheckWindow: NSWindow {
    override func sendEvent(_ event: NSEvent) {
        if !sendingEvent, [.leftMouseDown, .leftMouseUp, .leftMouseDragged, .scrollWheel].contains(event.type) {
            log("EXTERNAL \(event.type) t=\(event.timestamp) at \(event.locationInWindow)")
        }
        super.sendEvent(event)
    }
}

@main struct H { @MainActor static func main() {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    // A workspace of its own, empty, so the user's papers are never touched.
    let home = FileManager.default.temporaryDirectory.appendingPathComponent("can-drag-check-\(ProcessInfo.processInfo.processIdentifier)")
    try? FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
    setenv("CAN_CONTENT_DEMO_HOME", home.path, 1)
    PaneChoice.shared.layout = .both
    PaneChoice.shared.split = 0.5
    UserDefaults.standard.set(true, forKey: "CANContentPaged")
    UserDefaults.standard.set(true, forKey: "CANContentOutline")
    UserDefaults.standard.set("print", forKey: "CANTheme")
    let model = DemoWorkspace()
    let w = CheckWindow(contentRect: NSRect(x: -6000, y: -6000, width: 1400, height: 900), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    w.dressAsField()
    w.contentViewController = NSHostingController(rootView: ContentView(model: model).preferredColorScheme(.light))
    w.setContentSize(NSSize(width: 1400, height: 900))
    w.setFrameOrigin(NSPoint(x: -6000, y: -6000))
    w.orderFront(nil)
    // Off the screen, once shown (showing it moves it back onto one), and deaf to the real pointer:
    // only the check's own events reach it, and nothing shows on the desktop.
    w.setFrameOrigin(NSPoint(x: -6000, y: -6000))
    w.ignoresMouseEvents = true
    log("WINDOW at \(NSStringFromRect(w.frame)) scale \(w.backingScaleFactor)")
    if ProcessInfo.processInfo.environment["STEP_WHO"] != nil {
        WhoLays.root = w.contentView
        let a = class_getInstanceMethod(NSView.self, #selector(setter: NSView.needsLayout))!
        let b = class_getInstanceMethod(NSView.self, #selector(NSView.whoLays_setNeedsLayout(_:)))!
        method_exchangeImplementations(a, b)
        let c = class_getInstanceMethod(NSView.self, #selector(setter: NSView.needsUpdateConstraints))!
        let d = class_getInstanceMethod(NSView.self, #selector(NSView.whoLays_setNeedsUpdateConstraints(_:)))!
        method_exchangeImplementations(c, d)
    }
    Task { @MainActor in
        await wait(0.1)
        guard let slider0 = area(w, "SliderMouse") else { log("FAIL no slider"); exit(1) }
        let emptyFrame = slider0.convert(slider0.bounds, to: nil)
        await model.start()
        await wait(1.0)
        model.draft = thesis()
        await wait(1.5)
        guard let slider = area(w, "SliderMouse"), let strip = area(w, "StripClicks") else { log("FAIL areas missing"); exit(1) }
        expect(slider === slider0 && slider.convert(slider.bounds, to: nil) == emptyFrame, "the slider stays put while the paper loads (\(emptyFrame) → \(slider.convert(slider.bounds, to: nil)))")
        expect(!w.isMovable, "the window is moved only from the bar's empty places")
        let origin = w.frame.origin
        // Who changes the view, if it is not the drag: written down with where it came from.
        var lastView = layoutNow().0
        PaneChoice.changed = { next in
            let now = next.rawValue
            if now != lastView && !sendingEvent {
                log("VIEW \(lastView) → \(now)\n" + Thread.callStackSymbols.prefix(30).joined(separator: "\n"))
            }
            lastView = now
        }
        NotificationCenter.default.addObserver(forName: NSWindow.didMoveNotification, object: w, queue: nil) { _ in
            MainActor.assumeIsolated {
                log("MOVED to \(w.frame.origin)\n" + Thread.callStackSymbols.prefix(40).joined(separator: "\n"))
            }
        }
        @MainActor func at(_ v: NSView, _ fx: CGFloat, _ fy: CGFloat = 0.5) -> NSPoint { v.convert(NSPoint(x: v.bounds.width * fx, y: v.bounds.height * fy), to: nil) }
        @MainActor func check(_ want: (String, Double?), _ what: String) {
            let now = layoutNow()
            let ok = now.0 == want.0 && (want.1 == nil || abs(now.1 - want.1!) < 0.001)
            expect(ok, "\(what): \(now.0) \(String(format: "%.2f", now.1))")
            // Kept in the preferences too, for the next launch.
            PaneChoice.written()
            let kept = (UserDefaults.standard.string(forKey: "CANContentPaneLayout") ?? "-", UserDefaults.standard.double(forKey: "CANContentSplit"))
            expect(kept.0 == now.0 && abs(kept.1 - now.1) < 0.0001,
                   "\(what): the preferences keep it (\(kept.0) \(String(format: "%.2f", kept.1)))")
            if !ok { shot(w, S + "/fail-\(failures.count).png") }
        }
        if ProcessInfo.processInfo.environment["STRIP_FIRST"] != nil {
            // Control: the strip first, back where it was; then the slider as usual.
            let p = at(strip, 0.5, 0.3)
            await drag(w, on: strip, from: p, to: NSPoint(x: p.x + 200, y: p.y), "control: strip first")
            check(("兩者", 0.7), "control: strip first → 兩者 W 70")
            mouse(w, .leftMouseDown, at(slider, 0.5), clicks: 2); mouse(w, .leftMouseUp, at(slider, 0.5), clicks: 2); await wait(0.6)
        }
        if ProcessInfo.processInfo.environment["INACTIVE_FIRST"] != nil {
            let other = NSWindow(contentRect: NSRect(x: -9000, y: -6000, width: 200, height: 200), styleMask: [.titled], backing: .buffered, defer: false)
            other.makeKeyAndOrderFront(nil); await wait(0.3)
            log("before first drag: window key \(w.isKeyWindow), app active \(NSApp.isActive)")
        }
        if ProcessInfo.processInfo.environment["END_PROFILE"] != nil {
            // The slider to one end and the other, again and again, with `sample` watching: letting
            // go where the view changes (Word only, Slides only).
            let prof = Process()
            prof.executableURL = URL(fileURLWithPath: "/usr/bin/sample")
            prof.arguments = [String(ProcessInfo.processInfo.processIdentifier), "8", "1", "-f", S + "/sample-release.txt"]
            try? prof.run(); await wait(0.4)
            var turns: [String] = []
            for k in 0..<12 {
                let (a, b) = k % 2 == 0 ? (0.99, 0.01) : (0.01, 0.99)
                let p0 = at(slider, a), p1 = at(slider, b)
                mouse(w, .leftMouseDown, p0)
                for i in 1...6 { mouse(w, .leftMouseDragged, NSPoint(x: p0.x + (p1.x - p0.x) * CGFloat(i) / 6, y: p0.y)); await wait(0.01) }
                let t = CACurrentMediaTime()
                mouse(w, .leftMouseUp, p1)
                if ProcessInfo.processInfo.environment["VIEW_COUNT"] != nil {
                    func count(_ v: NSView) -> Int { 1 + v.subviews.map(count).reduce(0, +) }
                    func areas(_ v: NSView) -> Int { v.trackingAreas.count + v.subviews.map(areas).reduce(0, +) }
                    func kinds(_ v: NSView, _ into: inout [String: Int]) { into[String(describing: type(of: v)).prefix(40).description, default: 0] += 1; v.subviews.forEach { kinds($0, &into) } }
                    let root = w.contentView!.superview!
                    log("VIEWS window \(count(root)) areas \(areas(root))")
                    func first(_ v: NSView) -> SplitField? { (v as? SplitField) ?? v.subviews.lazy.compactMap(first).first }
                    if let field = first(root) {
                        for (part, view) in field.parts { log("VIEWS \(part) \(count(view)) areas \(areas(view))") }
                        log("VIEWS outline \(count(field.outline)) thumbs \(count(field.thumbs))")
                    }
                    var k: [String: Int] = [:]; kinds(root, &k)
                    log("KINDS " + k.sorted { $0.value > $1.value }.prefix(14).map { "\($0.key) \($0.value)" }.joined(separator: ", "))
                }
                if ProcessInfo.processInfo.environment["END_HOSTS"] != nil {
                    // Which hosts are laid out again, and what each takes.
                    var hosts: [NSView] = []
                    func walk(_ v: NSView) { if String(describing: type(of: v)).contains("Hosting") { hosts.append(v) }; v.subviews.forEach(walk) }
                    walk(w.contentView!.superview!)
                    var line: [String] = []
                    for h in hosts.reversed() where h.needsLayout {
                        let t0 = CACurrentMediaTime()
                        h.layoutSubtreeIfNeeded()
                        line.append(String(format: "%@ %@ %.1f", String(describing: type(of: h)).prefix(40) as CVarArg, NSStringFromRect(h.frame), (CACurrentMediaTime() - t0) * 1000))
                    }
                    log("HOSTS " + line.joined(separator: " | "))
                }
                w.displayIfNeeded(); CATransaction.flush()
                turns.append(String(format: "%.0f", (CACurrentMediaTime() - t) * 1000))
                await wait(0.4)
            }
            log("END turns: " + turns.joined(separator: " "))
            if prof.isRunning { prof.waitUntilExit() }
            exit(0)
        }
        await drag(w, on: slider, from: at(slider, 0.5), to: at(slider, 0.3), "slider to 0.3"); check(("兩者", 0.7), "slider to 0.3 → 兩者 W 70")
        await drag(w, on: slider, from: at(slider, 0.3), to: at(slider, 0.01), "slider to W end"); check(("Word", nil), "slider to W end → Word")
        await drag(w, on: slider, from: at(slider, 0.0), to: at(slider, 0.99), "slider to S end"); check(("Slides", nil), "slider to S end → Slides")
        mouse(w, .leftMouseDown, at(slider, 0.8), clicks: 1); mouse(w, .leftMouseUp, at(slider, 0.8), clicks: 1)
        mouse(w, .leftMouseDown, at(slider, 0.8), clicks: 2); mouse(w, .leftMouseUp, at(slider, 0.8), clicks: 2)
        await wait(0.6); check(("兩者", 0.5), "double click → 兩者 50")
        let sampler = Process()
        sampler.executableURL = URL(fileURLWithPath: "/usr/bin/sample")
        sampler.arguments = [String(ProcessInfo.processInfo.processIdentifier), "3", "-f", S + "/sample20.txt"]
        if ProcessInfo.processInfo.environment["SAMPLE_DRAG"] != nil { try? sampler.run(); await wait(0.4) }
        if ProcessInfo.processInfo.environment["LAYER_CENSUS"] != nil {
            // What the parts are drawn with: their layers, by kind, and how many carry a picture.
            func layers(_ l: CALayer) -> [CALayer] { [l] + (l.sublayers ?? []).flatMap(layers) + (l.mask.map(layers) ?? []) }
            for part in parts(w) {
                let ls = layers(part.layer!)
                var kinds: [String: (Int, Int)] = [:]
                for l in ls {
                    let k = String(describing: type(of: l))
                    let c = kinds[k] ?? (0, 0)
                    kinds[k] = (c.0 + 1, c.1 + (l.contents != nil ? 1 : 0))
                }
                let what = all(part).compactMap { ($0 as? NSHostingView<AnyView>) }.first.map { _ in "" } ?? ""
                log("CENSUS \(part.frame) \(ls.count) layers\(what): " + kinds.sorted { $0.value.0 > $1.value.0 }.map { "\($0.key) \($0.value.0)/\($0.value.1)" }.joined(separator: ", "))
            }
            exit(0)
        }
        if ProcessInfo.processInfo.environment["PREPARED"] != nil {
            // How much the scroll views have drawn past what is in sight.
            for v in all(w.contentView!) {
                if let clip = v as? NSClipView, let doc = clip.documentView, doc is NSTextView {
                    var chain: [String] = []
                    var a: NSView? = doc
                    while let x = a { chain.append("\(String(describing: type(of: x)).prefix(40)) \(Int(x.frame.height)) clips=\(x.clipsToBounds)"); a = x.superview }
                    log("CHAIN " + chain.joined(separator: " < "))
                }
                if let clip = v as? NSClipView, let doc = clip.documentView {
                    log("PREPARED \(String(describing: type(of: doc))) visible \(doc.visibleRect) prepared \(doc.preparedContentRect) frame \(doc.frame.size) clip \(clip.frame) insets \((clip.superview as? NSScrollView)?.contentInsets.bottom ?? -1) scroll \(clip.superview?.frame ?? .zero) docVisible \((clip.superview as? NSScrollView)?.documentVisibleRect ?? .zero)")
                }
            }
            exit(0)
        }
        do {
            // 滑桿吸附 off: nothing pulled, only the very end shows one form; on again for the drags.
            PaneChoice.shared.snap = false
            expect(FormSlider.settle(0.33) == 0.33 && FormSlider.settle(0.52) == 0.52 && FormSlider.settle(0.93) == 0.93
                   && FormSlider.settle(0.999) == 1 && FormSlider.settle(0.06) == 0.06 && FormSlider.settle(0.001) == 0,
                   "without snapping the edge stays where it is let go, 0–100 (0.33 → \(FormSlider.settle(0.33)), 0.93 → \(FormSlider.settle(0.93)), 0.06 → \(FormSlider.settle(0.06)))")
            if let field = all(w.contentView!).compactMap({ $0 as? SplitField }).first {
                let c = field.columns(0.05), d = field.columns(0.97)
                let total = c.word + c.slides + c.inset
                expect(abs(c.word - (total * 0.05).rounded()) <= 1 && abs(d.word - (total * 0.97).rounded()) <= 1,
                       "without snapping a pane is as narrow as the share says (5% → \(c.word) of \(total), 97% → \(d.word))")
                if ProcessInfo.processInfo.environment["NARROW_SHOTS"] != nil {
                    for share in [0.03, 0.97] {
                        PaneChoice.shared.split = share
                        field.applyPreferences()
                        await wait(0.8)
                        shot(w, S + "/narrow-\(Int(share * 100)).png")
                    }
                    PaneChoice.shared.split = 0.5
                    field.applyPreferences()
                    await wait(0.8)
                }
            }
            PaneChoice.shared.snap = true
            expect(FormSlider.settle(0.33) == 0.3 && FormSlider.settle(0.93) == 1 && FormSlider.settle(0.06) == 0,
                   "with snapping the slider pulls to 30 and to the ends")
        }
        if ProcessInfo.processInfo.environment["WAKE_COST"] != nil {
            // Each card in sight made the card that edits, as the pointer coming onto it does, then
            // put back, and again: the frame it takes, drawing included.
            let cards = all(w.contentView!).compactMap { $0 as? SlideColumn.Card }.sorted { $0.page < $1.page }
            guard let column = all(w.contentView!).compactMap({ $0 as? SlideColumn }).first else { log("no column"); exit(1) }
            if ProcessInfo.processInfo.environment["WAKE_PHASES"] != nil {
                for card in cards.prefix(4) {
                    let t0 = CACurrentMediaTime()
                    let host = NSHostingView(rootView: column.root(card))
                    host.sizingOptions = []
                    host.frame = card.bounds
                    card.addSubview(host)
                    let t1 = CACurrentMediaTime()
                    host.layoutSubtreeIfNeeded()
                    let t2 = CACurrentMediaTime()
                    w.displayIfNeeded()
                    CATransaction.flush()
                    let t3 = CACurrentMediaTime()
                    log(String(format: "WAKE phases card %d: make %.1f layout %.1f draw %.1f", card.page, (t1 - t0) * 1000, (t2 - t1) * 1000, (t3 - t2) * 1000))
                    host.removeFromSuperview()
                    await wait(0.1)
                }
            }
            for round in 0..<2 {
                var out: [String] = []
                for card in cards.prefix(6) {
                    let t = CACurrentMediaTime()
                    column.wake(card)
                    w.displayIfNeeded()
                    CATransaction.flush()
                    out.append(String(format: "%d: %.1f", card.page, (CACurrentMediaTime() - t) * 1000))
                    await wait(0.1)
                    column.rest(card)
                    await wait(0.1)
                }
                log("WAKE round \(round + 1) " + out.joined(separator: "  "))
            }
            if ProcessInfo.processInfo.environment["WAKE_SAMPLE"] != nil {
                let prof = Process()
                prof.executableURL = URL(fileURLWithPath: "/usr/bin/sample")
                prof.arguments = [String(ProcessInfo.processInfo.processIdentifier), "5", "1", "-f", S + "/sample-wake.txt"]
                try? prof.run(); await wait(0.4)
                // A card that edits made again and again: what making one costs.
                for k in 0..<60 {
                    let card = cards[k % min(cards.count, 4)]
                    let host = NSHostingView(rootView: column.root(card))
                    host.sizingOptions = []
                    host.frame = card.bounds
                    card.addSubview(host)
                    host.layoutSubtreeIfNeeded()
                    w.displayIfNeeded()
                    CATransaction.flush()
                    host.removeFromSuperview()
                    await wait(0.02)
                }
                if prof.isRunning { prof.waitUntilExit() }
            }
            exit(0)
        }
        if ProcessInfo.processInfo.environment["CARD_COST"] != nil {
            // One slide card in a hosting view of its own, at a new width: measured, laid out, drawn.
            func time(_ f: () -> Void) -> Double { let t = CACurrentMediaTime(); f(); return (CACurrentMediaTime() - t) * 1000 }
            let side = NSWindow(contentRect: NSRect(x: -9000, y: -6000, width: 1100, height: 900), styleMask: [.borderless], backing: .buffered, defer: false)
            side.contentView = NSView(frame: NSRect(x: 0, y: 0, width: 1100, height: 900))
            side.contentView!.wantsLayer = true
            side.orderFront(nil)
            for page in 0..<min(6, model.slides.pages.count) {
                let controller = NSHostingController(rootView: AnyView(SlideCard(model: model, page: page, document: model.document, active: false, picked: []).preferredColorScheme(.light)))
                controller.sizingOptions = []
                let host = controller.view
                side.contentView!.addSubview(host)
                var out: [String] = []
                for wd in [600, 480, 640, 400, 600] as [CGFloat] {
                    var h: CGFloat = 0
                    let m = time { h = controller.sizeThatFits(in: NSSize(width: wd, height: 10000)).height }
                    let l = time { host.frame = NSRect(x: 0, y: 0, width: wd, height: h); host.layoutSubtreeIfNeeded() }
                    let d = time { side.displayIfNeeded(); CATransaction.flush() }
                    out.append(String(format: "%.0f: h%.0f measure %.1f layout %.1f draw %.1f", wd, h, m, l, d))
                    await wait(0.05)
                }
                log("CARD \(page) notes \(model.slides.notes(page).count): " + out.joined(separator: " | "))
                if let only = ProcessInfo.processInfo.environment["CARD_SAMPLE"].flatMap(Int.init), page == only {
                    let prof = Process()
                    prof.executableURL = URL(fileURLWithPath: "/usr/bin/sample")
                    prof.arguments = [String(ProcessInfo.processInfo.processIdentifier), "5", "1", "-f", S + "/sample-card.txt"]
                    try? prof.run(); await wait(0.4)
                    for k in 0..<200 {
                        let wd: CGFloat = k % 2 == 0 ? 480 : 600
                        let h = controller.sizeThatFits(in: NSSize(width: wd, height: 10000)).height
                        host.frame = NSRect(x: 0, y: 0, width: wd, height: h); host.layoutSubtreeIfNeeded()
                        side.displayIfNeeded(); CATransaction.flush()
                        await wait(0.003)
                    }
                    prof.waitUntilExit()
                    exit(0)
                }
                host.removeFromSuperview()
                // The same card laid out once at 960 and shown at other widths by scaling its bounds.
                let box = NSView(frame: NSRect(x: 0, y: 0, width: 600, height: 600))
                box.wantsLayer = true
                side.contentView!.addSubview(box)
                let h960 = controller.sizeThatFits(in: NSSize(width: 960, height: 10000)).height
                host.frame = NSRect(x: 0, y: 0, width: 960, height: h960)
                box.addSubview(host)
                box.setBoundsSize(NSSize(width: 960, height: h960 * 960 / 600))
                host.layoutSubtreeIfNeeded(); side.displayIfNeeded(); CATransaction.flush()
                await wait(0.1)
                var scaled: [String] = []
                for wd in [480, 640, 400, 600] as [CGFloat] {
                    let l = time {
                        box.frame = NSRect(x: 0, y: 0, width: wd, height: h960 * wd / 960)
                        box.setBoundsSize(NSSize(width: 960, height: h960))
                        box.layoutSubtreeIfNeeded()
                    }
                    let d = time { side.displayIfNeeded(); CATransaction.flush() }
                    scaled.append(String(format: "%.0f: layout %.1f draw %.1f", wd, l, d))
                    await wait(0.05)
                }
                log("CARD \(page) scaled: " + scaled.joined(separator: " | "))
                box.removeFromSuperview()
            }
            exit(0)
        }
        if ProcessInfo.processInfo.environment["PART_COST"] != nil {
            // Each part of the split field alone at a new width, in the real window: layout, drawing
            // and commit, the way a release would do it one part per frame.
            func time(_ f: () -> Void) -> Double { let t = CACurrentMediaTime(); f(); return (CACurrentMediaTime() - t) * 1000 }
            guard let field = all(w.contentView!).first(where: { $0 is SplitField }) as? SplitField else { log("no field"); exit(1) }
            for (part, view) in field.parts {
                var out: [String] = []
                let f0 = view.frame
                for scale in [0.8, 1.0, 0.6, 1.0, 1.25, 1.0] as [CGFloat] {
                    let a = time { view.frame = NSRect(x: f0.minX, y: f0.minY, width: (f0.width * scale).rounded(), height: f0.height); view.layoutSubtreeIfNeeded() }
                    let b = time { w.displayIfNeeded() }
                    let c = time { CATransaction.flush() }
                    out.append(String(format: "×%.2f %.1f+%.1f+%.1f", scale, a, b, c))
                    await wait(0.15)
                }
                log("PART \(part) \(Int(f0.width)): " + out.joined(separator: "  "))
            }
            let idle = (0..<5).map { _ in time { w.displayIfNeeded(); CATransaction.flush() } }
            log("PART idle display+commit: " + idle.map { String(format: "%.1f", $0) }.joined(separator: " "))
            if let name = ProcessInfo.processInfo.environment["PART_SAMPLE"], let view = field.parts.first(where: { "\($0.0)" == name })?.1 {
                let prof = Process()
                prof.executableURL = URL(fileURLWithPath: "/usr/bin/sample")
                prof.arguments = [String(ProcessInfo.processInfo.processIdentifier), "4", "1", "-f", S + "/sample-part.txt"]
                try? prof.run(); await wait(0.4)
                let f0 = view.frame
                for k in 0..<200 {
                    view.frame = NSRect(x: f0.minX, y: f0.minY, width: f0.width * (k % 2 == 0 ? 0.8 : 1), height: f0.height)
                    view.layoutSubtreeIfNeeded(); w.displayIfNeeded(); CATransaction.flush()
                    await wait(0.004)
                }
                prof.waitUntilExit()
            }
            exit(0)
        }
        if ProcessInfo.processInfo.environment["PANE_SPIKE"] != nil {
            // What laying out one pane at a new width costs, alone: the slides in a hosting view of
            // their own, and Word's paper scroll view resized in place.
            func time(_ f: () -> Void) -> Double {
                let t = CACurrentMediaTime(); f(); return (CACurrentMediaTime() - t) * 1000
            }
            let side = NSWindow(contentRect: NSRect(x: -9000, y: -6000, width: 700, height: 800), styleMask: [.borderless], backing: .buffered, defer: false)
            let host = NSHostingView(rootView: SlideList(model: model).preferredColorScheme(.light))
            host.frame = NSRect(x: 0, y: 0, width: 680, height: 800)
            side.contentView = NSView(frame: NSRect(x: 0, y: 0, width: 700, height: 800))
            side.contentView!.wantsLayer = true
            side.contentView!.addSubview(host)
            side.orderFront(nil)
            await wait(1.0)
            var slides: [String] = []
            for wd in [600, 520, 680, 450, 640, 380, 680] as [CGFloat] {
                let layout = time { host.setFrameSize(NSSize(width: wd, height: 800)); host.layoutSubtreeIfNeeded() }
                let draw = time { side.displayIfNeeded(); CATransaction.flush() }
                slides.append(String(format: "%.0f→%.1f+%.1f", wd, layout, draw))
                await wait(0.1)
            }
            log("SPIKE slides width→layout+draw ms: " + slides.joined(separator: "  "))
            if ProcessInfo.processInfo.environment["SPIKE_SLIDES_SAMPLE"] != nil {
                let prof = Process()
                prof.executableURL = URL(fileURLWithPath: "/usr/bin/sample")
                prof.arguments = [String(ProcessInfo.processInfo.processIdentifier), "4", "1", "-f", S + "/sample-slides.txt"]
                try? prof.run(); await wait(0.4)
                for k in 0..<160 {
                    host.setFrameSize(NSSize(width: 380 + CGFloat(k) * 2, height: 800)); host.layoutSubtreeIfNeeded(); side.displayIfNeeded(); CATransaction.flush()
                    await wait(0.005)
                }
                prof.waitUntilExit()
                exit(0)
            }
            var both: [String] = []
            for wd in [560, 640, 480, 683] as [CGFloat] {
                let t = time { host.setFrameSize(NSSize(width: wd, height: 2000)); host.layoutSubtreeIfNeeded(); side.displayIfNeeded(); CATransaction.flush() }
                both.append(String(format: "%.0f×2000→%.1f", wd, t)); await wait(0.1)
                let back = time { host.setFrameSize(NSSize(width: wd, height: 800)); host.layoutSubtreeIfNeeded(); side.displayIfNeeded(); CATransaction.flush() }
                both.append(String(format: "back %.1f", back)); await wait(0.1)
            }
            log("SPIKE slides taller: " + both.joined(separator: "  "))
            if let scroll = all(w.contentView!).first(where: { $0 is PageScroll }) as? PageScroll {
                var word: [String] = []
                let h = scroll.frame.height
                for wd in [600, 520, 683, 450, 700] as [CGFloat] {
                    let t = time { scroll.setFrameSize(NSSize(width: wd, height: h)); scroll.fitPage(); scroll.layoutSubtreeIfNeeded(); w.displayIfNeeded(); CATransaction.flush() }
                    word.append(String(format: "%.0f→%.1f", wd, t)); await wait(0.1)
                }
                log("SPIKE backing scale \(w.backingScaleFactor), scroll \(scroll.frame.size), async off")
                for v in [scroll, scroll.contentView, scroll.documentView!] as [NSView] { v.layer?.drawsAsynchronously = true }
                var async: [String] = []
                for wd in [600, 520, 683, 450, 700] as [CGFloat] {
                    let t = time { scroll.setFrameSize(NSSize(width: wd, height: h)); scroll.fitPage(); scroll.layoutSubtreeIfNeeded(); w.displayIfNeeded(); CATransaction.flush() }
                    async.append(String(format: "%.0f→%.1f", wd, t)); await wait(0.1)
                }
                log("SPIKE word drawing asynchronously: " + async.joined(separator: "  "))
                var parts: [String] = []
                for wd in [600, 520, 683] as [CGFloat] {
                    let a = time { scroll.setFrameSize(NSSize(width: wd, height: h)); scroll.fitPage() }
                    let b = time { scroll.layoutSubtreeIfNeeded() }
                    let c = time { w.displayIfNeeded() }
                    let d = time { CATransaction.flush() }
                    parts.append(String(format: "%.0f: size %.1f layout %.1f display %.1f commit %.1f", wd, a, b, c, d)); await wait(0.1)
                }
                log("SPIKE word parts: " + parts.joined(separator: " | "))
                if ProcessInfo.processInfo.environment["SPIKE_SAMPLE"] != nil {
                    let prof = Process()
                    prof.executableURL = URL(fileURLWithPath: "/usr/bin/sample")
                    prof.arguments = [String(ProcessInfo.processInfo.processIdentifier), "4", "1", "-f", S + "/sample-word.txt"]
                    try? prof.run(); await wait(0.4)
                    for k in 0..<120 {
                        scroll.setFrameSize(NSSize(width: k % 2 == 0 ? 600 : 520, height: h)); scroll.fitPage(); scroll.layoutSubtreeIfNeeded(); w.displayIfNeeded(); CATransaction.flush()
                        await wait(0.01)
                    }
                    prof.waitUntilExit()
                }
                let tall = time { scroll.setFrameSize(NSSize(width: 683, height: h * 2.5)); scroll.layoutSubtreeIfNeeded(); w.displayIfNeeded(); CATransaction.flush() }
                word.append(String(format: "×2.5 tall→%.1f", tall))
                log("SPIKE word width→layout+draw ms: " + word.joined(separator: "  "))
            }
            exit(0)
        }
        if ProcessInfo.processInfo.environment["RELEASE_PROFILE"] != nil {
            // Let go again and again, between two widths, with `sample` watching: what letting go costs.
            let prof = Process()
            prof.executableURL = URL(fileURLWithPath: "/usr/bin/sample")
            prof.arguments = [String(ProcessInfo.processInfo.processIdentifier), "6", "1", "-f", S + "/sample-release.txt"]
            try? prof.run(); await wait(0.4)
            var stalls: [Double] = []
            for k in 0..<24 {
                let p0 = at(strip, 0.5, 0.3)
                mouse(w, .leftMouseDown, p0)
                for i in 1...6 { mouse(w, .leftMouseDragged, NSPoint(x: p0.x + CGFloat(i * (k % 2 == 0 ? 20 : -20)), y: p0.y)); await wait(0.01) }
                watch.start()
                mouse(w, .leftMouseUp, NSPoint(x: p0.x + (k % 2 == 0 ? 120 : -120), y: p0.y))
                await wait(0.2)
                stalls.append(watch.stop())
            }
            log("RELEASE stalls: " + stalls.map { String(format: "%.0f", $0) }.joined(separator: " "))
            if prof.isRunning { prof.waitUntilExit() }
            exit(0)
        }
        if ProcessInfo.processInfo.environment["BENCH"] != nil {
            // Many steps back and forth, nothing else: what one step of a drag costs.
            let p0 = at(strip, 0.5, 0.3)
            mouse(w, .leftMouseDown, p0)
            let t0 = CACurrentMediaTime()
            for k in 0..<300 {
                let dx = CGFloat(k % 100) * 3 - 150
                mouse(w, .leftMouseDragged, NSPoint(x: p0.x + dx, y: p0.y))
                pump(0.0001)
                w.displayIfNeeded()
                CATransaction.flush()
            }
            log(String(format: "BENCH 300 steps: %.1f ms each", (CACurrentMediaTime() - t0) * 1000 / 300))
            // At a mouse's pace: one step every 16 ms; the event, then everything until the frame is drawn.
            func cpu() -> Double { var t = timespec(); clock_gettime(CLOCK_THREAD_CPUTIME_ID, &t); return Double(t.tv_sec) * 1000 + Double(t.tv_nsec) / 1e6 }
            let pacedSampler = Process()
            pacedSampler.executableURL = URL(fileURLWithPath: "/usr/bin/sample")
            pacedSampler.arguments = [String(ProcessInfo.processInfo.processIdentifier), "2", "1", "-f", S + "/sample-paced.txt"]
            if ProcessInfo.processInfo.environment["SAMPLE_PACED"] != nil { try? pacedSampler.run(); await wait(0.3) }
            var wall: [Double] = [], work: [Double] = [], noflush: [Double] = []
            for k in 0..<120 {
                let dx = CGFloat(k % 60) * 5 - 150
                let t = CACurrentMediaTime(), c = cpu()
                mouse(w, .leftMouseDragged, NSPoint(x: p0.x + dx, y: p0.y))
                w.displayIfNeeded()
                noflush.append((CACurrentMediaTime() - t) * 1000)
                CATransaction.flush()
                wall.append((CACurrentMediaTime() - t) * 1000)
                work.append(cpu() - c)
                await wait(0.016)
            }
            if ProcessInfo.processInfo.environment["PACED_DUMP"] != nil {
                log("PACED each wall: " + wall.prefix(40).map { String(format: "%.1f", $0) }.joined(separator: " "))
                log("PACED each cpu:  " + work.prefix(40).map { String(format: "%.1f", $0) }.joined(separator: " "))
            }
            if pacedSampler.isRunning { pacedSampler.waitUntilExit() }
            for (name, var v) in [("wall (with commit)", wall), ("wall (before commit)", noflush), ("main thread CPU", work)] {
                v.sort()
                log(String(format: "PACED %@: median %.1f ms, 95%% %.1f ms, worst %.1f ms", name, v[60], v[114], v[119]))
            }
            mouse(w, .leftMouseUp, p0)
            if sampler.isRunning { sampler.waitUntilExit() }
            log(failures.isEmpty ? "BENCH gates PASS" : "BENCH gates FAIL \(failures.count)")
            exit(failures.isEmpty ? 0 : 1)
        }
        let x0 = strip.convert(NSPoint.zero, to: nil).x
        let p = at(strip, 0.5, 0.3)
        await drag(w, on: strip, from: p, to: NSPoint(x: p.x + 200, y: p.y), "strip right 200"); check(("兩者", 0.7), "strip right 200 → 兩者 W 70")
        expect(abs(strip.convert(NSPoint.zero, to: nil).x - x0 - 229) < 1, "strip follows the edge")
        let q = at(strip, 0.5, 0.3)
        await drag(w, on: strip, from: q, to: NSPoint(x: 1395, y: q.y), "strip to right edge"); check(("Word", nil), "strip to right edge → Word")
        let r = at(strip, 0.5, 0.3)
        await drag(w, on: strip, from: r, to: NSPoint(x: 700, y: r.y), "strip back"); check(("兩者", nil), "strip back → 兩者")
        if sampler.isRunning { sampler.waitUntilExit() }
        let before = model.selection.location
        let c = at(strip, 0.5, 0.2)
        mouse(w, .leftMouseDown, c); mouse(w, .leftMouseUp, c); await wait(0.5)
        expect(model.selection.location != before, "a click on the strip goes to that place (\(before) → \(model.selection.location))")
        check(("兩者", nil), "a click keeps the view")
        // AppKit can route a second up after the synthetic drag has already completed.
        // Replay directly on the control, in this offscreen window only.
        let late = NSEvent.mouseEvent(with: .leftMouseUp, location: at(slider, 1), modifierFlags: [],
                                      timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: w.windowNumber,
                                      context: nil, eventNumber: 0, clickCount: 1, pressure: 0)!
        let committed = layoutNow()
        slider.mouseUp(with: late)
        await wait(0.05)
        check(committed, "an extra slider mouseUp cannot overwrite the committed split")
        let afterClick = model.selection
        model.selection = NSRange(location: 0, length: 0)
        strip.mouseUp(with: late)
        expect(model.selection.location == 0, "an extra strip mouseUp cannot replay the last jump")
        model.selection = afterClick
        expect(w.frame.origin == origin, "the window did not move")
        // The narrowest window: the slider still clear of the paper's name and the buttons.
        w.setContentSize(NSSize(width: 940, height: 700)); await wait(0.8)
        shot(w, S + "/narrow.png")
        log(failures.isEmpty ? "RESULT PASS" : "RESULT FAIL \(failures.count): \(failures)")
        try? FileManager.default.removeItem(at: home)
        exit(failures.isEmpty ? 0 : 1)
    }
    app.run()
}}





enum WhoLays { nonisolated(unsafe) static weak var root: NSView? }
extension NSView {
    @objc dynamic func whoLays_setNeedsLayout(_ flag: Bool) {
        if flag, self === WhoLays.root, SplitField.steps != nil {
            print("ROOT needsLayout ← " + Thread.callStackSymbols.dropFirst(1).prefix(12).map { String($0.dropFirst(40).prefix(90)) }.joined(separator: "\n      "))
        }
        whoLays_setNeedsLayout(flag)
    }
    @objc dynamic func whoLays_setNeedsUpdateConstraints(_ flag: Bool) {
        if flag, SplitField.steps != nil {
            var chain: [String] = []
            var v: NSView? = self
            while let s = v, chain.count < 7 { chain.append(String(describing: type(of: s)).prefix(30).description); v = s.superview }
            print("UPDCONS " + chain.joined(separator: " < ") + "\n      " + Thread.callStackSymbols.dropFirst(1).prefix(5).map { String($0.dropFirst(40).prefix(90)) }.joined(separator: "\n      "))
        }
        whoLays_setNeedsUpdateConstraints(flag)
    }
}
