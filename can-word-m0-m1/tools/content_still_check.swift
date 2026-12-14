// The slide card at rest (`StillCard`, drawn by AppKit) must look like the card that edits
// (`SlideCard`, SwiftUI): the column shows the first until the pointer comes onto a card, then the
// second, and the switch must not be seen. Every slide of a deck with every kind of object, at
// several widths: the same height, and the same pixels.
//
// swiftc -O -parse-as-library -I apps/desktop/Sources/CCanEngine/include \
//   $(find apps/desktop/Sources/CanContent -name '*.swift') tools/content_still_check.swift \
//   -L target/release -lcan_engine_ffi -o target/still-check && target/still-check
// CAN_STILL_OUT=<folder>: pictures of the cards that differ (live, still, difference).

import AppKit
import SwiftUI

@MainActor func log(_ s: String) { FileHandle.standardError.write((s + "\n").data(using: .utf8)!) }
@MainActor func wait(_ s: Double) async { try? await Task.sleep(nanoseconds: UInt64(s * 1e9)) }

var failures = 0
@MainActor func expect(_ ok: Bool, _ what: String) {
    log((ok ? "ok   " : "FAIL ") + what)
    if !ok { failures += 1 }
}

@MainActor func picture(_ v: NSView) -> NSBitmapImageRep {
    let rep = v.bitmapImageRepForCachingDisplay(in: v.bounds)!
    v.cacheDisplay(in: v.bounds, to: rep)
    return rep
}

/// The picture as sRGB bytes, over white as the column's field shows it.
@MainActor func bytes(_ rep: NSBitmapImageRep, _ w: Int, _ h: Int) -> (CGContext, UnsafeMutablePointer<UInt8>)? {
    guard let cg = rep.cgImage,
          let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
          let data = ctx.data else { return nil }
    ctx.setFillColor(CGColor(gray: 1, alpha: 1))
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    ctx.draw(cg, in: CGRect(x: 0, y: h - cg.height, width: cg.width, height: cg.height))
    return (ctx, data.bindMemory(to: UInt8.self, capacity: w * h * 4))
}

/// Pixels whose colour differs by more than `tolerance` in any channel, and a picture of where.
@MainActor func compare(_ a: NSBitmapImageRep, _ b: NSBitmapImageRep, tolerance: Int) -> (Int, Int, CGImage?) {
    let w = min(a.pixelsWide, b.pixelsWide), h = min(a.pixelsHigh, b.pixelsHigh)
    guard let (ca, pa) = bytes(a, w, h), let (cb, pb) = bytes(b, w, h) else { return (0, 0, nil) }
    _ = ca
    var count = 0
    for i in 0..<(w * h) {
        let k = i * 4
        let d = max(abs(Int(pa[k]) - Int(pb[k])), abs(Int(pa[k + 1]) - Int(pb[k + 1])), abs(Int(pa[k + 2]) - Int(pb[k + 2])))
        // The difference drawn over the still picture, faded.
        if d > tolerance { count += 1; pb[k] = 255; pb[k + 1] = 0; pb[k + 2] = 0 }
        else { let f = { (v: UInt8) in UInt8(min(255, 170 + Int(v) / 3)) }; pb[k] = f(pb[k]); pb[k + 1] = f(pb[k + 1]); pb[k + 2] = f(pb[k + 2]) }
    }
    return (count, w * h, cb.makeImage())
}

@MainActor func save(_ rep: NSBitmapImageRep, _ path: String) {
    try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: path))
}

@MainActor func deck() -> String {
    var s = "# 城市中的設計實踐\n\n"
    s += "## 研究問題\n\n- 公共空間如何被使用\n- 誰參與了設計\n- 參與如何改變空間\n\n"
    s += "## 研究步驟\n\n1. 田野調查\n2. 深度訪談\n3. 主題分析\n\n"
    s += "## 研究背景\n\n本研究以**城市設計**為核心，探討公共空間中的*參與式實踐*[^1]。研究者透過田野調查、深度訪談與參與觀察，蒐集資料並進行主題分析。這一段落刻意寫得長一些，以模擬真實論文的段落長度。\n\n短的一段，H~2~O 與 x^2^。\n\n"
    s += "## 受訪者\n\n| 欄位 | 說明 | 數值 |\n| --- | --- | --- |\n| 甲 | 一段比較長的說明文字，會換行 | 1 |\n| 丙 | 丁 | 2 |\n\n"
    s += "## 圖形與圖片\n\n文字在圖形上面。\n\n"
    s += "[^1]: 王小明（2020）。城市設計。\n"
    return s
}

