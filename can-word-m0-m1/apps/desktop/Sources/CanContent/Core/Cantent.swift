import AppKit
import CryptoKit
import UniformTypeIdentifiers
import CanContentKit

/// One paper, one file: `論文.cantent`, a folder Finder shows as a single document.
///
///     論文.cantent/
///       content.md     the paper as Markdown, readable without CAN CONTENT
///       assets/        its pictures, at the paths content.md links to
///       history/       versions (the content store); the authority
///
/// content.md and assets/ are written after every save. When content.md was changed outside the
/// app, the next open loads it as an unsaved draft, so nothing written elsewhere is lost.
enum Cantent {
    static let ext = "cantent"
    static let type = UTType(exportedAs: "app.can.content.cantent", conformingTo: .package)

    /// Where new papers go: ~/Documents/CAN CONTENT (a test home keeps its own).
    static var folder: URL {
        if let home = ProcessInfo.processInfo.environment["CAN_CONTENT_DEMO_HOME"] {
            return URL(fileURLWithPath: home, isDirectory: true).appendingPathComponent("Papers", isDirectory: true)
        }
        return FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("CAN CONTENT", isDirectory: true)
    }

    static func history(_ package: URL) -> URL { package.appendingPathComponent("history", isDirectory: true) }
    static func markdown(_ package: URL) -> URL { package.appendingPathComponent("content.md") }
    private static func mark(_ package: URL) -> URL { history(package).appendingPathComponent("mirror.sha256") }

    static func isPackage(_ url: URL) -> Bool {
        url.pathExtension.lowercased() == ext
            && FileManager.default.fileExists(atPath: history(url).appendingPathComponent("content.sqlite").path)
    }

    /// A name not yet taken in a folder: `name.cantent`, then `name 2.cantent`, …
    static func free(_ name: String, in folder: URL) -> URL {
        let clean = name.map { "/:\\\n\r\t".contains($0) ? "-" : $0 }.prefix(80)
        let base = String(clean).trimmingCharacters(in: .whitespaces).isEmpty ? "未命名" : String(clean).trimmingCharacters(in: .whitespaces)
        var url = folder.appendingPathComponent(base).appendingPathExtension(ext)
        var n = 2
        while FileManager.default.fileExists(atPath: url.path) {
            url = folder.appendingPathComponent("\(base) \(n)").appendingPathExtension(ext)
            n += 1
        }
        return url
    }

    /// Make a new paper file: empty, or from a Word, PowerPoint, Markdown or text file.
    /// Built beside its final place and moved there whole, so a failure leaves no half file.
    static func create(at url: URL, from source: URL? = nil, text: String? = nil) throws {
        let files = FileManager.default
        try files.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        let staging = url.deletingLastPathComponent().appendingPathComponent(".\(UUID().uuidString).\(ext)", isDirectory: true)
        try files.createDirectory(at: staging, withIntermediateDirectories: false)
        defer { try? files.removeItem(at: staging) }
        let engine = ContentEngine(workspace: history(staging))
        try engine.createWorkspace()
        if let source { try engine.importFile(source, branch: "main") }
        else if let text { try engine.importText(text, branch: "main") }
        else { try engine.blank(branch: "main") }
        let head = try engine.inspect(branch: "main").snapshot
        try mirror(engine, revision: head.revision.id, text: head.text, package: staging)
        engine.session.close()
        try files.moveItem(at: staging, to: url)
    }

    /// Write content.md and assets/ from a saved revision.
    static func mirror(_ engine: ContentEngine, revision: String, text: String, package: URL) throws {
        let files = FileManager.default
        let scratch = package.appendingPathComponent(".mirror-\(UUID().uuidString)", isDirectory: true)
        defer { try? files.removeItem(at: scratch) }
        try engine.exportFolder(revision: revision, to: scratch)
        let md = markdown(package)
        let written = scratch.appendingPathComponent("document.md")
        if files.fileExists(atPath: md.path) {
            _ = try files.replaceItemAt(md, withItemAt: written)
        } else {
            try files.moveItem(at: written, to: md)
        }
        let assets = package.appendingPathComponent("assets", isDirectory: true)
        let fresh = scratch.appendingPathComponent("assets", isDirectory: true)
        if files.fileExists(atPath: fresh.path) {
            if files.fileExists(atPath: assets.path) { _ = try files.replaceItemAt(assets, withItemAt: fresh) }
            else { try files.moveItem(at: fresh, to: assets) }
        } else if files.fileExists(atPath: assets.path) {
            try files.removeItem(at: assets)
        }
        try Data(digest(text).utf8).write(to: mark(package), options: .atomic)
    }

