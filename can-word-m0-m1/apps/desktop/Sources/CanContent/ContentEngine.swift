import Foundation

struct Revision: Decodable, Identifiable, Sendable {
    let id: String
    let parent: String?
}

struct ContentSnapshot: Decodable, Sendable {
    let revision: Revision
    let text: String
}

struct Branch: Decodable, Identifiable, Sendable {
    var id: String { name }
    let name: String
    let head: String
}

struct Checkpoint: Decodable, Sendable {
    let name: String
    let revision: String
}

struct Catalog: Decodable, Sendable {
    let branches: [Branch]
    let checkpoints: [Checkpoint]
    let references: [String]
}

struct Quote: Decodable, Identifiable, Sendable {
    var id: String { name }
    let name: String
    let address: String
    let mode: String
    let status: String
    let selection: Selection?
    let external: ExternalSelection?
    let text: String?

    struct Selection: Decodable, Sendable {
        let revision: String
        let start: Int
        let end: Int
    }
    struct ExternalSelection: Decodable, Sendable {
        let source: String
        let fingerprint: String
    }
}

struct SearchHit: Decodable, Identifiable, Sendable {
    var id: String { "\(branch ?? source ?? revision ?? ""):\(start):\(end)" }
    let branch: String?
    let source: String?
    let revision: String?
    let fingerprint: String?
    let start: Int
    let end: Int
    let context: String
    let selectable: Bool
}

struct SearchResult: Decodable, Sendable {
    let hits: [SearchHit]
    let truncated: Bool
}

struct SourceRecord: Decodable, Sendable, Identifiable {
    let id: String
    let kind: String
    let label: String
    let parent_revision: String?
    let path: String?
}

struct ContentOrigin: Decodable, Sendable {
    let source: SourceRecord
}

struct ComposedPage: Decodable, Sendable {
    let text: String
    let embeds: [Embedded]

    struct Embedded: Decodable, Sendable, Identifiable {
        var id: String { slot }
        let slot: String
        let name: String
        let status: String
        let text: String?
    }
}

struct PackReport: Decodable, Sendable {
    let digest: String
    let records: Int
}


struct ContentPatch: Encodable, Sendable {
    let start: Int
    let end: Int
    let text: String

    // Character boundaries keep Swift editing coordinates compatible with Rust's byte ranges.
    // Compare the UTF-8 bytes so canonical-equivalent spellings can still be edited.
    static func between(_ base: String, _ edited: String) -> Self? {
        var beforeStart = base.startIndex
        var afterStart = edited.startIndex
        var startUnits = 0
        while beforeStart < base.endIndex, afterStart < edited.endIndex {
            let nextBefore = base.index(after: beforeStart)
            let nextAfter = edited.index(after: afterStart)
            let prefix = base[beforeStart..<nextBefore].utf8
            guard prefix.elementsEqual(edited[afterStart..<nextAfter].utf8) else { break }
            startUnits += base[beforeStart..<nextBefore].utf16.count
            beforeStart = nextBefore
            afterStart = nextAfter
        }
        if beforeStart == base.endIndex, afterStart == edited.endIndex { return nil }

        var beforeEnd = base.endIndex
        var afterEnd = edited.endIndex
        var suffixUnits = 0
        while beforeEnd > beforeStart, afterEnd > afterStart {
            let previousBefore = base.index(before: beforeEnd)
            let previousAfter = edited.index(before: afterEnd)
            let suffix = base[previousBefore..<beforeEnd].utf8
            guard suffix.elementsEqual(edited[previousAfter..<afterEnd].utf8) else { break }
            suffixUnits += base[previousBefore..<beforeEnd].utf16.count
            beforeEnd = previousBefore
            afterEnd = previousAfter
        }
        return Self(start: startUnits, end: base.utf16.count - suffixUnits, text: String(edited[afterStart..<afterEnd]))
    }
}

enum DemoError: LocalizedError {
    case missingEngine
    case invalidResponse
    case invalidSelection
    case engine(code: String, message: String)

