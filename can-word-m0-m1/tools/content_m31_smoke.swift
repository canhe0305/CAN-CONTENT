import Foundation

/// Exercise the same Swift engine and Rust static library as the desktop app, without NSApplication.
@main
struct MappingSmoke {
    static func main() throws {
        let files = FileManager.default
        let root = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try files.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? files.removeItem(at: root) }
        let workspace = root.appendingPathComponent("workspace")
        let input = root.appendingPathComponent("draft.md")
        let original = "🌳 8000 / 8000\r\n"
        try Data(original.utf8).write(to: input)
        let engine = ContentEngine(workspace: workspace)
        try engine.createWorkspace()
        try engine.importFile(input, branch: "main")
        let initial = try engine.inspect(branch: "main").snapshot
        let bytes = try engine.byteRange(revision: initial.revision.id, selection: NSRange(location: 10, length: 4))
        let quote = try engine.follow("budget", branch: "main", revision: initial.revision.id, range: bytes)
        let cell = try engine.bindObject(to: quote, kind: .cell, writeSource: true)
        let box = try engine.bindObject(to: quote, kind: .textBox)
        let body = try engine.bindObject(to: quote, kind: .text, writeSource: true)
        let edited = try engine.editObject(cell, range: NSRange(location: 0, length: 1), text: "9")
        guard edited.source.text == "9000", !box.editable else { throw DemoError.invalidResponse }
        do {
            _ = try engine.editObject(body, text: "stale")
            throw DemoError.invalidResponse
        } catch DemoError.engine(code: "revision_conflict", message: _) {}
        let reopened = ContentEngine(workspace: workspace)
        let history = try reopened.projectObject(box.object.id, at: initial.revision.id)
        guard try reopened.mappedObjects().count == 3,
              try reopened.projectObject(box.object.id).source.text == "9000",
              try reopened.projectObject(body.object.id).source.text == "9000",
              !history.editable, history.source.text == "8000",
              try reopened.inspect(branch: "main").snapshot.text == "🌳 8000 / 9000\r\n",
              try Data(contentsOf: input) == Data(original.utf8) else { throw DemoError.invalidResponse }
        try reopened.verify()
        print("Swift → Rust OK. Three objects, UTF-16 cell edit, conflict, reopen, historical value and original verified.")
    }
}
