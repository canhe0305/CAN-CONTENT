// A table on a slide, used with real mouse and key events in an offscreen window: a double-click
// types into a cell, and the format bar's colour reaches a picked table's words or the cell being
// typed in. A table's words are the paper's, so every change must show in the draft (and so in
// Word and the exported files) and come back to the slide; the table must stay a table.
//
// sh tools/content_check_build.sh tools/content_slide_table_check.swift target/slide-table-check && target/slide-table-check
// Prints "RESULT PASS" and exits 0, or lists every failure and exits 1. Screenshots: $TMPDIR/can-slide-table.
// The single click (step 5) needs SwiftUI to take the check's own clicks; on 2026-12-14 there were
// stretches when it took none, on any object, with or without the cell watcher: then rerun later.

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
        if i == 1 {
            // To the window, as the drag check does: the window is not key (the check never takes the
            // user's focus), and a first click through the queue would only bring it forward.
            NSApp.postEvent(make(.leftMouseUp), atStart: false)
            w.sendEvent(make(.leftMouseDown))
        } else {
            // The second click of a double-click through the event queue, as the mouse's own.
            NSApp.postEvent(make(.leftMouseDown), atStart: false)
            NSApp.postEvent(make(.leftMouseUp), atStart: false)
        }
    }
}
/// The pointer resting at `p`: the slide under it turns from its picture into the card that edits.
@MainActor func hover(_ w: NSWindow, _ p: NSPoint) {
    let e = NSEvent.mouseEvent(with: .mouseMoved, location: p, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                               windowNumber: w.windowNumber, context: nil, eventNumber: 0, clickCount: 0, pressure: 0)!
    w.sendEvent(e)
}
@MainActor func key(_ w: NSWindow, _ chars: String, code: UInt16 = 0, mods: NSEvent.ModifierFlags = []) {
    for type in [NSEvent.EventType.keyDown, .keyUp] {
        let e = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: mods, timestamp: ProcessInfo.processInfo.systemUptime,
                                 windowNumber: w.windowNumber, context: nil, characters: chars, charactersIgnoringModifiers: chars,
                                 isARepeat: false, keyCode: code)!
        w.sendEvent(e)
    }
}
@MainActor func shot(_ w: NSWindow, _ path: String) {
    let v = w.contentView!.superview!
    let rep = v.bitmapImageRepForCachingDisplay(in: v.bounds)!
    v.cacheDisplay(in: v.bounds, to: rep)
    try? rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
}

@main struct SlideTableCheck { @MainActor static func main() {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let home = FileManager.default.temporaryDirectory.appendingPathComponent("can-slide-table-\(ProcessInfo.processInfo.processIdentifier)")
    try? FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
    setenv("CAN_CONTENT_DEMO_HOME", home.path, 1)
    let shots = FileManager.default.temporaryDirectory.appendingPathComponent("can-slide-table").path
    try? FileManager.default.createDirectory(atPath: shots, withIntermediateDirectories: true)
    PaneChoice.shared.layout = .slides
    let model = DemoWorkspace()
    let w = NSWindow(contentRect: NSRect(x: -6000, y: -6000, width: 1300, height: 900), styleMask: [.titled, .resizable], backing: .buffered, defer: false)
    w.contentViewController = NSHostingController(rootView: ContentView(model: model).preferredColorScheme(.light))
    w.setContentSize(NSSize(width: 1300, height: 900))
    w.makeKeyAndOrderFront(nil)
    w.setFrameOrigin(NSPoint(x: -6000, y: -6000))
    w.ignoresMouseEvents = true
    var failed: [String] = []
    func expect(_ ok: Bool, _ what: String) {
        print((ok ? "ok   " : "FAIL ") + what)
        if !ok { failed.append(what) }
    }
    /// The middle of the slide's cell showing `words`, in the window (the biggest such, not the strip's).
    func cell(_ words: String) -> NSPoint? {
        let found = all(w.contentView!).compactMap { $0 as? SlideWords }.filter { $0.text.string == words && $0.window != nil }
        guard let v = found.max(by: { $0.bounds.width < $1.bounds.width }) else { return nil }
        let r = v.convert(v.bounds, to: nil)
        return NSPoint(x: r.midX, y: r.midY)
    }
    func table() -> SlideBlock? { model.slidePlan.pages.joined().first { $0.role == "table" } }
    func colours() -> [[String]] {
        table()?.cells.map { $0.map { $0.map { $0.color.map { String(format: "%06X", $0) } ?? "-" }.joined(separator: ",") } } ?? []
    }
    func typeText(_ text: String) { for ch in text { key(w, String(ch)) } }
    /// The pointer resting on the slide at `p`: what the card's dwell timer then does (the check's
    /// window never has the real pointer), so the card that edits is there for the clicks.
    func rest(_ p: NSPoint) async {
        for column in all(w.contentView!).compactMap({ $0 as? SlideColumn }) {
            for card in all(column).compactMap({ $0 as? SlideColumn.Card }) where !card.live && card.convert(card.bounds, to: nil).contains(p) {
                column.wake(card)
            }
        }
        await wait(0.4)
    }