    var errorDescription: String? {
        switch self {
        case .missingEngine: "找不到 App 內附的 CAN CONTENT 引擎。"
        case .invalidResponse: "引擎回應無法讀取。"
        case .invalidSelection: "請選取完整文字，包括組合字和 Emoji。"
        case .engine(let code, let message):
            switch code {
            case "revision_conflict": "這個分支已有較新的版本。請保留草稿並重新讀取分支。"
            case "layout_conflict": "布局已在其他視窗變更。請按「重新讀取」後再調整。"
            default: message
            }
        }
    }
}

struct ContentEngine: Sendable {
    let workspace: URL
    private let session: NativeContentSession

    init(workspace: URL) {
        self.workspace = workspace
        session = NativeContentSession(workspace: workspace)
    }

    static func bundled() -> Self {
        let env = ProcessInfo.processInfo.environment
        let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let root = env["CAN_CONTENT_DEMO_HOME"].map { URL(fileURLWithPath: $0, isDirectory: true) }
            ?? appSupport.appendingPathComponent("CAN CONTENT", isDirectory: true)
        return Self(workspace: root.appendingPathComponent("workspace", isDirectory: true))
    }

    func createWorkspace() throws {
        let _: Acknowledgement = try call("init")
    }

    func catalog() throws -> Catalog { try call("catalog") }

    func inspect(branch: String) throws -> BranchView {
        let snapshot: ContentSnapshot = try call("read", ["--branch", branch])
        let history: History = try call("history", ["--from", snapshot.revision.id])
        return BranchView(snapshot: snapshot, history: history.revisions, detail: try detail(snapshot.revision.id))
    }

    func snapshot(revision: String) throws -> ContentSnapshot {
        try call("read", ["--revision", revision])
    }

    func save(branch: String, base: String, patch: ContentPatch) throws -> Revision {
        let answer: Commit = try session.request([
            "action": "edit_utf16", "branch": branch, "expected": base,
            "start": patch.start, "end": patch.end, "text": patch.text
        ])
        return answer.revision
    }

    func byteRange(revision: String, selection: NSRange) throws -> Range<Int> {
        let result: Coordinates = try session.request([
            "action": "selection", "revision": revision,
            "start": selection.location, "end": NSMaxRange(selection)
        ])
        return result.start..<result.end
    }

    func importFile(_ file: URL, branch: String) throws {
        let _: Commit = try session.request(["action": "migrate", "branch": branch, "source": file.path])
    }

    func projection(branch: String, revision: String) throws -> ManagedProjection {
        let staging = FileManager.default.temporaryDirectory
            .appendingPathComponent("CAN CONTENT projection-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: false,
                                                attributes: [.posixPermissions: 0o700])
        do {
            let destination = staging.appendingPathComponent("document", isDirectory: true)
            let checkout: ProjectionReport = try session.request([
                "action": "checkout", "revision": revision, "destination": destination.path
            ])
            return ManagedProjection(engine: self, branch: branch, checkout: checkout, staging: staging)
        } catch {
            try? FileManager.default.removeItem(at: staging)
            throw error
        }
    }

    func commitProjection(branch: String, revision: String, markdown: String, root: URL) throws -> Revision {
        let answer: Commit = try session.request([
            "action": "commit_projection", "branch": branch, "expected": revision,
            "markdown": markdown, "assets_root": root.path
        ])
        return answer.revision
    }

    func exportDOCX(revision: String, to destination: URL) throws {
        let _: Acknowledgement = try session.request([
            "action": "export_docx", "revision": revision, "destination": destination.path
        ])
    }

    func rollback(revision: String, to destination: URL) throws {
        let _: Acknowledgement = try session.request([
            "action": "rollback", "revision": revision, "destination": destination.path
        ])
    }

    func createBranch(_ name: String, from revision: String) throws {
        let _: Acknowledgement = try call("branch", ["--name", name, "--from", revision])
    }

    func checkpoint(_ name: String, from revision: String) throws {
        let _: Acknowledgement = try call("checkpoint", ["--name", name, "--from", revision])
    }

