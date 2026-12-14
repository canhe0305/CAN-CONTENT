// The view slider and the document strip, driven with real mouse events in an offscreen window. Before
// each drag the mouse rests on the handle, as a hand does (NO_HOVER=1: it does not). Each press must
// land on the control; while dragging, the panes must be shown as they were drawn (pictures moved and
// scaled, not blank planes) with the edge where it will stay; after, the pictures must be gone and the
// view and width right. A step of a drag must take less than 4 ms on average and less than a frame at
// worst; the window must not move, and the slider must not move while the paper loads. If the view
// changes, or the window moves, other than by a drag, it says from where. Prints "RESULT PASS" and
// exits 0, or lists every failure and exits 1.
// Build like tools/content_m35_smoke.swift, with this file in its place. BENCH=1 also times 300 steps
// and 120 steps at a mouse's pace; SHOT_MID=1 saves the window in the middle of each drag. Screenshots
// go to $TMPDIR/can-drag-check.
import AppKit
import SwiftUI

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

@MainActor func ms(_ t: CFAbsoluteTime) -> String { String(format: "%.1f ms", (CFAbsoluteTimeGetCurrent() - t) * 1000) }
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
    private var last = CFAbsoluteTimeGetCurrent()
    private(set) var worst = 0.0
    func start() {
        worst = 0; last = CFAbsoluteTimeGetCurrent()
        let t = Timer(timeInterval: 0.002, repeats: true) { _ in
            MainActor.assumeIsolated {
                let now = CFAbsoluteTimeGetCurrent()
                self.worst = max(self.worst, (now - self.last) * 1000)
                self.last = now
            }
        }
        RunLoop.main.add(t, forMode: .common)
        timer = t
    }
    func stop() -> Double {
        timer?.invalidate(); timer = nil
        worst = max(worst, (CFAbsoluteTimeGetCurrent() - last) * 1000)
        return worst
    }
}
@MainActor let watch = Watch()

@MainActor var failures: [String] = []
@MainActor func expect(_ ok: Bool, _ what: String) { log((ok ? "ok   " : "FAIL ") + what); if !ok { failures.append(what) } }
@MainActor func mouse(_ w: NSWindow, _ type: NSEvent.EventType, _ p: NSPoint, clicks: Int = 1) {
    w.sendEvent(NSEvent.mouseEvent(with: type, location: p, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                   windowNumber: w.windowNumber, context: nil, eventNumber: 0, clickCount: clicks, pressure: 1)!)
}
@MainActor func area(_ w: NSWindow, _ name: String) -> NSView? {
    // The view that takes the mouse: `<name>.Area`, inside SwiftUI's host for it.
    all(w.contentView!).first { String(reflecting: type(of: $0)).contains(name + ".Area") }
}
@MainActor func layoutNow() -> (String, Double) {
    (UserDefaults.standard.string(forKey: "CANContentPaneLayout") ?? "-", UserDefaults.standard.double(forKey: "CANContentSplit"))
}
/// Press on `view` (checked by hit test), drag to `b`, let go; each step timed.
@MainActor func drag(_ w: NSWindow, on view: NSView, from a: NSPoint, to b: NSPoint, _ what: String) async {
    // The mouse comes onto the handle and rests there before pressing, as a hand does.
    if let handle = view as? EdgeHandle, ProcessInfo.processInfo.environment["NO_HOVER"] == nil,
       let enter = NSEvent.enterExitEvent(with: .mouseEntered, location: a, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                          windowNumber: w.windowNumber, context: nil, eventNumber: 0, trackingNumber: 0, userData: nil) {
        watch.start()
        handle.mouseEntered(with: enter)
        await wait(0.6)
        log(String(format: "     resting: longest wait %.1f ms", watch.stop()))
    }
    let hit = w.contentView!.superview!.hitTest(a)
    expect(hit === view, "\(what): the press lands on \(String(describing: type(of: view))) (hit \(hit.map { String(describing: type(of: $0)) } ?? "nil"))")
    watch.start()
    mouse(w, .leftMouseDown, a)
    var worst = 0.0, total = 0.0
    var steps: [String] = []
    for k in 1...20 {
        let t = CGFloat(k) / 20
        let t0 = CFAbsoluteTimeGetCurrent()
        mouse(w, .leftMouseDragged, NSPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t))
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.001))
        w.displayIfNeeded()
        let d = (CFAbsoluteTimeGetCurrent() - t0) * 1000
        worst = max(worst, d); total += d
        steps.append(String(format: "%.0f", d))
        await wait(0.016)
    }
    log("     steps: " + steps.joined(separator: " "))
    if ProcessInfo.processInfo.environment["SHOT_MID"] != nil, let root = w.contentView?.superview?.layer {
        // The layers drawn over the panes are not in a view snapshot: render the layer tree.
        let scale: CGFloat = 1
        let size = root.bounds.size
        if let ctx = CGContext(data: nil, width: Int(size.width * scale), height: Int(size.height * scale), bitsPerComponent: 8, bytesPerRow: 0,
                               space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) {
            root.render(in: ctx)
            if let image = ctx.makeImage() {
                try? NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])?
                    .write(to: URL(fileURLWithPath: S + "/mid-\(what.replacingOccurrences(of: " ", with: "-")).png"))
            }
        }
    }
    // While dragging, the panes are shown as they were drawn (pictures, not blank planes), and the
    // edge is where it will stay.
    let pictures = all(w.contentView!.superview!).first { $0 is EdgePictures } as? EdgePictures
    expect(pictures != nil && (pictures!.word != nil || pictures!.slides != nil)
           && [pictures!.word, pictures!.slides].compactMap { $0 }.allSatisfy { $0.body.contents != nil },
           "\(what): the panes are shown as they were drawn while dragging")
    let during = pictures?.edgeInWindow ?? area(w, "StripClicks")?.convert(NSPoint.zero, to: nil).x
    let dragging = watch.stop()
    watch.start()
    mouse(w, .leftMouseUp, b)
    await wait(0.6)
    let letGo = watch.stop()
    log(String(format: "     dragging: longest wait %.1f ms; letting go: %.1f ms", dragging, letGo))
    expect(!all(w.contentView!.superview!).contains { $0 is EdgePictures }, "\(what): the pictures are gone after letting go")
    let after = area(w, "StripClicks")?.convert(NSPoint.zero, to: nil).x
    // Slides alone hides the outline beside Word, so the strip sits further left once let go.
    if layoutNow().0 != "Slides" {
        expect(abs((during ?? -1) - (after ?? -9)) < 2, "\(what): the edge while dragging is where it stays (\(during ?? -1) → \(after ?? -1))")
    }
    expect(total / 20 < 4 && worst < 16.7, String(format: "\(what): drag steps avg %.1f ms, worst %.1f ms (one frame is 16.7)", total / 20, worst))
}