    Task { @MainActor in
        await wait(0.2)
        await model.start()
        await wait(1)
        model.draft = "# 表格頁\n\n| 名稱 | 數值 |\n| --- | --- |\n| <span style=\"color:#C0392B\">甲乙</span> | 12 |\n| 丙丁 | 34 |\n"
        await wait(2)
        shot(w, shots + "/0-table.png")

        // 1. Double-click a cell, type, Return: the paper's cell changes; its colour stays on the words.
        guard let red = cell("甲乙") else { print("FAIL no cell 甲乙 on the slide"); exit(1) }
        await rest(red)
        click(w, red, count: 2)
        await wait(0.5)
        let typing = w.firstResponder is NSTextView
        expect(typing && model.tableCellEditing?.row == 1 && model.tableCellEditing?.column == 0,
               "double-click on a cell types into it (editing \(String(describing: model.tableCellEditing)), responder \(type(of: w.firstResponder)))")
        shot(w, shots + "/1-typing.png")
        typeText("丁")
        key(w, "\r", code: 36)
        await wait(0.6)
        expect(model.draft.contains("| <span style=\"color:#C0392B\">甲乙丁</span> | 12 |"), "typed words go into the paper's cell, its colour kept: \(model.draft.components(separatedBy: "\n")[4])")
        expect(model.tableCellEditing == nil && table()?.cells[1][0].map(\.text).joined() == "甲乙丁", "Return ends the edit and the slide shows the words")

        // 2. Replace a plain cell's words, with a `|` in them.
        guard let plain = cell("丙丁") else { print("FAIL no cell 丙丁"); exit(1) }
        await rest(plain)
        click(w, plain, count: 2)
        await wait(0.5)
        if let editor = w.firstResponder as? NSTextView { editor.selectAll(nil) }
        typeText("A|B")
        key(w, "\r", code: 36)
        await wait(0.6)
        expect(model.draft.contains("| A\\|B | 34 |") && table()?.cells.count == 3 && table()?.cells[2][0].map(\.text).joined() == "A|B",
               "a plain cell's words replaced, a `|` kept as a character: \(model.draft.components(separatedBy: "\n")[5])")

        // 3. Esc leaves the cell unchanged.
        guard let number = cell("34") else { print("FAIL no cell 34"); exit(1) }
        await rest(number)
        click(w, number, count: 2)
        await wait(0.5)
        typeText("99")
        key(w, "\u{1B}", code: 53)
        await wait(0.6)
        expect(model.draft.contains("| A\\|B | 34 |") && model.tableCellEditing == nil, "Esc leaves the cell as it was")

        // 4. The colour, while typing in a cell: that cell's words.
        guard let twelve = cell("12") else { print("FAIL no cell 12"); exit(1) }
        await rest(twelve)
        click(w, twelve, count: 2)
        await wait(0.5)
        model.setColor("1E6FD9")
        await wait(0.3)
        key(w, "\r", code: 36)
        await wait(0.6)
        expect(model.draft.contains("| <span style=\"color:#1E6FD9\">12</span> |") && colours().count == 3 && colours()[1][1] == "1E6FD9"
               && colours()[2][1] == "-", "colour while typing in a cell: that cell only \(colours())")

        // 5. The colour with the table picked (one click): every cell's words; still a table.
        guard let head = cell("名稱") else { print("FAIL no cell 名稱"); exit(1) }
        await rest(head)
        click(w, head)
        await wait(0.5)
        let picked = model.pickedBlocks.first?.role == "table"
        expect(picked, "one click on the table picks it (the cell watcher is not in the way)")
        model.setColor("2E7D32")
        await wait(0.6)
        let all = colours().flatMap { $0 }
        expect(picked && table() != nil && table()?.cells.count == 3 && all.count == 6 && all.allSatisfy { $0 == "2E7D32" },
               "colour with the table picked: every cell, still a table (picked \(picked), \(colours()))")
        expect(model.draft.hasPrefix("# 表格頁\n\n| <span") && model.draft.contains("\n| --- | --- |\n"), "the table's Markdown stays a table:\n\(model.draft)")
        model.undo.undo()
        await wait(0.4)
        expect(colours().flatMap { $0 }.filter { $0 == "2E7D32" }.isEmpty, "one undo takes the table's colour off \(colours())")
        shot(w, shots + "/2-after.png")

        print(failed.isEmpty ? "RESULT PASS" : "RESULT FAIL \(failed.count)")
        exit(failed.isEmpty ? 0 : 1)
    }
    app.run()
}}