    func pin(_ name: String, from revision: String, range: Range<Int>) throws -> Quote {
        try call("reference", [
            "--name", name, "--from", revision, "--start", String(range.lowerBound), "--end", String(range.upperBound)
        ])
    }

    func follow(_ name: String, branch: String, revision: String, range: Range<Int>) throws -> Quote {
        try call("reference", ["--mode", "live", "--name", name, "--branch", branch, "--expected", revision,
                               "--start", String(range.lowerBound), "--end", String(range.upperBound)])
    }

    func copy(_ name: String, from revision: String, range: Range<Int>) throws {
        let _: Commit = try call("copy", ["--name", name, "--from", revision,
                                        "--start", String(range.lowerBound), "--end", String(range.upperBound)])
    }

    func quoteExternal(_ name: String, hit: SearchHit) throws -> Quote {
        guard let source = hit.source, let fingerprint = hit.fingerprint else { throw DemoError.invalidSelection }
        return try call("reference", ["--mode", "external", "--name", name, "--source", source,
                                      "--fingerprint", fingerprint, "--start", String(hit.start), "--end", String(hit.end)])
    }

    func search(_ query: String) throws -> SearchResult { try call("search", [query, "--limit", "50"]) }

    func rebuildIndex() throws {
        let _: Acknowledgement = try call("reindex")
    }

    func sources() throws -> [SourceRecord] {
        let answer: Sources = try call("sources")
        return answer.sources
    }

    func track(_ file: URL, replacing id: String?) throws -> SourceRecord {
        if let id { return try call("relocate", [id, "--path", file.path]) }
        return try call("track", [file.path])
    }

    func detail(_ revision: String) throws -> RevisionDetail {
        let composed: ComposedPage = try call("compose", ["--revision", revision])
        let origin: ContentOrigin = try call("origin", ["--from", revision])
        return RevisionDetail(page: composed, origin: origin)
    }

    func updateEmbeds(_ operation: String, branch: String, base: String, arguments: [String]) throws -> Revision {
        let answer: Commit = try call(operation, arguments + ["--branch", branch, "--expected", base])
        return answer.revision
    }

    func pack(to file: URL) throws -> PackReport { try call("pack", ["--out", file.path]) }

    func verifyPack(_ file: URL) throws -> PackReport { try call("verify", location: file) }

    func restore(_ file: URL, to output: URL) throws -> PackReport {
        try call("restore", ["--out", output.path], location: file)
    }

    func quote(_ name: String) throws -> Quote { try call("resolve", [name]) }

    func verify() throws {
        let _: Acknowledgement = try call("verify")
    }

    func blank(branch:String) throws {
        try temporaryFile(Data()) { file in
            let _: Commit = try call("import", [file.path, "--branch", branch])
        }
    }

    func prepareWorkspace() throws {
        try FileManager.default.createDirectory(at: workspace.deletingLastPathComponent(), withIntermediateDirectories: true)
        if !FileManager.default.fileExists(atPath: workspace.appendingPathComponent("content.sqlite").path) {
            try createWorkspace()
        }
        if try catalog().branches.isEmpty { try blank(branch: "main") }
    }

    /// mode is original, preserve (patched original), new, or rebuilt (the original could not take the edit).
    struct SlideExport: Decodable { let mode: String; let reason: String? }

    @discardableResult
    func exportSlides(revision: String, to url: URL, rebuild: Bool) throws -> SlideExport {
        try session.request(["action":"export_pptx", "revision":revision, "destination":url.path, "rebuild":rebuild])
    }

    func exportFolder(revision: String, to url: URL) throws {
        let _: ProjectionReport = try session.request(["action":"checkout", "revision":revision, "destination":url.path])
    }