    /// content.md when it was changed outside the app since it was last written; nil otherwise.
    static func changedOutside(_ package: URL, head: String) -> String? {
        guard let data = try? Data(contentsOf: markdown(package)), let text = String(data: data, encoding: .utf8),
              text != head else { return nil }
        // Unchanged since written (a save whose copy was not refreshed): not an edit.
        if let written = try? String(contentsOf: mark(package), encoding: .utf8), written == digest(text) { return nil }
        return text
    }

    /// An outside edit has been shown: it is not offered again (saved, it becomes the paper;
    /// discarded, the next open writes the paper back to content.md).
    static func seen(_ package: URL, _ text: String) {
        try? Data(digest(text).utf8).write(to: mark(package), options: .atomic)
    }

    /// content.md no longer shows the saved paper.
    static func stale(_ package: URL, head: String) -> Bool {
        (try? String(contentsOf: markdown(package), encoding: .utf8)) != head
    }

    private static func digest(_ text: String) -> String {
        SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    // MARK: Moving the papers of the old shared workspace into files

    /// Each non-empty document of the old workspace becomes its own file in `folder`, with its
    /// current text and pictures. The old workspace is left as it was, versions and all.
    /// Returns the files, the one last open first.
    static func migrate(_ old: ContentEngine, names: [String: String], last: String?, into folder: URL) throws -> [URL] {
        let catalog = try old.catalog()
        var made: [(String, URL)] = []
        let scratch = FileManager.default.temporaryDirectory.appendingPathComponent("cantent-move-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: scratch) }
        for branch in catalog.branches {
            let head = try old.inspect(branch: branch.name).snapshot
            guard !head.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
            let copy = scratch.appendingPathComponent(branch.name, isDirectory: true)
            try old.exportFolder(revision: head.revision.id, to: copy)
            let line = String(head.text.split(whereSeparator: \.isNewline).first ?? "").drop(while: { $0 == "#" || $0 == " " })
            let title = names[branch.name] ?? String(DemoWorkspace.plainTitle(String(line))
                .replacingOccurrences(of: #"\[\^[^\]]*\]"#, with: "", options: .regularExpression).prefix(40))
            let url = free(title.isEmpty ? branch.name : title, in: folder)
            try create(at: url, from: copy.appendingPathComponent("document.md"))
            made.append((branch.name, url))
        }
        return made.sorted { a, _ in a.0 == last }.map(\.1)
    }
}

/// The papers opened lately, most recent first.
package enum RecentPapers {
    private static let key = "cantent.recent"
    package static var all: [URL] {
        (UserDefaults.standard.stringArray(forKey: key) ?? []).map { URL(fileURLWithPath: $0) }
            .filter { Cantent.isPackage($0) }
    }
    static func add(_ url: URL) {
        var list = (UserDefaults.standard.stringArray(forKey: key) ?? []).filter { $0 != url.path }
        list.insert(url.path, at: 0)
        UserDefaults.standard.set(Array(list.prefix(12)), forKey: key)
        NSDocumentController.shared.noteNewRecentDocumentURL(url)
    }
    static func remove(_ url: URL) {
        UserDefaults.standard.set((UserDefaults.standard.stringArray(forKey: key) ?? []).filter { $0 != url.path }, forKey: key)
    }
    /// The old shared workspace was moved into files (once).
    static var migrated: Bool {
        get { UserDefaults.standard.bool(forKey: "cantent.migrated") }
        set { UserDefaults.standard.set(newValue, forKey: "cantent.migrated") }
    }
}

// MARK: The model's paper file

extension DemoWorkspace {
    /// Told when a paper file is shown, for the window's title and its file (the app sets it).
    package static var paperShown: ((URL) -> Void)?

    /// At launch: the paper open last; or, the first time, the old shared workspace moved into
    /// files; or a first paper to start from.
    func startFiles() async {
        let old = engine
        let names = UserDefaults.standard.dictionary(forKey: titleKey) as? [String: String] ?? [:]
        let last = UserDefaults.standard.string(forKey: activeKey)
        let oldStore = old.workspace.appendingPathComponent("content.sqlite").path
        guard let target = await perform({ () -> URL in
            if let recent = RecentPapers.all.first { return recent }
            if !RecentPapers.migrated, FileManager.default.fileExists(atPath: oldStore) {
                let made = try Cantent.migrate(old, names: names, last: last, into: Cantent.folder)
                RecentPapers.migrated = true
                if let first = made.first {
                    for url in made.reversed() { RecentPapers.add(url) }
                    return first
                }
            }
            let url = Cantent.free("我的第一份文稿", in: Cantent.folder)
            try Cantent.create(at: url, text: ContentEngine.firstDraft)
            return url
        }) else { return }
        // The old workspace is kept as it was; it is no longer opened.
        if old.workspace != Cantent.history(target) { old.session.close() }
        await openPackage(target, asking: false)
        if RecentPapers.all.count > 1, message.isEmpty {
            message = "文稿已各自存成 .cantent 檔案（文件 › CAN CONTENT）"
        }
    }

    /// Open a paper file in this window.
    package func openPackage(_ url: URL, asking: Bool = true) async {
        guard !busy else { return }
        if asking { guard await prepareToNavigate() else { return } }
        guard Cantent.isPackage(url) else {
            RecentPapers.remove(url)
            error = "「\(url.lastPathComponent)」不是可開啟的 CAN CONTENT 文件。"
            return
        }
        let previous = engine
        let next = ContentEngine(workspace: Cantent.history(url))
        await openWorkspace(next)
        guard engine.session === next.session else { return }
        if previous.session !== next.session { previous.session.close() }
        package = url
        RecentPapers.add(url)
        Self.paperShown?(url)
        // Written outside the app since the last save: kept, as an unsaved draft.
        guard branch == "main", let snapshot else { message = ""; return }
        if let outside = Cantent.changedOutside(url, head: snapshot.text) {
            Cantent.seen(url, outside)
            draft = outside
            message = "content.md 在 CAN CONTENT 以外改過，已載入為未儲存草稿 · ⌘S 存成新版本"
        } else {
            message = ""
            if Cantent.stale(url, head: snapshot.text) {
                let engine = engine, id = snapshot.revision.id, text = snapshot.text
                _ = await perform({ try Cantent.mirror(engine, revision: id, text: text, package: url) })
            }
        }
    }

    func choosePaper() async {
        await chooseImport()
    }

    /// Give the open paper file a new name (in the same folder).
    func renamePackage(_ name: String) async {
        guard let package, !busy else { return }
        let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty, clean != package.deletingPathExtension().lastPathComponent else { return }
        guard await prepareToNavigate() else { return }
        let target = Cantent.free(clean, in: package.deletingLastPathComponent())
        let old = engine
        old.session.close()
        do {
            try FileManager.default.moveItem(at: package, to: target)
        } catch {
            self.error = "無法重新命名：\(error.localizedDescription)"
            return
        }
        RecentPapers.remove(package)
        await openPackage(target, asking: false)
        message = "已重新命名為 \(target.lastPathComponent)"
    }

    package func askRename() {
        guard let package else { return }
        let alert = NSAlert()
        alert.messageText = "重新命名文件"
        alert.addButton(withTitle: "重新命名")
        alert.addButton(withTitle: "取消")
        let field = NSTextField(string: package.deletingPathExtension().lastPathComponent)
        field.frame = NSRect(x: 0, y: 0, width: 260, height: 24)
        alert.accessoryView = field
        alert.window.initialFirstResponder = field
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        Task { await renamePackage(field.stringValue) }
    }

    package func showInFinder() {
        guard let package else { return }
        NSWorkspace.shared.activateFileViewerSelecting([package])
    }
}
