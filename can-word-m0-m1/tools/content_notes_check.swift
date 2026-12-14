// Speaker notes are one picture at every card width, only scaled: a click on the pencil or on a
// sentence's "+ 放上投影片" reaches it when the notes are drawn larger or smaller.
//
//   sh tools/content_check_build.sh tools/content_notes_check.swift "$S/notes/check"
import AppKit
@main struct H { @MainActor static func main() {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    var fails = 0
    for width in [1040.0, 400.0] {
        let v = NotesView()
        var got: [String] = []
        v.actions.edit = { got.append("edit \($0)") }
        v.actions.put = { got.append("put \($0)") }
        v.set(lines: [NoteLine(tag: "全文", text: "甲句。乙句。", sentences: ["甲句。", "乙句。"], line: 7, help: "")], prompt: false, canWrite: true, canEdit: true)
        let h = v.height(width)
        let w = NSWindow(contentRect: NSRect(x: -6000, y: -6000, width: width, height: h), styleMask: [.borderless], backing: .buffered, defer: false)
        w.contentView = NSView(frame: NSRect(x: 0, y: 0, width: width, height: h))
        v.frame = NSRect(x: 0, y: 0, width: width, height: h)
        w.contentView!.addSubview(v)
        w.orderFront(nil)
        let k = width / NotesView.reference
        // At `reference` the pencil sits 14 + 16 + 8 from the right, the first line 10 + header + 8 down.
        func click(_ laidX: CGFloat, _ laidY: CGFloat) {
            let p = v.convert(NSPoint(x: laidX * k, y: laidY * k), to: nil)
            let e = NSEvent.mouseEvent(with: .leftMouseDown, location: p, modifierFlags: [], timestamp: 0, windowNumber: w.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
            v.mouseDown(with: e)
        }
        // Find the pencil and the second sentence's link by scanning the laid-out width (in reference points).
        for y in stride(from: 0.0, through: Double(h / k), by: 1) where got.count < 1 { click(NotesView.reference - 14 - 16 - 8 - 6, y) }
        for y in stride(from: 0.0, through: Double(h / k), by: 1) {
            for x in stride(from: NotesView.reference - 140, through: NotesView.reference - 40, by: 4) { click(x, y) }
        }
        let edits = Set(got.filter { $0.hasPrefix("edit") }), puts = Set(got.filter { $0.hasPrefix("put") })
        let ok = edits == ["edit 7"] && puts == ["put 甲句。", "put 乙句。"]
        if !ok { fails += 1 }
        print("\(ok ? "ok  " : "FAIL") width \(Int(width)) (×\(String(format: "%.2f", k)), \(Int(h)) tall): \(edits.sorted()) \(puts.sorted())")
        w.orderOut(nil)
    }
    print(fails == 0 ? "RESULT PASS" : "RESULT FAIL")
    exit(fails == 0 ? 0 : 1)
}}