@main struct StillCheck {
    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let out = ProcessInfo.processInfo.environment["CAN_STILL_OUT"]
        if let out { try? FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true) }
        let home = FileManager.default.temporaryDirectory.appendingPathComponent("can-still-\(getpid())")
        try? FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
        setenv("CAN_CONTENT_DEMO_HOME", home.path, 1)
        UserDefaults.standard.set("print", forKey: "CANTheme")
        let model = DemoWorkspace()
        let w = NSWindow(contentRect: NSRect(x: -6000, y: -6000, width: 1200, height: 1000), styleMask: [.titled], backing: .buffered, defer: false)
        let field = NSView(frame: NSRect(x: 0, y: 0, width: 1200, height: 1000))
        field.wantsLayer = true
        field.layer?.backgroundColor = NSColor.white.cgColor
        w.contentView = field
        w.appearance = NSAppearance(named: .aqua)
        // The pointer is not on these cards: nothing is shown as pointed at.
        w.ignoresMouseEvents = true
        w.orderFront(nil)
        // Off the screen, where the pointer never is (opening it may have moved it onto the screen).
        w.setFrameOrigin(NSPoint(x: -6000, y: -6000))
        Task { @MainActor in
            await model.start()
            await wait(0.5)
            model.draft = deck()
            await wait(1.5)
            let pages = model.slides.pages.count
            expect(pages >= 6, "the deck has its slides (\(pages))")
            // A picture, shapes of every kind, a prompt and a paragraph kept in Word.
            let png = home.appendingPathComponent("photo.png")
            let image = NSImage(size: NSSize(width: 320, height: 200), flipped: false) { r in
                NSGradient(colors: [.systemTeal, .systemPink])?.draw(in: r, angle: 30)
                NSColor.white.setFill(); NSBezierPath(ovalIn: r.insetBy(dx: 100, dy: 50)).fill()
                return true
            }
            if let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff) {
                try? rep.representation(using: .png, properties: [:])?.write(to: png)
            }
            let last = pages - 1
            model.dropImages([png], page: last, at: CGPoint(x: 700, y: 300))
            await wait(0.6)
            for kind in ShapeKind.allCases {
                model.addShape(page: last, kind: kind, document: model.document)
                await wait(0.3)
            }
            model.addPrompt(page: 1, text: "記得先講結論", document: model.document)
            await wait(0.6)
            if let body = model.slides.fields(3).first(where: { $0.role == "body" && $0.slideText && !$0.condensed }) {
                model.keepInWord(body, true, document: model.document)
                await wait(0.6)
            }
            log("slides: " + (0..<model.slides.pages.count).map { p in
                model.slides.fields(p).map { $0.shape != nil ? "shape" : $0.role }.joined(separator: ",") + " | notes \(NoteLine.lines(model, p).count)"
            }.joined(separator: "  /  "))

            for page in 0..<model.slides.pages.count {
                for width in [300.0, 640.0, 1000.0] as [CGFloat] {
                    var liveHeight: CGFloat = -1
                    let live = NSHostingView(rootView: SlideColumn.root(model: model, page: page, document: model.document,
                                                                        active: page == 1, picked: []) { liveHeight = $0 })
                    live.sizingOptions = []
                    let still = StillCard(model: model, page: page)
                    still.active = page == 1
                    let h = still.height(width) + SlideColumn.barRoom
                    live.frame = NSRect(x: 0, y: 0, width: width, height: h)
                    still.frame = NSRect(x: 0, y: 0, width: width, height: h)
                    field.addSubview(live)
                    live.layoutSubtreeIfNeeded()
                    await wait(0.25)
                    live.layoutSubtreeIfNeeded()
                    let a = picture(live)
                    live.removeFromSuperview()
                    field.addSubview(still)
                    still.layoutSubtreeIfNeeded()
                    await wait(0.1)
                    let b = picture(still)
                    still.removeFromSuperview()
                    let name = "slide \(page + 1) at \(Int(width))"
                    if ProcessInfo.processInfo.environment["CAN_STILL_FRAMES"] != nil {
                        func words(_ v: NSView, _ into: inout [String]) {
                            if v is SlideWords { into.append("\(v.convert(v.bounds, to: nil).origin.x),\(v.convert(v.bounds, to: nil).origin.y) \(v.frame.size.width)x\(v.frame.size.height)") }
                            for s in v.subviews { words(s, &into) }
                        }
                        var l: [String] = [], t: [String] = []
                        field.addSubview(live); live.layoutSubtreeIfNeeded(); words(live, &l); live.removeFromSuperview()
                        field.addSubview(still); still.layoutSubtreeIfNeeded(); words(still, &t); still.removeFromSuperview()
                        log("\(name) live  " + l.joined(separator: " | "))
                        log("\(name) still " + t.joined(separator: " | "))
                    }
                    expect(abs(liveHeight - still.height(width)) < 0.5, "\(name): as tall (\(liveHeight) and \(still.height(width)))")
                    let (bad, all, diff) = compare(a, b, tolerance: 40)
                    let share = Double(bad) / Double(max(1, all))
                    expect(share <= 0.0005, "\(name): the same picture (\(bad) of \(all) pixels differ, \(String(format: "%.3f", share * 100))%)")
                    if let out, share > 0.0005 || ProcessInfo.processInfo.environment["CAN_STILL_ALL"] != nil {
                        let base = "\(out)/s\(page + 1)-\(Int(width))"
                        save(a, base + "-live.png"); save(b, base + "-still.png")
                        if let diff { save(NSBitmapImageRep(cgImage: diff), base + "-diff.png") }
                    }
                }
            }
            log(failures == 0 ? "RESULT PASS" : "RESULT FAIL \(failures)")
            exit(failures == 0 ? 0 : 1)
        }
        app.run()
    }
}
