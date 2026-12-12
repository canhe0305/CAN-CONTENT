import Foundation

@main
struct FormSmoke {
    @MainActor static func main() async throws {
        let files = FileManager.default
        let root = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try files.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? files.removeItem(at: root) }
        let sample = DemoWorkspace(engine: ContentEngine(workspace: root.appendingPathComponent("sample")))
        await sample.load()
        await sample.switchLinkedForm(.canvas)
        guard sample.form?.items.count == 4 else { throw DemoError.invalidResponse }
        let workspace = root.appendingPathComponent("workspace")
        let input = root.appendingPathComponent("draft.md")
        let original = "🌳 8000 / 8000\r\n"
        try Data(original.utf8).write(to: input)
        let engine = ContentEngine(workspace: workspace)
        try engine.createWorkspace()
        try engine.importFile(input, branch: "main")
        let model = DemoWorkspace(engine: engine)
        await model.load()
        guard let first = model.snapshot?.revision.id else { throw DemoError.invalidResponse }
        model.selection = NSRange(location: 10, length: 4)
        await model.runAction(.share, name: "budget")
        guard model.mode == .table, model.form?.items.count == 1 else { throw DemoError.invalidResponse }
        await model.switchForm(.text)
        model.selection = NSRange(location: 0, length: 2)
        await model.runAction(.share, name: "photo")
        await model.switchLinkedForm(.canvas)
        guard let canvas = model.form, canvas.items.count == 2 else { throw DemoError.invalidResponse }
        var items = canvas.items
        items.reverse()
        items[0].x = 400
        items[0].y = 500
        await model.saveLayout(items, base: canvas)
        await model.switchLinkedForm(.table)
        guard model.form?.items == items, model.form?.version == 1, model.snapshot?.revision.id == first,
              let cost = model.form?.projections.first(where: { $0.source.name == "budget" }),
              await model.commitObject(cost, text: "9000") else { throw DemoError.invalidResponse }
        guard model.mode == .table, model.snapshot?.text == "🌳 8000 / 9000\r\n",
              model.snapshot?.revision.id != first, model.form?.items == items else { throw DemoError.invalidResponse }
        await model.switchForm(.text)
        model.draft += "unsaved"
        await model.switchLinkedForm(.canvas)
        guard model.mode == .text, model.dirty, model.error != nil else { throw DemoError.invalidResponse }
        let reopened = DemoWorkspace(engine: ContentEngine(workspace: workspace))
        await reopened.load()
        await reopened.switchLinkedForm(.canvas)
        guard reopened.form?.items == items,
              reopened.form?.projections.first?.source.text == "9000",
              try Data(contentsOf: input) == Data(original.utf8) else { throw DemoError.invalidResponse }
        await reopened.selectRevision(Revision(id: first, parent: nil))
        guard reopened.mode == .text, !reopened.isHead, reopened.snapshot?.text == original else {
            throw DemoError.invalidResponse
        }
        try reopened.engine.verify()
        print("Swift workspace OK. Text / table / canvas, two selections, layout save, content edit, draft guard, reopen and history.")
    }
}