    func prepareSample() throws {
        let files = FileManager.default
        guard !files.fileExists(atPath: workspace.path) else { return }
        let home = workspace.deletingLastPathComponent()
        try files.createDirectory(at: home, withIntermediateDirectories: true)
        let staging = home.appendingPathComponent(".sample-\(UUID().uuidString)", isDirectory: true)
        let sample = Self(workspace: staging)
        defer { try? files.removeItem(at: staging) }
        let _: Acknowledgement = try sample.call("init")
        try temporaryFile(Data(Self.firstDraft.utf8)) { file in
            let _: Commit = try sample.call("import", [file.path, "--branch", "main"])
        }
        let first = try sample.inspect(branch: "main").snapshot
        try sample.checkpoint("first-draft", from: first.revision.id)
        try sample.createBranch("exhibition", from: first.revision.id)

        let lead = "同一份材料，可以有不只一種讀法。"
        guard let patch = ContentPatch.between(first.text, lead + first.text.dropFirst(Self.opening.count)) else {
            throw DemoError.invalidResponse
        }
        _ = try sample.save(branch: "main", base: first.revision.id, patch: patch)
        let exhibition = "從入口的第一張標籤開始。" + first.text.dropFirst(Self.opening.count)
        if let patch = ContentPatch.between(first.text, exhibition) {
            _ = try sample.save(branch: "exhibition", base: first.revision.id, patch: patch)
        }
        if let sentence = first.text.range(of: "每一次重排，都可以保留原來的脈絡。") {
            let start = first.text[..<sentence.lowerBound].utf8.count
            _ = try sample.pin("working-note", from: first.revision.id,
                               range: start..<(start + first.text[sentence].utf8.count))
        }
        // Only seed the disposable sample. Existing and imported workspaces
        // acquire writable objects solely through an explicit user selection.
        let current = try sample.inspect(branch: "main").snapshot
        for (key, phrase) in [("sound", "展覽現場的聲音"), ("notes", "散落的訪談句子"),
                              ("observations", "回程時才補寫的觀察"), ("proposal", "展覽提案")] {
            if let range = current.text.range(of: phrase) {
                _ = try sample.shareSelection(key, branch: "main", revision: current.revision.id,
                                              range: NSRange(range, in: current.text))
            }
        }
        try sample.verify()
        sample.session.close()
        do {
            try files.moveItem(at: staging, to: workspace)
        } catch let error as CocoaError where error.code == .fileWriteFileExists {
            // Another launch completed initialization while this copy was being seeded.
            try verify()
        }
    }

    private func call<T: Decodable>(_ operation: String, _ arguments: [String] = [], location: URL? = nil) throws -> T {
        if let location { return try NativeContentSession.path(operation, at: location, arguments: arguments) }
        if operation == "init" { return try NativeContentSession.path(operation, at: workspace, arguments: arguments) }
        return try session.request(["action": "command", "operation": operation, "arguments": arguments])
    }

    private func temporaryFile<T>(_ data: Data, _ use: (URL) throws -> T) throws -> T {
        let file = FileManager.default.temporaryDirectory
            .appendingPathComponent("can-content-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: file) }
        try data.write(to: file, options: .withoutOverwriting)
        return try use(file)
    }

    private struct Acknowledgement: Decodable {}
    private struct Commit: Decodable { let revision: Revision }
    private struct Sources: Decodable { let sources: [SourceRecord] }
    private struct History: Decodable { let revisions: [Revision] }
    private struct Coordinates: Decodable {
        let start: Int
        let end: Int
    }

    private static let opening = "同一份材料，可以從不同的位置開始閱讀。"
    private static let firstDraft = """
    \(opening)

    一開始只是一頁筆記：展覽現場的聲音、散落的訪談句子，以及回程時才補寫的觀察。把它們留在一起，是為了日後還能看見一句話從哪裡來。

    每一次重排，都可以保留原來的脈絡。要寫成文章時，可以從觀察開始；要寫成展覽提案時，也許先問觀眾在哪裡停留。兩個方向都從同一份材料出發。

    | 現場材料 | 數量 |
    | --- | ---: |
    | 錄音 | 12 |
    | 訪談 | 6 |

    試著在表格裡把錄音數量改成 15，再切換到畫布，找到同一個數字。按 ⌘S 儲存。
    """
}

struct BranchView: Sendable {
    let snapshot: ContentSnapshot
    let history: [Revision]
    let detail: RevisionDetail
}

struct RevisionDetail: Sendable {
    let page: ComposedPage
    let origin: ContentOrigin
}

struct MappedObject: Decodable, Identifiable, Sendable {
    enum Kind: String, Decodable, Sendable {
        case text, cell
        case textBox = "text-box"
    }

