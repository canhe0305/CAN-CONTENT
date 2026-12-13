import AppKit
import Observation
import UniformTypeIdentifiers

enum ContentMode: String, CaseIterable {
    case text = "文字"
    case table = "表格"
    case canvas = "畫布"
}

enum NamingAction: String, Identifiable {
    case branch, checkpoint, reference, live, independent, external, share

    var id: String { rawValue }
    var title: String {
        switch self {
        case .share: "加入引用片段，允許回寫來源"
        case .branch: "建立分支"
        case .checkpoint: "命名版本"
        case .reference: "固定引用選區"
        case .live: "跟隨選區更新"
        case .independent: "另存獨立副本"
        case .external: "建立外部文字引用"
        }
    }
    var placeholder: String {
        switch self {
        case .share: "例如 budget"
        case .branch: "例如 new-draft"
        case .checkpoint: "例如 V2"
        case .reference: "例如 opening-line"
        case .live: "例如 current-research"
        case .independent: "例如 excerpt-copy"
        case .external: "例如 source-quote"
        }
    }
}

@MainActor @Observable
final class DemoWorkspace {
    private(set) var engine: ContentEngine
    var catalog = Catalog(branches: [], checkpoints: [], references: [])
    var mode = ContentMode.text
    /// Bumped by formatting commands; slide text fields end editing when it changes.
    var formatEpoch = 0
    var form: BranchForm?
    private(set) var sheet = FreeSheet("")
    private(set) var positions: [Cell: BoxPosition] = [:]
    private var savedPositions: [Cell: BoxPosition] = [:]
    private var sheetVersion: Int?
    private func resetSheet() {
        sheet = FreeSheet("")
        positions = [:]
        savedPositions = [:]
        sheetVersion = nil
    }
    var branch = "main"
    var snapshot: ContentSnapshot?
    var history: [Revision] = []
    var document = UUID()
    /// Always matches the draft; editing code reads positions from it.
    @ObservationIgnored private(set) var slidePlan = SlidePlan.read("")
    /// What the views draw. Follows the draft at once, except while typing in Word, where it
    /// waits for a pause so a long document does not redraw every slide on every key.
    private(set) var slides = SlidePlan.read("")
    var draft = "" {
        didSet {
            guard !draft.utf8.elementsEqual(oldValue.utf8) else { return }
            slidePlan = SlidePlan.read(draft)
            showSlides(later: typing)
            recordUndo(oldValue)
        }
    }
    /// One undo history for the whole draft, whichever view changed it: Word typing, the format
    /// bar, slide objects. Typing within a short pause is one step, as in Pages.
    @ObservationIgnored let undo: UndoManager = {
        let undo = UndoManager()
        undo.levelsOfUndo = 300
        return undo
    }()
    /// The slide object selected in Slides, for copy, cut, paste and delete.
    var pickedObject: PickedObject?
    /// The clipboard for slide objects; tests use a private one.
    @ObservationIgnored var pasteboard = NSPasteboard.general
    /// Set when a slide changed the selection, so the slide list does not scroll under the pointer.
    @ObservationIgnored var selectionFromSlides = false
    /// Set by the Word editor around a keystroke.
    @ObservationIgnored var typing = false
    @ObservationIgnored private var restoring = false
    @ObservationIgnored private var lastTyped = Date.distantPast
    @ObservationIgnored private var pendingSlides: Task<Void, Never>?
    var selection = NSRange(location: 0, length: 0)
    var quote: Quote?
    var detail: RevisionDetail?
    var sources: [SourceRecord] = []
    var searchResult: SearchResult?
    var externalHit: SearchHit?
    var busy = false
    var media = DraftImages()
    var documentNames: [String:String] = [:]
    var activeCanvasPage = 0
    var titleKey: String { "content.labels." + engine.workspace.path }
    var activeKey: String { "content.last." + engine.workspace.path }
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
        return positions != savedPositions || !snapshot.text.utf8.elementsEqual(draft.utf8)
    }
    var canWrite: Bool { isHead && !busy }
    var canSave: Bool { canWrite && dirty }
    var canPin: Bool { mode == .text && snapshot != nil && !dirty && !busy && selection.length > 0 }
    var title: String {
        documentNames[branch] ?? draft.split(whereSeparator: { $0.isNewline }).first.map {
            String($0.drop(while: { $0 == "#" || $0 == " " }).prefix(42))
        } ?? "未命名"
    }

    func start() async {
        guard !busy, snapshot == nil else { return }
        let engine = engine
        guard await perform({ try engine.prepareWorkspace() }) != nil else { return }
        await openWorkspace(engine)
    }

    func newDocument() async {
        guard !busy, await prepareToNavigate() else { return }
        let engine = engine
        let name = "draft-" + UUID().uuidString.prefix(8).lowercased()
        guard let (updated, page) = await perform({
            try engine.blank(branch: name)
            return (try engine.catalog(), try engine.inspect(branch: name))
        }) else { return }
        catalog = updated
        branch = name
        show(page)
        message = "已建立空白文稿"
    }

    func load() async {
        await openWorkspace(engine, seed: true)
    }

    private func openWorkspace(_ engine: ContentEngine, seed: Bool = false) async {
        let last = seed ? nil : UserDefaults.standard.string(forKey: "content.last." + engine.workspace.path)
        guard let (catalog, active, page, quote, sources) = await perform({
            if seed { try engine.prepareSample() }
            let catalog = try engine.catalog()
            let active = catalog.branches.first(where: { $0.name == last })?.name ?? catalog.branches.first(where: { $0.name == "main" })?.name
                ?? catalog.branches.first?.name
            let page = try active.map(engine.inspect)
            let quote = try catalog.references.first.map(engine.quote)
            return (catalog, active, page, quote, try engine.sources())
        }) else { return }
        self.engine = engine
        documentNames = UserDefaults.standard.dictionary(forKey: titleKey) as? [String:String] ?? [:]
        mode = .text
        form = nil
        self.catalog = catalog
        branch = active ?? "main"
        self.quote = quote
        self.sources = sources
        searchResult = nil
        if let page {
            show(page)
        } else {
            resetSheet()
            snapshot = nil
            detail = nil
            history = []
            draft = ""
            selection = NSRange(location: 0, length: 0)
            resetUndo()
        }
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
        guard let (page, details) = await perform({
            (try engine.snapshot(revision: revision.id), try engine.detail(revision.id))
        }) else { return }
        open(page)
        detail = details
        message = ""
    }

    @discardableResult
    func save() async -> Bool {
        guard canWrite, let current = snapshot else { return false }
        let patch = ContentPatch.between(current.text, draft)
        let engine = engine
        let branch = branch
        let text = draft
        let revision: Revision
        // A placed picture ends with a position title, so match the path as well as the plain form.
        let pending = media.pending.filter { text.contains("](" + $0 + ")") || text.contains("](" + $0 + " \"can:") }
        let root = media.root
        if !pending.isEmpty && sheetVersion == nil {
            guard let layout = await perform({ try engine.sheetLayout(branch: branch, revision: current.revision.id) }) else { return false }
            sheetVersion = layout.version
            positions = Dictionary(uniqueKeysWithValues: layout.items.map { ($0.id, $0) })
            savedPositions = positions
        }
        if (positions != savedPositions || !pending.isEmpty), let version = sheetVersion {
            let items = positions.values.sorted { ($0.row, $0.col) < ($1.row, $1.col) }
            guard let result = await perform({
                try engine.saveSheet(branch: branch, revision: current.revision.id, base: version,
                                     items: items, patch: patch, imageRoot: root, images: pending)
            }) else { return false }
            media.committed(pending)
            sheetVersion = result.version
            savedPositions = positions
            revision = result.revision
            if patch == nil {
                message = "已儲存畫布位置 · 文字版本不變"
                return true
            }
        } else {
            guard let patch else { return true }
            guard let saved = await perform({
                try engine.save(branch: branch, base: current.revision.id, patch: patch)
            }) else { return false }
            revision = saved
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
        if let updated = await perform({ try engine.detail(revision.id) }) { detail = updated }
        message = "已儲存新版本"
        return true
    }

    func switchForm(_ next: ContentMode) async {
        guard canWrite, let current = snapshot else { return }
        if next == .canvas, sheetVersion == nil {
            let engine = engine
            let branch = branch
            guard let layout = await perform({
                try engine.sheetLayout(branch: branch, revision: current.revision.id)
            }) else { return }
            sheetVersion = layout.version
            positions = Dictionary(uniqueKeysWithValues: layout.items.map { ($0.id, $0) })
            savedPositions = positions
        }
        if next != .text && (mode == .text || form != nil) { sheet = FreeSheet(draft) }
        form = nil
        mode = next
        selection = NSRange(location: 0, length: 0)
    }

    func editCell(_ cell: Cell, text: String, position: BoxPosition? = nil) {
        guard canWrite, mode != .text, form == nil else { return }
        do {
            // A canvas box owns exactly one address. Pasting prose must not overwrite nearby cells.
            let value = mode == .canvas && text.contains(where: { $0.isNewline || $0 == "\t" })
                ? String(text.map { $0.isNewline || $0 == "\t" ? " " : $0 }) : text
            try sheet.put(value, at: cell)
            draft = sheet.text
            if let position, !sheet.value(cell).isEmpty { moveBox(position) }
        } catch { self.error = error.localizedDescription }
    }

    func moveBox(_ item: BoxPosition) {
        guard canWrite, mode == .canvas, form == nil, sheetVersion != nil else { return }
        positions[item.id] = item
    }

    func resetPositions() {
        guard canWrite, mode == .canvas, form == nil, sheetVersion != nil else { return }
        positions = [:]
    }

    func switchLinkedForm(_ next: ContentMode) async {
        guard !busy, next != .text, let current = snapshot else { return }
        guard isHead, !dirty else {
            error = "請先儲存文字並回到分支最新版本。"
            return
        }
        let engine = engine
        let branch = branch
        guard let result = await perform({
            try engine.branchForm(branch: branch, revision: current.revision.id)
        }) else { return }
        form = result
        mode = next
        selection = NSRange(location: 0, length: 0)
    }

    func saveLayout(_ items: [Placement], base: BranchForm) async {
        guard !busy, let form, base.version == form.version, base.items == form.items,
              base.revision == snapshot?.revision.id, !dirty, items != base.items else { return }
        let engine = engine
        let branch = branch
        guard let version = await perform({
            try engine.saveLayout(branch: branch, form: base, items: items)
        }) else { return }
        let views = Dictionary(uniqueKeysWithValues: base.projections.map { ($0.object.id, $0) })
        self.form = BranchForm(revision: base.revision, version: version, items: items,
                               projections: items.compactMap { views[$0.id] })
        message = "已儲存布局 · 文字版本不變"
    }

    func commitObject(_ view: ObjectProjection, text: String) async -> Bool {
        guard !busy, isHead, !dirty, view.editable, view.object.branch == branch,
              let revision = snapshot?.revision.id, view.source.selection?.revision == revision,
              let old = view.source.text else { return false }
        guard let patch = ContentPatch.between(old, text) else { return true }
        let engine = engine
        let active = mode
        let branch = branch
        let range = NSRange(location: patch.start, length: patch.end - patch.start)
        guard let _ = await perform({ try engine.editObject(view, range: range, text: patch.text) }) else {
            return false
        }
        // A committed edit must not be retried if the subsequent read fails.
        mode = .text
        form = nil
        guard let (catalog, page) = await perform({
            (try engine.catalog(), try engine.inspect(branch: branch))
        }) else {
            message = "已寫入來源，請重新讀取分支"
            return true
        }
        self.catalog = catalog
        show(page)
        if let name = quote?.name { await selectQuote(name) }
        await switchLinkedForm(active)
        message = "已更新來源及共用內容"
        return true
    }

    func runAction(_ action: NamingAction, name: String) async {
        guard !busy, let current = snapshot else { return }
        let engine = engine
        switch action {
        case .share:
            guard canPin, isHead else { return }
            let branch = branch
            let selected = selection
            guard let result = await perform({
                try engine.shareSelection(name, branch: branch, revision: current.revision.id, range: selected)
            }) else { return }
            form = result
            mode = .table
            selection = NSRange(location: 0, length: 0)
            quote = result.projections.first(where: { $0.source.name == name })?.source
            if let refreshed = await perform({ try engine.catalog() }) { catalog = refreshed }
            message = "已加入引用片段 · 修改數值會更新來源"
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
        case .reference, .live, .independent:
            guard canPin else {
                error = DemoError.invalidSelection.localizedDescription
                return
            }
            let revision = current.revision.id
            let selected = selection
            let currentBranch = branch
            if action == .independent {
                guard let (catalog, page, sources) = await perform({
                    let range = try engine.byteRange(revision: revision, selection: selected)
                    try engine.copy(name, from: revision, range: range)
                    return (try engine.catalog(), try engine.inspect(branch: name), try engine.sources())
                }) else { return }
                self.catalog = catalog
                branch = name
                self.sources = sources
                show(page)
                message = "已建立獨立副本「\(name)」"
            } else {
                guard action != .live || isHead else {
                    error = "請在分支最新版本建立跟隨引用。"
                    return
                }
                guard let (catalog, quote) = await perform({
                    let range = try engine.byteRange(revision: revision, selection: selected)
                    let quote = action == .live
                        ? try engine.follow(name, branch: currentBranch, revision: revision, range: range)
                        : try engine.pin(name, from: revision, range: range)
                    return (try engine.catalog(), quote)
                }) else { return }
                self.catalog = catalog
                self.quote = quote
                message = "已建立引用「\(name)」"
            }
        case .external:
            guard let hit = externalHit else { return }
            guard let (catalog, quote) = await perform({
                let quote = try engine.quoteExternal(name, hit: hit)
                return (try engine.catalog(), quote)
            }) else { return }
            self.catalog = catalog
            self.quote = quote
            externalHit = nil
            message = "已建立外部引用「\(name)」"
        }
    }

    func search(_ query: String) async {
        guard !query.isEmpty else { searchResult = nil; return }
        let engine = engine
        if let hit = await perform({ try engine.search(query) }) { searchResult = hit }
    }

    func openSearchHit(_ hit: SearchHit) async {
        guard let branch = hit.branch, let revision = hit.revision,
              await prepareToNavigate() else { return }
        let engine = engine
        guard let (catalog, page, current, detail) = await perform({
            let page = try engine.inspect(branch: branch)
            let current = page.snapshot.revision.id == revision ? page.snapshot : try engine.snapshot(revision: revision)
            return (try engine.catalog(), page, current, try engine.detail(revision))
        }) else { return }
        self.catalog = catalog
        self.branch = branch
        history = page.history
        open(current)
        self.detail = detail
        if hit.selectable, let selected = selectionRange(start: hit.start, end: hit.end, in: current.text) {
            selection = selected
        }
    }

    func insertQuote() async {
        guard let quote, quote.status == "resolved", let current = snapshot,
              let cursor = byteSelection(in: current.text)?.lowerBound else { return }
        await changeEmbeds("embed", arguments: [quote.address, "--at", String(cursor)])
    }

    func refreshEmbeds() async { await changeEmbeds("refresh", arguments: []) }

    func removeEmbed(_ slot: String) async { await changeEmbeds("unembed", arguments: [slot]) }

    private func changeEmbeds(_ operation: String, arguments: [String]) async {
        guard isHead, !dirty, !busy, let base = snapshot else { return }
        let engine = engine
        let branch = branch
        guard let revision = await perform({
            try engine.updateEmbeds(operation, branch: branch, base: base.revision.id, arguments: arguments)
        }) else { return }
        mode = .text
        form = nil
        snapshot = ContentSnapshot(revision: revision, text: base.text)
        history.insert(revision, at: 0)
        catalog = Catalog(
            branches: catalog.branches.map { $0.name == branch ? Branch(name: branch, head: revision.id) : $0 },
            checkpoints: catalog.checkpoints,
            references: catalog.references
        )
        if let updated = await perform({ try engine.detail(revision.id) }) { detail = updated }
        message = "已儲存引用版本"
    }

    func trackFile(replacing id: String? = nil) async {
        guard !busy else { return }
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.plainText, UTType(filenameExtension: "md") ?? .plainText]
        panel.allowsMultipleSelection = false
        panel.prompt = id == nil ? "追蹤來源" : "重新指定"
        guard panel.runModal() == .OK, let file = panel.url else { return }
        let engine = engine
        if let sources = await perform({
            _ = try engine.track(file, replacing: id)
            return try engine.sources()
        }) {
            self.sources = sources
            message = "已登記外部文字來源"
        }
    }

    func backup(to file: URL) async -> Bool {
        guard !busy else { return false }
        let engine = engine
        guard let pack = await perform({ try engine.pack(to: file) }) else { return false }
        message = "備份完成 · \(pack.records) 筆資料"
        return true
    }

    func restore(_ archive: URL, to location: URL) async -> Bool {
        guard !busy, await prepareToNavigate() else { return false }
        let engine = engine
        guard let pack = await perform({ try engine.restore(archive, to: location) }) else { return false }
        await openWorkspace(ContentEngine(workspace: location))
        guard self.engine.workspace == location else { return false }
        message = "還原完成 · 已校驗 \(pack.records) 筆資料"
        return true
    }

    func chooseBackup() async {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = "CAN CONTENT.canpack"
        panel.allowedContentTypes = [UTType(filenameExtension: "canpack") ?? .data]
        if panel.runModal() == .OK, let file = panel.url { _ = await backup(to: file) }
    }

    func chooseRestore() async {
        let archive = NSOpenPanel()
        archive.allowedContentTypes = [UTType(filenameExtension: "canpack") ?? .data]
        archive.prompt = "選擇備份"
        guard archive.runModal() == .OK, let file = archive.url else { return }
        let target = NSSavePanel()
        target.nameFieldStringValue = "CAN CONTENT 還原"
        target.message = "輸入新工作空間的資料夾名稱。"
        target.prompt = "驗證並還原"
        guard target.runModal() == .OK, let location = target.url else { return }
        _ = await restore(file, to: location)
    }

    func chooseWorkspace() async {
        guard !busy else { return }
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.prompt = "開啟工作空間"
        guard panel.runModal() == .OK, let location = panel.url, await prepareToNavigate() else { return }
        await openWorkspace(ContentEngine(workspace: location))
    }

    func rebuildSearch() async {
        let engine = engine
        if await perform({ try engine.rebuildIndex() }) != nil {
            searchResult = nil
            message = "已重建搜尋索引"
        }
    }

    private func selectionRange(start: Int, end: Int, in text: String) -> NSRange? {
        guard start >= 0, end >= start,
              let byteStart = text.utf8.index(text.utf8.startIndex, offsetBy: start, limitedBy: text.utf8.endIndex),
              let byteEnd = text.utf8.index(text.utf8.startIndex, offsetBy: end, limitedBy: text.utf8.endIndex),
              let from = String.Index(byteStart, within: text),
              let to = String.Index(byteEnd, within: text) else { return nil }
        return NSRange(from..<to, in: text)
    }

    func makeProjection() async -> ManagedProjection? {
        guard isHead, !busy, let current = snapshot else { return nil }
        if dirty {
            guard await save() else { return nil }
        }
        let engine = engine
        let branch = branch
        let revision = snapshot?.revision.id ?? current.revision.id
        return await perform({ try engine.projection(branch: branch, revision: revision) })
    }

    func exportManagedDOCX() async {
        guard let current = snapshot, !dirty, !busy else { return }
        let panel = NSSavePanel()
        panel.allowedContentTypes = [UTType(filenameExtension: "docx") ?? .data]
        panel.nameFieldStringValue = "\(title).docx"
        guard panel.runModal() == .OK, let file = panel.url else { return }
        let engine = engine
        if await perform({ try engine.exportDOCX(revision: current.revision.id, to: file) }) != nil {
            message = "已匯出 DOCX"
        }
    }

    func restoreOriginalFiles() async {
        guard let current = snapshot, !busy else { return }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = "原文檔副本"
        panel.message = "原始文件會還原到新的資料夾。"
        panel.prompt = "還原原件"
        guard panel.runModal() == .OK, let destination = panel.url else { return }
        let engine = engine
        if await perform({ try engine.rollback(revision: current.revision.id, to: destination) }) != nil {
            message = "已還原原件副本"
        }
    }

    func chooseImport() async {
        guard !busy else { return }
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.plainText, UTType(filenameExtension: "md") ?? .plainText,
                                     UTType(filenameExtension: "docx") ?? .data, UTType(filenameExtension:"pptx") ?? .data]
        panel.canChooseDirectories = true
        panel.message = "選擇 PPTX、DOCX、Markdown、純文字或 CAN WORD 專案資料夾。原件將保留。"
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
        documentNames[name] = file.deletingPathExtension().lastPathComponent
        UserDefaults.standard.set(documentNames, forKey:titleKey)
        show(page)
        message = file.pathExtension.lowercased() == "pptx" ? "已保留簡報原件 · 複雜物件僅保留於原件" : "已匯入文稿"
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
        detail = page.detail
    }

    private func showSlides(later: Bool) {
        pendingSlides?.cancel()
        guard later else { slides = slidePlan; return }
        pendingSlides = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled, let self else { return }
            self.slides = self.slidePlan
        }
    }

    private func recordUndo(_ old: String) {
        guard !restoring else { return }
        let now = Date()
        // Consecutive keys in Word coalesce; anything else is its own step.
        if typing, now.timeIntervalSince(lastTyped) < 1.2, undo.canUndo, !undo.isUndoing, !undo.isRedoing {
            lastTyped = now
            return
        }
        lastTyped = typing ? now : .distantPast
        let caret = selection
        undo.registerUndo(withTarget: self) { model in
            MainActor.assumeIsolated { model.restore(old, caret) }
        }
        undo.setActionName("編輯")
    }

    private func restore(_ text: String, _ caret: NSRange) {
        let current = draft, at = selection
        undo.registerUndo(withTarget: self) { model in
            MainActor.assumeIsolated { model.restore(current, at) }
        }
        restoring = true
        draft = text
        restoring = false
        lastTyped = .distantPast
        selection = NSMaxRange(caret) <= draft.utf16.count ? caret : NSRange(location: draft.utf16.count, length: 0)
        formatEpoch += 1
    }

    /// A newly shown document starts its own history.
    private func resetUndo() {
        undo.removeAllActions()
        lastTyped = .distantPast
        showSlides(later: false)
    }

    private func open(_ snapshot: ContentSnapshot) {
        mode = .text
        form = nil
        resetSheet()
        self.snapshot = snapshot
        media = DraftImages()
        activeCanvasPage = 0
        UserDefaults.standard.set(branch, forKey:activeKey)
        document = UUID()
        draft = snapshot.text
        selection = NSRange(location: 0, length: 0)
        resetUndo()
    }

    func prepareToClose() async -> Bool {
        guard !busy, await prepareToNavigate() else { return false }
        if dirty, let snapshot { open(snapshot) }
        return true
    }

    func prepareToNavigate() async -> Bool {
        guard dirty else { return true }
        let alert = NSAlert()
        alert.messageText = "目前有未儲存的內容"
        alert.informativeText = "切換前可以先儲存變更。"
        alert.addButton(withTitle: "儲存後繼續")
        alert.addButton(withTitle: "取消")
        alert.addButton(withTitle: "捨棄草稿").hasDestructiveAction = true
        switch alert.runModal() {
        case .alertFirstButtonReturn: return await save()
        case .alertThirdButtonReturn: return true
        default: return false
        }
    }

    func perform<T: Sendable>(_ work: @escaping @Sendable () throws -> T) async -> T? {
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
