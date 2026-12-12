import AppKit
import Observation
import UniformTypeIdentifiers

enum NamingAction: String, Identifiable {
    case branch, checkpoint, reference

    var id: String { rawValue }
    var title: String {
        switch self {
        case .branch: "建立分支"
        case .checkpoint: "命名版本"
        case .reference: "固定引用選區"
        }
    }
    var placeholder: String {
        switch self {
        case .branch: "例如 new-draft"
        case .checkpoint: "例如 V2"
        case .reference: "例如 opening-line"
        }
    }
}

@MainActor @Observable
final class DemoWorkspace {
    let engine: ContentEngine
    var catalog = Catalog(branches: [], checkpoints: [], references: [])
    var branch = "main"
    var snapshot: ContentSnapshot?
    var history: [Revision] = []
    var document = UUID()
    var draft = ""
    var selection = NSRange(location: 0, length: 0)
    var quote: Quote?
    var busy = false
    var message = ""
    var error: String?

    init(engine: ContentEngine = .bundled()) {
        self.engine = engine
    }

    var isHead: Bool {
        guard let snapshot else { return false }
        return snapshot.revision.id == catalog.branches.first(where: { $0.name == branch })?.head
    }
    var dirty: Bool {
        guard let snapshot else { return false }
        return !snapshot.text.utf8.elementsEqual(draft.utf8)
    }
    var canWrite: Bool { isHead && !busy }
    var canSave: Bool { canWrite && dirty }
    var canPin: Bool { snapshot != nil && !dirty && !busy && selection.length > 0 }
    var title: String {
        branch == "main" || branch == "exhibition" ? "研究筆記" : branch
    }

    func load() async {
        let engine = engine
        guard let (catalog, page, quote) = await perform({
            try engine.prepareSample()
            let catalog = try engine.catalog()
            let page = try engine.inspect(branch: "main")
            let quote = try catalog.references.first.map(engine.quote)
            return (catalog, page, quote)
        }) else { return }
        self.catalog = catalog
        show(page)
        self.quote = quote
    }

    func switchBranch(_ name: String) async {
        guard !busy, await prepareToNavigate() else { return }
        let engine = engine
        guard let (catalog, page) = await perform({ (try engine.catalog(), try engine.inspect(branch: name)) }) else { return }
        self.catalog = catalog
        branch = name
        show(page)
        message = ""
    }

    func selectRevision(_ revision: Revision) async {
        guard !busy, snapshot?.revision.id != revision.id, await prepareToNavigate() else { return }
        let engine = engine
        guard let page = await perform({ try engine.snapshot(revision: revision.id) }) else { return }
        open(page)
        message = ""
    }

    @discardableResult
    func save() async -> Bool {
        guard canWrite, let current = snapshot else { return false }
        guard let patch = ContentPatch.between(current.text, draft) else { return true }
        let engine = engine
        let branch = branch
        let text = draft
        guard let revision = await perform({ try engine.save(branch: branch, base: current.revision.id, patch: patch) }) else {
            return false
        }
        // Record the successful commit before refreshing metadata. A secondary read failure
        // must not leave the editor offering to retry an already committed change.
        snapshot = ContentSnapshot(revision: revision, text: text)
        history.insert(revision, at: 0)
        catalog = Catalog(
            branches: catalog.branches.map { $0.name == branch ? Branch(name: branch, head: revision.id) : $0 },
            checkpoints: catalog.checkpoints,
            references: catalog.references
        )
        message = "已儲存新版本"
        return true
    }

    func runAction(_ action: NamingAction, name: String) async {
        guard !busy, let current = snapshot else { return }
        let engine = engine
        switch action {
        case .branch:
            guard await prepareToNavigate() else { return }
            // Save-and-continue branches from the newly committed head.
            let base = snapshot?.revision.id ?? current.revision.id
            guard let (catalog, page) = await perform({
                try engine.createBranch(name, from: base)
                return (try engine.catalog(), try engine.inspect(branch: name))
            }) else { return }
            self.catalog = catalog
            branch = name
            show(page)
            message = "已建立分支「\(name)」"
        case .checkpoint:
            guard !dirty, let catalog = await perform({
                try engine.checkpoint(name, from: current.revision.id)
                return try engine.catalog()
            }) else { return }
            self.catalog = catalog
            message = "已命名版本「\(name)」"
        case .reference:
            guard canPin, let range = byteSelection(in: current.text) else {
                error = DemoError.invalidSelection.localizedDescription
                return
            }
            guard let (catalog, quote) = await perform({
                let quote = try engine.pin(name, from: current.revision.id, range: range)
                return (try engine.catalog(), quote)
            }) else { return }
            self.catalog = catalog
            self.quote = quote
            message = "已固定引用「\(name)」"
        }
    }

    func chooseImport() async {
        guard !busy else { return }
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.plainText, UTType(filenameExtension: "md") ?? .plainText]
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.prompt = "匯入"
        guard panel.runModal() == .OK, let file = panel.url else { return }
        await importFile(file)
    }

    func importFile(_ file: URL) async {
        guard !busy, await prepareToNavigate() else { return }
        let stem = file.deletingPathExtension().lastPathComponent.lowercased()
            .replacingOccurrences(of: "[^a-z0-9_-]+", with: "-", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: "-"))
        let prefix = stem.isEmpty ? "imported" : String(stem.prefix(70))
        let name = "\(prefix)-\(UUID().uuidString.prefix(6).lowercased())"
        let engine = engine
        guard let (catalog, page) = await perform({
            try engine.importFile(file, branch: name)
            return (try engine.catalog(), try engine.inspect(branch: name))
        }) else { return }
        self.catalog = catalog
        branch = name
        show(page)
        message = "已匯入文字"
    }

    func selectQuote(_ name: String) async {
        let engine = engine
        if let quote = await perform({ try engine.quote(name) }) { self.quote = quote }
    }

    func checkpointName(_ revision: String) -> String? {
        catalog.checkpoints.first(where: { $0.revision == revision }).map {
            $0.name == "first-draft" ? "初稿" : $0.name
        }
    }

    private func byteSelection(in text: String) -> Range<Int>? {
        guard let range = Range(selection, in: text) else { return nil }
        let lower = text[..<range.lowerBound].utf8.count
        return lower..<(lower + text[range].utf8.count)
    }

    private func show(_ page: BranchView) {
        history = page.history
        open(page.snapshot)
    }

    private func open(_ snapshot: ContentSnapshot) {
        self.snapshot = snapshot
        document = UUID()
        draft = snapshot.text
        selection = NSRange(location: 0, length: 0)
    }

    func prepareToClose() async -> Bool {
        guard !busy, await prepareToNavigate() else { return false }
        if dirty, let snapshot { open(snapshot) }
        return true
    }

    func prepareToNavigate() async -> Bool {
        guard dirty else { return true }
        let alert = NSAlert()
        alert.messageText = "目前有未儲存的文字"
        alert.informativeText = "切換前可以把草稿儲存為新版本。"
        alert.addButton(withTitle: "儲存後繼續")
        alert.addButton(withTitle: "取消")
        alert.addButton(withTitle: "捨棄草稿").hasDestructiveAction = true
        switch alert.runModal() {
        case .alertFirstButtonReturn: return await save()
        case .alertThirdButtonReturn: return true
        default: return false
        }
    }

    private func perform<T: Sendable>(_ work: @escaping @Sendable () throws -> T) async -> T? {
        guard !busy else { return nil }
        busy = true
        defer { busy = false }
        do {
            return try await Task.detached(priority: .userInitiated, operation: work).value
        } catch {
            self.error = error.localizedDescription
            return nil
        }
    }
}