let S: String = {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("can-drag-check").path
    try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
    return dir
}()

@main struct H { @MainActor static func main() {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    // A workspace of its own, empty, so the user's papers are never touched.
    let home = FileManager.default.temporaryDirectory.appendingPathComponent("can-drag-check-\(ProcessInfo.processInfo.processIdentifier)")
    try? FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
    setenv("CAN_CONTENT_DEMO_HOME", home.path, 1)
    UserDefaults.standard.set("兩者", forKey: "CANContentPaneLayout")
    UserDefaults.standard.set(0.5, forKey: "CANContentSplit")
    UserDefaults.standard.set(true, forKey: "CANContentPaged")
    UserDefaults.standard.set(true, forKey: "CANContentOutline")
    UserDefaults.standard.set("print", forKey: "CANTheme")
    let model = DemoWorkspace()
    let w = NSWindow(contentRect: NSRect(x: -6000, y: -6000, width: 1400, height: 900), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    w.dressAsField()
    w.contentViewController = NSHostingController(rootView: ContentView(model: model).preferredColorScheme(.light))
    w.setContentSize(NSSize(width: 1400, height: 900))
    w.setFrameOrigin(NSPoint(x: -6000, y: -6000))
    w.orderFront(nil)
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
        NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: nil, queue: nil) { _ in
            MainActor.assumeIsolated {
                let now = layoutNow().0
                if now != lastView {
                    log("VIEW \(lastView) → \(now)\n" + Thread.callStackSymbols.prefix(30).joined(separator: "\n"))
                    lastView = now
                }
            }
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
        if ProcessInfo.processInfo.environment["BENCH"] != nil {
            // Many steps back and forth, nothing else: what one step of a drag costs.
            let p0 = at(strip, 0.5, 0.3)
            mouse(w, .leftMouseDown, p0)
            let t0 = CFAbsoluteTimeGetCurrent()
            for k in 0..<300 {
                let dx = CGFloat(k % 100) * 3 - 150
                mouse(w, .leftMouseDragged, NSPoint(x: p0.x + dx, y: p0.y))
                RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.0001))
                w.displayIfNeeded()
                CATransaction.flush()
            }
            log(String(format: "BENCH 300 steps: %.1f ms each", (CFAbsoluteTimeGetCurrent() - t0) * 1000 / 300))
            // At a mouse's pace: one step every 16 ms; the event, then everything until the frame is drawn.
            func cpu() -> Double { var t = timespec(); clock_gettime(CLOCK_THREAD_CPUTIME_ID, &t); return Double(t.tv_sec) * 1000 + Double(t.tv_nsec) / 1e6 }
            let pacedSampler = Process()
            pacedSampler.executableURL = URL(fileURLWithPath: "/usr/bin/sample")
            pacedSampler.arguments = [String(ProcessInfo.processInfo.processIdentifier), "2", "1", "-f", S + "/sample-paced.txt"]
            if ProcessInfo.processInfo.environment["SAMPLE_PACED"] != nil { try? pacedSampler.run(); await wait(0.3) }
            var wall: [Double] = [], work: [Double] = [], noflush: [Double] = []
            for k in 0..<120 {
                let dx = CGFloat(k % 60) * 5 - 150
                let t = CFAbsoluteTimeGetCurrent(), c = cpu()
                mouse(w, .leftMouseDragged, NSPoint(x: p0.x + dx, y: p0.y))
                w.displayIfNeeded()
                noflush.append((CFAbsoluteTimeGetCurrent() - t) * 1000)
                CATransaction.flush()
                wall.append((CFAbsoluteTimeGetCurrent() - t) * 1000)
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
            exit(0)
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



