import AppKit
import Observation
import UniformTypeIdentifiers
import CanContentKit

package enum NamingAction: String, Identifiable {
    case branch, checkpoint, reference, live, independent, external

    package var id: String { rawValue }
    package var title: String {
        switch self {
        case .branch: "建立分支"
        case .checkpoint: "命名版本"
        case .reference: "固定引用選區"
        case .live: "跟隨選區更新"
        case .independent: "另存獨立副本"
        case .external: "建立外部文字引用"
        }
    }
    package var placeholder: String {
        switch self {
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
package final class DemoWorkspace {
    package private(set) var engine: ContentEngine
    package var catalog = Catalog(branches: [], checkpoints: [], references: [])
    /// Bumped by formatting commands; slide text fields end editing when it changes.
    package var formatEpoch = 0
    /// The draft without registering a SwiftUI dependency: for views that refresh on `slides`
    /// (after typing pauses) rather than on every keystroke.
    package var quietDraft: String { _draft }
    /// The outline and word count of the last draft they were made for.
    @ObservationIgnored var outlineCache: (epoch: Int, items: [OutlineItem], words: Int)?
    /// Counts each new plan shown, for what is made again only then.
    @ObservationIgnored package var slidesEpoch = 0
    /// A heading the outline asked the Word view to bring to the top: its offset, and a count so
    /// asking for the same heading again still scrolls.
    package var outlineJump: (location: Int, count: Int)? = nil
    /// Pictures are committed with the asset layout of earlier versions; its items are kept as they are.
    private var assetVersion: Int?
    private var assetItems: [BoxPosition] = []
    private func resetAssets() {
        assetItems = []
        assetVersion = nil
    }
    package var branch = "main"
    package var snapshot: ContentSnapshot?
    package var history: [Revision] = []
    package var document = UUID()
    /// Always matches the draft; editing code reads positions from it.
    /// The plan of the draft. While typing in Word it is made on another thread and the editor
    /// is told when it is ready; anything that asks before then gets it made at once.
    package var slidePlan: SlidePlan {
        if planStale { planCache = SlidePlan.read(draft); planStale = false }
        return planCache
    }
    @ObservationIgnored private var planCache = SlidePlan.read("")
    @ObservationIgnored private var planStale = false
    @ObservationIgnored private var planTask: Task<Void, Never>?
    /// Called when a plan made in the background is ready (the Word editor restyles then).
    @ObservationIgnored package var planned: (() -> Void)?
    /// True when the plan follows the draft, so styling now needs no waiting.
    package var planReady: Bool { !planStale }

    private func planInBackground() {
        planTask?.cancel()
        let text = draft
        planTask = Task.detached(priority: .userInitiated) { [weak self] in
            let plan = SlidePlan.read(text)
            guard !Task.isCancelled else { return }
            await self?.adopt(plan, for: text)
        }
    }

    private func adopt(_ plan: SlidePlan, for text: String) {
        guard planStale, draft.utf8.count == text.utf8.count, draft == text else { return }
        planCache = plan
        planStale = false
        planned?()
    }
    /// What the views draw. Follows the draft at once, except while typing in Word, where it
    /// waits for a pause so a long document does not redraw every slide on every key.
    package private(set) var slides = SlidePlan.read("") {
        didSet {
            slidesEpoch += 1
            let count = draft.count
            if count != characters { characters = count }
        }
    }
    /// The draft's length in characters, counted when the slides are shown (after a pause in typing).
    package private(set) var characters = 0
    package var draft = "" {
        didSet {
            guard !draft.utf8.elementsEqual(oldValue.utf8) else { return }
            // What the bars show, set only when it changes: views reading these are not redrawn per key.
            let first = draft.split(maxSplits: 1, whereSeparator: { $0.isNewline }).first.map(String.init) ?? ""
            if first != firstLine { firstLine = first }
            if draft.isEmpty != draftEmpty { draftEmpty = draft.isEmpty }
            let lines = Self.pageLines(in: draft)
            if lines != pageLines { pageLines = lines }
            if typing {
                planStale = true
                planInBackground()
            } else {
                planTask?.cancel()
                planCache = SlidePlan.read(draft)
                planStale = false
            }
            showSlides(later: typing)
            recordUndo(oldValue)
        }
    }
    /// One undo history for the whole draft, whichever view changed it: Word typing, the format
    /// bar, slide objects. Typing within a short pause is one step, as in Pages.
    @ObservationIgnored package let undo: UndoManager = {
        let undo = UndoManager()
        undo.levelsOfUndo = 300
        return undo
    }()
    /// The slide object selected in Slides, for copy, cut, paste and delete.
    package var pickedObject: PickedObject?
    /// The table cell being typed into on a slide: the table's line, its row (0 the header) and column.
    package var tableCellEditing: (line: Int, row: Int, column: Int)? = nil
    /// Every object picked on that slide (Shift- or ⌘-click, or a drag around them); holds
    /// pickedObject's line too.
    package var pickedLines: Set<Int> = []
    /// A slide object to start editing (a new text box), taken by its slide.
    package var slideEditRequest: Int? = nil
    /// The slide box being edited (its slide and line), for formatting its words.
    @ObservationIgnored package var slideEditing: (page: Int, line: Int)? = nil
    @ObservationIgnored var fanning = false
    /// A format command running on the paper for a slide box (so it does not turn back to the slide).
    @ObservationIgnored var paperFormat = false
    /// A format change in a slide box that stays the slide's own (its words could not be found in the paper).
    @ObservationIgnored var ownFormat = false
    /// The clipboard for slide objects; tests use a private one.
    @ObservationIgnored var pasteboard = NSPasteboard.general
    /// Set when a slide changed the selection, so the slide list does not scroll under the pointer.
    @ObservationIgnored package var selectionFromSlides = false
    /// The slide currently viewed/interacted with in the Slides column (updated on scroll or slide click).
    package var viewedSlide: Int? = nil
    /// Set by the Word editor around a keystroke.
    @ObservationIgnored package var typing = false
    @ObservationIgnored private var restoring = false
    @ObservationIgnored private var lastTyped = Date.distantPast
    @ObservationIgnored private var pendingSlides: Task<Void, Never>?
    package var selection = NSRange(location: 0, length: 0) {
        didSet {
            if selection != oldValue, viewedSlide != nil {
                viewedSlide = nil
            }
        }
    }
    package var quote: Quote?
    package var detail: RevisionDetail?
    package var sources: [SourceRecord] = []
    package var searchResult: SearchResult?
    package var externalHit: SearchHit?
    package var busy = false
    /// Busy for longer than a moment: only then do the controls grey out and a spinner show, so
    /// a quick switch does not flicker the whole window.
    package var slow = false
    /// Saves made, so the window can mark each one.
    package var saves = 0
    @ObservationIgnored private var busyRun = 0
    package var media = DraftImages()
    package var documentNames: [String:String] = [:]
    var titleKey: String { "content.labels." + engine.workspace.path }
    var activeKey: String { "content.last." + engine.workspace.path }
    package var message = ""
    package var error: String?

    /// Papers are `.cantent` files (the app); tests work on a bare workspace.
    let files: Bool
    /// The paper file open now.
    package var package: URL?

    package init(engine: ContentEngine = .bundled(), files: Bool = false) {
        self.engine = engine
        self.files = files
    }

    package var isHead: Bool {
        guard let snapshot else { return false }
        return snapshot.revision.id == catalog.branches.first(where: { $0.name == branch })?.head
    }
    package var dirty: Bool {
        guard let snapshot else { return false }
        return !snapshot.text.utf8.elementsEqual(draft.utf8)
    }
    package var canWrite: Bool { isHead && !busy }
    /// Whether editing controls look available (they still check `canWrite` when used).
    package var canEdit: Bool { isHead && !slow }
    package var canSave: Bool { canWrite && dirty }
    package var canPin: Bool { snapshot != nil && !dirty && !busy && selection.length > 0 }
    /// The draft's first line.
    private(set) var firstLine = ""
    /// Whether the draft is empty (read by views instead of the draft itself).
    package private(set) var draftEmpty = true
    /// The draft's last layout, header and footer lines.
    private(set) var pageLines: [String] = []

    /// The last line starting with each page prefix (layout, header, footer); "" when none.
    static func pageLines(in text: String) -> [String] {
        let source = text as NSString
        return ["<!-- can:layout ", "<!-- can:header ", "<!-- can:footer "].map { prefix in
            var end = source.length
            while end > 0 {
                let r = source.range(of: prefix, options: .backwards, range: NSRange(location: 0, length: end))
                guard r.location != NSNotFound else { return "" }
                if r.location == 0 || source.character(at: r.location - 1) == 10 {
                    return source.substring(with: source.lineRange(for: r)).trimmingCharacters(in: .newlines)
                }
                end = r.location
            }
            return ""
        }
    }

    package var title: String {
        documentNames[branch] ?? (firstLine.isEmpty ? nil : firstLine).map {
            // Without the slide marks and Markdown syntax on the line.
            String(Self.plainTitle(String($0.drop(while: { $0 == "#" || $0 == " " }))).prefix(42))
        } ?? "未命名"
    }

    package func start() async {
        guard !busy, snapshot == nil else { return }
        if files { await startFiles(); return }
        let engine = engine
        guard await perform({ try engine.prepareWorkspace() }) != nil else { return }
        await openWorkspace(engine)
    }

    package func newDocument() async {
        guard !busy, await prepareToNavigate() else { return }
        if files {
            let url = Cantent.free("未命名", in: Cantent.folder)
            guard await perform({ try Cantent.create(at: url) }) != nil else { return }
            await openPackage(url)
            message = "已建立新文件 · \(url.lastPathComponent)"
            return
        }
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

    package func load() async {
        await openWorkspace(engine, seed: true)
    }

    func openWorkspace(_ engine: ContentEngine, seed: Bool = false) async {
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
        self.catalog = catalog
        branch = active ?? "main"
        self.quote = quote
        self.sources = sources
        searchResult = nil
        if let page {
            show(page)
        } else {
            resetAssets()
            snapshot = nil
            detail = nil
            history = []
            draft = ""
            selection = NSRange(location: 0, length: 0)
            resetUndo()
        }
    }

    package func switchBranch(_ name: String) async {
        guard !busy, await prepareToNavigate() else { return }
        let engine = engine
        guard let (catalog, page) = await perform({ (try engine.catalog(), try engine.inspect(branch: name)) }) else { return }
        self.catalog = catalog
        branch = name
        show(page)
        message = ""
    }

    package func selectRevision(_ revision: Revision) async {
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
    package func save() async -> Bool {
        guard canWrite, let current = snapshot else { return false }
        let patch = ContentPatch.between(current.text, draft)
        let engine = engine
        let branch = branch
        let text = draft
        let revision: Revision
        // A placed picture ends with a position title, so match the path as well as the plain form.
        let pending = media.pending.filter { text.contains("](" + $0 + ")") || text.contains("](" + $0 + " \"can:") }
        let root = media.root
        if !pending.isEmpty && assetVersion == nil {
            guard let layout = await perform({ try engine.sheetLayout(branch: branch, revision: current.revision.id) }) else { return false }
            assetVersion = layout.version
            assetItems = layout.items
        }
        if !pending.isEmpty, let version = assetVersion {
            let items = assetItems
            guard let result = await perform({
                try engine.saveSheet(branch: branch, revision: current.revision.id, base: version,
                                     items: items, patch: patch, imageRoot: root, images: pending)
            }) else { return false }
            media.committed(pending)
            assetVersion = result.version
            revision = result.revision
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
        // The readable copy in the file: content.md and its pictures.
        if let package, branch == "main" {
            let id = revision.id
            _ = await perform({ try Cantent.mirror(engine, revision: id, text: text, package: package) })
        }
        message = "已儲存新版本"
        saves += 1
        return true
    }

    package func runAction(_ action: NamingAction, name: String) async {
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

    package func search(_ query: String) async {
        guard !query.isEmpty else { searchResult = nil; return }
        let engine = engine
        if let hit = await perform({ try engine.search(query) }) { searchResult = hit }
    }

    package func openSearchHit(_ hit: SearchHit) async {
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

    package func insertQuote() async {
        guard let quote, quote.status == "resolved", let current = snapshot,
              let cursor = byteSelection(in: current.text)?.lowerBound else { return }
        await changeEmbeds("embed", arguments: [quote.address, "--at", String(cursor)])
    }

    package func refreshEmbeds() async { await changeEmbeds("refresh", arguments: []) }

    package func removeEmbed(_ slot: String) async { await changeEmbeds("unembed", arguments: [slot]) }

    private func changeEmbeds(_ operation: String, arguments: [String]) async {
        guard isHead, !dirty, !busy, let base = snapshot else { return }
        let engine = engine
        let branch = branch
        guard let revision = await perform({
            try engine.updateEmbeds(operation, branch: branch, base: base.revision.id, arguments: arguments)
        }) else { return }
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

    package func trackFile(replacing id: String? = nil) async {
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

    package func backup(to file: URL) async -> Bool {
        guard !busy else { return false }
        let engine = engine
        guard let pack = await perform({ try engine.pack(to: file) }) else { return false }
        message = "備份完成 · \(pack.records) 筆資料"
        return true
    }

    package func restore(_ archive: URL, to location: URL) async -> Bool {
        guard !busy, await prepareToNavigate() else { return false }
        let engine = engine
        guard let pack = await perform({ try engine.restore(archive, to: location) }) else { return false }
        await openWorkspace(ContentEngine(workspace: location))
        guard self.engine.workspace == location else { return false }
        message = "還原完成 · 已校驗 \(pack.records) 筆資料"
        return true
    }

    package func chooseBackup() async {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = "CAN CONTENT.canpack"
        panel.allowedContentTypes = [UTType(filenameExtension: "canpack") ?? .data]
        if panel.runModal() == .OK, let file = panel.url { _ = await backup(to: file) }
    }

    package func chooseRestore() async {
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

    package func chooseWorkspace() async {
        guard !busy else { return }
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.prompt = "開啟工作空間"
        guard panel.runModal() == .OK, let location = panel.url, await prepareToNavigate() else { return }
        if files, location.pathExtension.lowercased() == Cantent.ext { await openPackage(location); return }
        await openWorkspace(ContentEngine(workspace: location))
    }

    package func rebuildSearch() async {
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

    package func makeProjection() async -> ManagedProjection? {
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

    package func restoreOriginalFiles() async {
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

    package func chooseImport() async {
        guard !busy else { return }
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [Cantent.type, .plainText, UTType(filenameExtension: "md") ?? .plainText,
                                     UTType(filenameExtension: "docx") ?? .data, UTType(filenameExtension:"pptx") ?? .data]
        panel.canChooseDirectories = true
        panel.message = files ? "開啟 .cantent 文件，或選擇 Word、PowerPoint、Markdown 檔案匯入成新文件（原件不變）。"
            : "選擇 PPTX、DOCX、Markdown、純文字或 CAN WORD 專案資料夾。原件將保留。"
        panel.allowsMultipleSelection = false
        panel.prompt = files ? "開啟" : "匯入"
        guard panel.runModal() == .OK, let file = panel.url else { return }
        await importFile(file)
    }

    package func importFile(_ file: URL) async {
        guard !busy, await prepareToNavigate() else { return }
        if files {
            if file.pathExtension.lowercased() == Cantent.ext { await openPackage(file); return }
            // Another format becomes a new paper file; the original stays where it was.
            let url = Cantent.free(file.deletingPathExtension().lastPathComponent, in: Cantent.folder)
            guard await perform({ try Cantent.create(at: url, from: file) }) != nil else { return }
            await openPackage(url)
            message = "已匯入為 \(url.lastPathComponent) · 原件不變"
            return
        }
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

    package func selectQuote(_ name: String) async {
        let engine = engine
        if let quote = await perform({ try engine.quote(name) }) { self.quote = quote }
    }

    package func checkpointName(_ revision: String) -> String? {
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

    /// The slides brought up to date at once (they normally follow typing after a moment).
    func showSlidesNow() { showSlides(later: false) }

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
        resetAssets()
        self.snapshot = snapshot
        media = DraftImages()
        UserDefaults.standard.set(branch, forKey:activeKey)
        document = UUID()
        viewedSlide = nil
        draft = snapshot.text
        selection = NSRange(location: 0, length: 0)
        resetUndo()
    }

    package func prepareToClose() async -> Bool {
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
        busyRun &+= 1
        let run = busyRun
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: .milliseconds(300))
            if let self, self.busy, self.busyRun == run { self.slow = true }
        }
        defer { busy = false; slow = false }
        do {
            return try await Task.detached(priority: .userInitiated, operation: work).value
        } catch {
            self.error = error.localizedDescription
            return nil
        }
    }
}
