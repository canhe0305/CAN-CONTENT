import AppKit
import Foundation
import CanContentKit
import CanContentCore
import CanContentWord
import CanContentSlides

@MainActor
enum DemoSmoke {
    static func run(_ model: DemoWorkspace) async {
        do {
            try await verify(model)
            print("CAN CONTENT smoke passed: import, Unicode edit, saved history, branch isolation, live and fixed references, search, provenance and verified backup/restore.")
            exit(0)
        } catch {
            FileHandle.standardError.write(Data("\(model.error ?? error.localizedDescription)\n".utf8))
            exit(1)
        }
    }

    private static func verify(_ model: DemoWorkspace) async throws {
        // Smoke writes only to an explicitly supplied disposable workspace.
        try require(ProcessInfo.processInfo.environment["CAN_CONTENT_DEMO_HOME"] != nil, "Smoke requires CAN_CONTENT_DEMO_HOME.")
        await model.load()
        try require(model.catalog.branches.count == 2 && model.history.count == 2, "The sample did not open.")
        guard let oldest = model.history.last else { throw Failure("Sample history is missing.") }
        let mainText = model.draft
        await model.selectRevision(oldest)
        try require(!model.canWrite && model.draft != mainText, "Old revision did not open read-only.")
        await model.runAction(.branch, name: "smoke-branch")
        try require(model.canWrite && model.branch == "smoke-branch", "Could not branch from history.")
        let editor = try await editor(for: model)
        let insertion = "e\u{301} 👩🏽‍💻\r\n"
        let extended = insertion + model.draft
        editor.insertText(insertion, replacementRange: NSRange(location: 0, length: 0))
        try require(model.draft.utf8.elementsEqual(extended.utf8), "The native editor lost an edit.")
        let saved = await model.save()
        try require(saved && !model.dirty, "Unicode edit did not save.")
        guard let revision = model.snapshot?.revision.id else { throw Failure("Saved revision is missing.") }
        let selectedText = "👩🏽‍💻"
        guard let range = model.draft.range(of: selectedText) else { throw Failure("Unicode selection is missing.") }
        let selectedRange = NSRange(range, in: model.draft)
        editor.setSelectedRange(selectedRange)
        try require(model.selection == selectedRange, "The native editor lost the selection.")
        await model.runAction(.reference, name: "smoke-quote")
        try require(model.quote?.text == selectedText && model.quote?.selection?.revision == revision, "Fixed reference was not created.")
        await model.runAction(.live, name: "smoke-follow")
        try require(model.quote?.text == selectedText && model.quote?.mode == "live", "Live reference was not registered.")
        let editableView = try await self.editor(for: model)
        editableView.insertText("海洋", replacementRange: selectedRange)
        try require(model.dirty && model.draft.contains("海洋"), "The live edit did not reach the draft.")
        let changed = await model.save()
        try require(changed, "Selected text could not be edited through the native editor.")
        await model.selectQuote("smoke-follow")
        try require(model.quote?.text == "海洋", "Live selection did not follow the edit.")
        await model.switchBranch("main")
        await model.insertQuote()
        let embeddedRevision = model.snapshot?.revision.id
        try require(model.detail?.page.embeds.first?.text == "海洋" && model.draft == mainText,
                    "Read-only embed did not create a target version.")
        await model.switchBranch("smoke-branch")
        try require(model.checkpointName(revision) == nil, "Unexpected initial checkpoint.")
        let old = Revision(id: revision, parent: nil)
        await model.selectRevision(old)
        await model.runAction(.checkpoint, name: "smoke-v1")
        try require(model.checkpointName(revision) == "smoke-v1", "Checkpoint was not listed.")
        await model.switchBranch("smoke-branch")
        model.draft = "é Second version"
        let rewritten = await model.save()
        try require(rewritten, "Source branch could not be rewritten.")
        await model.selectQuote("smoke-quote")
        try require(model.quote?.text == selectedText, "Pinned text changed along with the branch.")
        await model.switchBranch("main")
        try require(model.draft == mainText, "Main branch changed during the smoke.")

        let scratch = FileManager.default.temporaryDirectory.appendingPathComponent("CAN CONTENT smoke-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: scratch) }
        let original = scratch.appendingPathComponent("測試 Markdown.md")
        let originalText = Data("匯入的原始資料\r\n第二行".utf8)
        try originalText.write(to: original, options: .withoutOverwriting)
        await model.importFile(original)
        try require(Data(model.draft.utf8) == originalText, "Imported text changed.")
        try require(Data(contentsOf: original) == originalText, "Source file was modified.")

        try require(model.detail?.origin.source.label == "測試 Markdown.md", "The imported file lost its provenance.")
        _ = try model.engine.track(original, replacing: nil)
        await model.search("匯入")
        try require(model.searchResult?.hits.count == 2, "CJK search did not find the document and external source.")
        guard let external = model.searchResult?.hits.first(where: { $0.source != nil }) else {
            throw Failure("External search result has no source identity.")
        }
        model.externalHit = external
        await model.runAction(.external, name: "smoke-external")
        try require(model.quote?.text == "匯入", "External reference from the search range failed.")
        let pack = scratch.appendingPathComponent("workspace.canpack")
        let restored = scratch.appendingPathComponent("restored", isDirectory: true)
        let backedUp = await model.backup(to: pack)
        try require(backedUp, "App backup failed.")
        let manifest = try model.engine.verifyPack(pack)
        let resumed = await model.restore(pack, to: restored)
        try require(resumed && model.engine.workspace == restored && manifest.records > 0, "App restore failed.")
        try require(model.snapshot?.revision.id == embeddedRevision &&
                    model.detail?.page.embeds.first?.text == "海洋", "Historical dependency changed in the recovered App.")
        await model.selectQuote("smoke-external")
        try require(model.quote?.status == "inaccessible", "Restored archive enabled an external path.")
        let reopened = DemoWorkspace(engine: model.engine)
        await reopened.load()
        await reopened.switchBranch("smoke-branch")
        try require(reopened.draft == "é Second version", "Edited branch did not reopen.")
        await reopened.selectQuote("smoke-quote")
        try require(reopened.quote?.text == selectedText, "Reference did not reopen.")
        try model.engine.verify()
        let spelling = ContentPatch.between("e\u{301}", "é")
        try require(spelling?.end == 2 && spelling?.text.utf8.count == 2, "Canonical spellings lost byte identity.")
    }

    private static func editor(for model: DemoWorkspace) async throws -> NSTextView {
        for _ in 0..<100 {
            for window in NSApp.windows {
                if let view = window.contentView.flatMap(findEditor),
                   view.isEditable == model.canWrite,
                   view.string.utf8.elementsEqual(model.draft.utf8) {
                    return view
                }
            }
            try await Task.sleep(for: .milliseconds(10))
        }
        throw Failure("The native editor did not update to the selected revision.")
    }

    private static func findEditor(in view: NSView) -> NSTextView? {
        if let editor = view as? NSTextView, editor.delegate is ContentEditor.Coordinator {
            return editor
        }
        for child in view.subviews {
            if let editor = findEditor(in: child) { return editor }
        }
        return nil
    }

    private struct Failure: LocalizedError {
        let message: String
        init(_ message: String) { self.message = message }
        var errorDescription: String? { message }
    }

    private static func require(_ passed: @autoclosure () throws -> Bool, _ message: String) throws {
        if try !passed() { throw Failure(message) }
    }
}