    let id: String
    let link: String
    let kind: Kind
    let branch: String?
    let writable: Bool
}

struct ObjectProjection: Decodable, Sendable {
    let object: MappedObject
    let source: Quote
    let editable: Bool
}

extension ContentEngine {
    func bindObject(to quote: Quote, kind: MappedObject.Kind, writeSource: Bool = false) throws -> ObjectProjection {
        var args = [quote.address, "--kind", kind.rawValue]
        if writeSource {
            guard let revision = quote.selection?.revision else { throw DemoError.invalidSelection }
            args += ["--write-source", "--expected", revision]
        }
        return try call("bind-object", args)
    }

    func mappedObjects() throws -> [MappedObject] {
        struct List: Decodable { let objects: [MappedObject] }
        let result: List = try call("objects")
        return result.objects
    }

    func projectObject(_ id: String, at revision: String? = nil) throws -> ObjectProjection {
        var args = [id]
        if let revision { args += ["--revision", revision] }
        return try call("project", args)
    }

    /// Use the actual displayed version. Never fetch a newer head to retry a stale draft.
    func editObject(_ view: ObjectProjection, range: NSRange? = nil, text: String) throws -> ObjectProjection {
        guard view.editable, let revision = view.source.selection?.revision else { throw DemoError.invalidSelection }
        var args = [view.object.id, "--expected", revision, "--text", text]
        if let range {
            guard range.location != NSNotFound, range.location >= 0, range.length >= 0,
                  range.length <= Int.max - range.location else { throw DemoError.invalidSelection }
            args += ["--start-utf16", String(range.location), "--end-utf16", String(NSMaxRange(range))]
        }
        return try call("edit-object", args)
    }
}

struct Placement: Codable, Identifiable, Equatable, Sendable {
    let id: String
    var page: Int
    var x: Int
    var y: Int
}

struct BranchForm: Decodable, Sendable {
    let revision: String
    let version: Int
    let items: [Placement]
    let projections: [ObjectProjection]
}

extension ContentEngine {
    func branchForm(branch: String, revision: String) throws -> BranchForm {
        try call("form", ["--branch", branch, "--expected", revision])
    }

    func shareSelection(_ name: String, branch: String, revision: String, range: NSRange) throws -> BranchForm {
        let bytes = try byteRange(revision: revision, selection: range)
        return try call("share", ["--branch", branch, "--expected", revision, "--name", name,
                                  "--start", String(bytes.lowerBound), "--end", String(bytes.upperBound)])
    }

    func saveLayout(branch: String, form: BranchForm, items: [Placement]) throws -> Int {
        struct LayoutResult: Decodable { let version: Int }
        let json = String(decoding: try JSONEncoder().encode(items), as: UTF8.self)
        let result: LayoutResult = try call("save-layout", ["--branch", branch, "--expected", form.revision,
                                                            "--base", String(form.version), "--items", json])
        return result.version
    }
}

extension ContentEngine {
    func sheetLayout(branch: String, revision: String) throws -> SheetLayout {
        try session.request(["action": "sheet_layout", "branch": branch, "expected": revision])
    }

    func saveSheet(branch: String, revision: String, base: Int, items: [BoxPosition],
                   patch: ContentPatch?, imageRoot:URL? = nil, images:[String] = []) throws -> SheetCommit {
        var request: [String: Any] = [
            "action": "save_sheet", "branch": branch, "expected": revision, "base": base,
            "items": try JSONSerialization.jsonObject(with: JSONEncoder().encode(items))
        ]
        if let imageRoot, !images.isEmpty {
            request["image_root"] = imageRoot.path
            request["images"] = images
        }
        if let patch {
            request["patch"] = ["start": patch.start, "end": patch.end, "text": patch.text] as [String: Any]
        }
        return try session.request(request)
    }
}
