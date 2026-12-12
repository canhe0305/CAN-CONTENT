import Foundation

@main
struct SheetSmoke {
    @MainActor static func main() async throws {
        let files = FileManager.default
        let root = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try files.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? files.removeItem(at: root) }
        let sample = DemoWorkspace(engine: ContentEngine(workspace: root.appendingPathComponent("sample")))
        await sample.load()
        await sample.switchForm(.table)
        let sampleCell = Cell(row: 7, col: 1)
        precondition(sample.sheet.value(sampleCell) == "12" && !sample.dirty)
        sample.editCell(sampleCell, text: "15")
        await sample.switchForm(.canvas)
        precondition(sample.sheet.boxes(sample.positions).contains { $0.id == sampleCell } &&
                     sample.sheet.value(sampleCell) == "15" && sample.draft.contains("| 錄音 | 15 |"))
        let original = "🌳\t8000\r\n\r\n8000\ne\u{301}\t\r"
        let markdown = "| 名稱 | 價格 |\r\n| :--- | ---: |\n| A | 80 |\r\n"
        for source in ["", "\r\n", "\n\n", "\t", original, markdown, "x\r\n\ry\n", "a | b\n|a\\|b|"] {
            precondition(FreeSheet(source).text.utf8.elementsEqual(source.utf8))
        }
        var md = FreeSheet(markdown)
        let b2 = Cell(row: 1, col: 1)
        precondition(md.value(b2) == "80" && md.boxes([:]).count == 4)
        try md.put("90", at: b2)
        precondition(md.text.utf8.elementsEqual(markdown.replacingOccurrences(of: "80", with: "90").utf8))
        try md.put("x", at: Cell(row: 1, col: 2))
        precondition(FreeSheet(md.text).value(Cell(row: 1, col: 2)) == "x")
        let a3 = Cell(row: 2, col: 0)
        try md.put("new ", at: a3)
        precondition(md.value(a3) == "new ")
        try md.put("new row", at: a3)
        precondition(FreeSheet(md.text).value(a3) == "new row")
        let before = md.text
        do {
            try md.put("a\tb|c", at: Cell(row: 1, col: 0))
            throw DemoError.invalidResponse
        } catch FreeSheet.SheetError.markdown {}
        precondition(md.text == before)
        var blank = FreeSheet("")
        try blank.put("data", at: b2)
        precondition(blank.text == "\n\tdata" && Cell.column(26) == "AA")
        let input = root.appendingPathComponent("draft.md")
        try Data(original.utf8).write(to: input)
        let workspace = root.appendingPathComponent("workspace")
        let engine = ContentEngine(workspace: workspace)
        try engine.createWorkspace()
        try engine.importFile(input, branch: "main")
        let model = DemoWorkspace(engine: engine)
        await model.load()
        guard let first = model.snapshot?.revision.id else { throw DemoError.invalidResponse }
        await model.switchForm(.table)
        await model.switchForm(.canvas)
        guard !model.dirty, model.mode == .canvas, model.form == nil, model.sheet.boxes([:]).count == 4,
              try engine.branchForm(branch: "main", revision: first).items.isEmpty else { throw DemoError.invalidResponse }
        await model.switchForm(.text)
        model.draft += "未存"
        await model.switchForm(.table)
        guard model.mode == .table, model.sheet.value(Cell(row: 4, col: 0)) == "未存" else { throw DemoError.invalidResponse }
        model.editCell(b2, text: "單價\t數量\r\n90\t兩個\r\n")
        precondition(model.draft == "🌳\t8000\r\n\t單價\t數量\r\n8000\t90\t兩個\ne\u{301}\t\r未存")
        await model.switchForm(.canvas)
        let newCell = Cell(row: model.sheet.nextRow, col: 0)
        let item = BoxPosition(newCell, page: 2, x: 300, y: 320)
        model.editCell(newCell, text: "來自畫布", position: item)
        model.editCell(b2, text: "多行\r\n文字\t標籤")
        precondition(model.sheet.value(b2) == "多行 文字 標籤" &&
                     model.sheet.value(Cell(row: 2, col: 1)) == "90")
        model.editCell(b2, text: "售價")
        await model.switchForm(.table)
        precondition(model.sheet.value(b2) == "售價" && model.sheet.value(newCell) == "來自畫布")
        await model.switchForm(.text)
        guard model.dirty, model.draft.hasSuffix("未存\r\n來自畫布"),
              try engine.snapshot(revision: first).text == original,
              await model.save(), let head = model.snapshot?.revision.id, first != head else {
            throw DemoError.invalidResponse
        }
        await model.switchForm(.canvas)
        let moved = BoxPosition(newCell, page: 2, x: -71, y: 901)
        model.moveBox(moved)
        guard moved.x == 0, moved.y == 720, await model.save(), model.snapshot?.revision.id == head,
              !model.dirty else { throw DemoError.invalidResponse }
        let pack = root.appendingPathComponent("backup.canpack")
        _ = try engine.pack(to: pack)
        let copy = root.appendingPathComponent("restored")
        _ = try engine.restore(pack, to: copy)
        for url in [workspace, copy] {
            let other = DemoWorkspace(engine: ContentEngine(workspace: url))
            await other.load()
            await other.switchForm(.canvas)
            guard other.positions[newCell] == moved, other.draft.utf8.elementsEqual(model.draft.utf8),
                  other.sheet.value(b2) == "售價", other.sheet.boxes(other.positions).contains(moved),
                  try Data(contentsOf: input) == Data(original.utf8) else { throw DemoError.invalidResponse }
            await other.selectRevision(Revision(id: first, parent: nil))
            await other.switchForm(.table)
            precondition(other.mode == .text && !other.canWrite && other.draft == original)
        }
        let stale = DemoWorkspace(engine: ContentEngine(workspace: workspace))
        await stale.load()
        await stale.switchForm(.canvas)
        model.resetPositions()
        guard await model.save() else { throw DemoError.invalidResponse }
        stale.editCell(b2, text: "keep draft")
        stale.moveBox(item)
        guard !(await stale.save()), stale.error != nil, stale.dirty,
              try engine.inspect(branch: "main").snapshot.revision.id == head else { throw DemoError.invalidResponse }
        try engine.verify()
        print("Swift M3.3 OK. Mixed endings, Unicode, Markdown, blank cells, TSV, automatic forms, unsaved round trip, new box, drag bounds, layout-only save, backup, reopen, stale layout and history.")
    }
}
