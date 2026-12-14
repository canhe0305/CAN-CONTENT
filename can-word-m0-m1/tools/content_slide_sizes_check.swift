import AppKit
import SwiftUI
// The slide's content, as the user set it, at every size of the card (the W────S edge moved): each
// text box's lines start at the same words, and every text is at the same place on the slide, to
// within 0.75 view points, on the still card and on the card that edits alike. Cards from 1040 down
// to 300 points wide, every 20.
//
//   sh tools/content_check_build.sh tools/content_slide_sizes_check.swift "$S/sizes/check"
//   "$S/sizes/check"                 the sample below
//   "$S/sizes/check" content.md      a paper's text (a copy: it is not saved)
@MainActor func all(_ v: NSView) -> [NSView] { [v] + v.subviews.flatMap(all) }
@MainActor func wait(_ s: Double) async { await withCheckedContinuation { c in DispatchQueue.main.asyncAfter(deadline: .now() + s) { c.resume() } } }
@MainActor func at(_ v: NSView) -> NSPoint { let r: NSRect = v.convert(v.bounds, to: nil); return NSPoint(x: r.minX, y: -r.maxY) }
@MainActor func before(_ a: NSView, _ b: NSView) -> Bool {
    let pa: NSPoint = at(a), pb: NSPoint = at(b)
    if abs(pa.y - pb.y) > 2 { return pa.y < pb.y }
    return pa.x < pb.x
}
struct Placed: Equatable { var lines: String; var x: CGFloat; var y: CGFloat }
/// Each text's lines, and where it is on the slide, in slide points.
@MainActor func seen(_ root: NSView, _ width: CGFloat, slide: NSView) -> [Placed] {
    let words = all(root).compactMap { $0 as? SlideWords }.filter { $0.text.length > 0 }.sorted(by: before)
    let k = width / 960
    let o = at(slide)
    var out: [Placed] = []
    for v in words {
        let starts: [String] = v.lineStarts(v.bounds.width).map { String($0) }
        let p = at(v)
        out.append(Placed(lines: String(v.text.string.prefix(6)) + " lines " + starts.joined(separator: ","), x: (p.x - o.x) / k, y: (p.y - o.y) / k))
    }
    return out
}
@MainActor func card(_ model: DemoWorkspace, _ page: Int, _ width: CGFloat, live: Bool, in w: NSWindow) async -> [Placed] {
    let host = NSView(frame: NSRect(x: 0, y: 0, width: width, height: 1600))
    w.contentView!.subviews.forEach { $0.removeFromSuperview() }
    w.contentView!.addSubview(host)
    if live {
        let v = NSHostingView(rootView: SlideColumn.root(model: model, page: page, document: model.document, active: false, picked: []) { _ in })
        v.frame = host.bounds
        host.addSubview(v)
        v.layoutSubtreeIfNeeded()
        await wait(0.05)
        v.layoutSubtreeIfNeeded()
        // The slide: the largest 16:9 view.
        let slide = all(v).filter { abs($0.bounds.width * 9 / 16 - $0.bounds.height) < 2 && $0.bounds.width > width - 2 }.first ?? v
        return seen(host, width, slide: slide)
    }
    let still = StillCard(model: model, page: page)
    still.frame = NSRect(x: 0, y: 0, width: width, height: still.height(width) + SlideColumn.room(width))
    host.addSubview(still)
    still.layoutSubtreeIfNeeded()
    return seen(host, width, slide: all(still).first { $0 is StillCard.Face } ?? still)
}
@MainActor func run(_ model: DemoWorkspace, _ w: NSWindow) async -> Int {
    var fails = 0, checked = 0, worst: (CGFloat, String) = (0, "")
    for page in 0..<model.slides.pages.count {
        var first: [Placed]?
        for width in stride(from: 1040, through: 300, by: -20) {
            for live in [false, true] {
                let s = await card(model, page, CGFloat(width), live: live, in: w)
                checked += 1
                guard let f = first else { first = s; print("page \(page): " + s.map(\.lines).joined(separator: " | ")); continue }
                let k = CGFloat(width) / 960
                let wrapped = s.map(\.lines) != f.map(\.lines)
                // How far each text is from where it was, in view points at this size.
                let off = zip(s, f).map { max(abs($0.0.x - $0.1.x), abs($0.0.y - $0.1.y)) * k }.max() ?? 0
                if off > worst.0 { worst = (off, "page \(page) \(live ? "live" : "still") at \(width)") }
                if wrapped || off > 0.75 {
                    fails += 1
                    var differ: [String] = []
                    for (now, was) in zip(s, f) where now.lines != was.lines && differ.count < 3 { differ.append("\(now.lines)  (was \(was.lines))") }
                    print("FAIL page \(page) \(live ? "live" : "still") at \(width): moved \(String(format: "%.2f", off)) pt " + differ.joined(separator: "; "))
                }
            }
        }
    }
    print("checked \(checked) cards; farthest a text is from its place: \(String(format: "%.2f", worst.0)) view points (\(worst.1))")
    return fails
}
@main struct H { @MainActor static func main() {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let home = FileManager.default.temporaryDirectory.appendingPathComponent("can-frozen-\(ProcessInfo.processInfo.processIdentifier)")
    try? FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
    setenv("CAN_CONTENT_DEMO_HOME", home.path, 1)
    PaneChoice.shared.layout = .slides
    let model = DemoWorkspace()
    let w = NSWindow(contentRect: NSRect(x: -6000, y: -6000, width: 1300, height: 900), styleMask: [.titled], backing: .buffered, defer: false)
    w.contentView = NSView(frame: NSRect(x: 0, y: 0, width: 1300, height: 900))
    w.orderFront(nil); w.setFrameOrigin(NSPoint(x: -6000, y: -6000)); w.ignoresMouseEvents = true
    let draft = CommandLine.arguments.count > 1 ? (try? String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8)) : nil
    Task { @MainActor in
        await model.start(); await wait(1)
        model.draft = draft ?? sample
        await wait(2)
        let fails = await run(model, w)
        print(fails == 0 ? "RESULT PASS" : "RESULT FAIL \(fails)")
        exit(fails == 0 ? 0 : 1)
    }
    app.run()
}}
let sample = """
# 都市更新中的公共空間與居民參與機制研究

這一段正文寫得比較長，讓它在文字框裡換好幾行，Latin words mixed in, 看各種大小下換行是否一樣，研究方法包括田野調查與深度訪談。

- 第一個條列項目，也寫長一點，讓它換行，看符號旁邊的空隙會不會影響換行位置。
- 第二項 short
- <span style="font-size:12pt">小字的條列項目，十二點，在窄的卡片上以前會被放大到十點畫面字，看它會不會重新換行。</span>

1. 編號項目一，寫得長一點讓它換行，數字寬度也算進去。
2. 編號項目二

## 表格

| 欄位一 | 欄位二比較長的標題 |
| --- | --- |
| 表格裡的文字也寫長一點，讓它在格子裡換行 | 第二格 <span style="font-size:28pt">大字</span> |
| 第三列 | 三 |
| 第四列 | 四 |
| 第五列也長一點，讓它換行看看 | 五 |
| 第六列 | 六 |
| 第七列 | 七 |
| 第八列 | 八 |

<span style="font-size:10pt">註：十點的小字說明，放在最後，也寫得長一點，讓它在卡片上換行。</span>

"""
