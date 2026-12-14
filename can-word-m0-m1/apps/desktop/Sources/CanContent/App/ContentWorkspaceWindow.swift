import AppKit
import SwiftUI
import CanContentKit
import CanContentCore
import CanContentWord
import CanContentSlides

@MainActor
public enum ContentWorkspaceWindow {
    private static var controller: Controller?
    private static var loading: Task<Void,Never>?
    static var activeModel:DemoWorkspace? { controller?.model }

    public static func runDesktop(register: @escaping @MainActor () -> Void) {
        let app = NSApplication.shared
        let delegate = ContentDesktopDelegate(register:register)
        app.setActivationPolicy(.regular)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }

    static func openFile(_ file:URL) async {
        show()
        await loading?.value
        guard let model=controller?.model else{return}
        if ["png","jpeg","jpg","heic","tiff"].contains(file.pathExtension.lowercased()) {
            model.insertImages([file])
        } else {await model.importFile(file)}
    }

    public static var openPagedDocument: ((ManagedProjection) throws -> Void)?

    static var window: NSWindow? { controller?.window }
    public static var isKey: Bool { controller?.window?.isKeyWindow == true }
    public static var hasDraft: Bool { controller?.model.dirty == true }
    public static var isBusy: Bool { controller?.model.busy == true }

    public static func show() {
        let controller = showWindow()
        if controller.model.snapshot == nil, loading == nil {
            loading = Task {
                defer { loading = nil }
                await controller.model.start()
            }
        }
    }

    public static func importLegacyDocument() {
        let controller = showWindow()
        Task {
            if controller.model.snapshot == nil { await controller.model.load() }
            await controller.model.chooseImport()
        }
    }

    public static func showPagedDocument() {
        guard let model = controller?.model, let openPagedDocument else { return }
        Task {
            guard let projection = await model.makeProjection() else { return }
            do { try openPagedDocument(projection) }
            catch { model.error = error.localizedDescription }
        }
    }

    public static func saveVersion() {
        guard let model = controller?.model else { return }
        Task { await model.save() }
    }

    public static func didCommitProjection(_ projection: ManagedProjection, from previousRevision: String) {
        guard let model = controller?.model,
              model.engine.workspace == projection.workspace,
              model.branch == projection.branch,
              model.snapshot?.revision.id == previousRevision,
              !model.dirty, !model.busy else { return }
        Task {
            guard model.branch == projection.branch, model.snapshot?.revision.id == previousRevision,
                  !model.dirty, !model.busy else { return }
            await model.switchBranch(projection.branch)
        }
    }

    public static func prepareToQuit() async -> Bool {
        guard let model = controller?.model else { return true }
        return await model.prepareToClose()
    }

    #if DEBUG
    public static func importForManagedSmoke(source: URL, workspace: URL) throws -> ManagedProjection {
        let engine = ContentEngine(workspace: workspace)
        try engine.createWorkspace()
        try engine.importFile(source, branch: "main")
        let saved = try engine.inspect(branch: "main").snapshot
        return try engine.projection(branch: "main", revision: saved.revision.id)
    }
    #endif

    public static func runSmoke() async {
        let controller = showWindow()
        await DemoSmoke.run(controller.model)
    }

    private static func showWindow() -> Controller {
        let controller = controller ?? Controller()
        self.controller = controller
        DemoWorkspace.paperShown = { url in
            ContentWorkspaceWindow.window?.title = url.deletingPathExtension().lastPathComponent
            ContentWorkspaceWindow.window?.representedURL = url
        }
        controller.showWindow(nil)
        controller.window?.makeKeyAndOrderFront(nil)
        return controller
    }

    private final class Controller: NSWindowController, NSWindowDelegate {
        let model: DemoWorkspace
        private var reviewingClose = false

        init() {
            let model = DemoWorkspace(files: true)
            self.model = model
            let window = NSWindow(
                contentRect: NSRect(x: 0, y: 0, width: 1190, height: 725),
                styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                backing: .buffered,
                defer: false
            )
            window.title = "CAN CONTENT"
            window.dressAsField()
            window.contentMinSize = NSSize(width: 940, height: 620)
            window.contentViewController = NSHostingController(
                rootView: ContentView(model: model)
                    .preferredColorScheme(.light)
            )
            window.setContentSize(NSSize(width: 1190, height: 725))
            window.isReleasedWhenClosed = false
            window.setFrameAutosaveName("CANContentMain")
            window.center()
            super.init(window: window)
            window.delegate = self
        }

        required init?(coder: NSCoder) { nil }

        func windowShouldClose(_ sender: NSWindow) -> Bool {
            guard !model.busy, !reviewingClose else { return false }
            guard model.dirty else { return true }
            reviewingClose = true
            Task {
                defer { reviewingClose = false }
                if await model.prepareToClose() { sender.close() }
            }
            return false
        }
    }
}
