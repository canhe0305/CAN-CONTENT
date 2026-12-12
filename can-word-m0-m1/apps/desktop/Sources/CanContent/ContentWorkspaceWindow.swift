import AppKit
import SwiftUI

@MainActor
public enum ContentWorkspaceWindow {
    private static var controller: Controller?

    public static var isKey: Bool { controller?.window?.isKeyWindow == true }
    public static var hasDraft: Bool { controller?.model.dirty == true }
    public static var isBusy: Bool { controller?.model.busy == true }

    public static func show() {
        let controller = showWindow()
        if controller.model.snapshot == nil {
            Task { await controller.model.load() }
        }
    }

    public static func saveVersion() {
        guard let model = controller?.model else { return }
        Task { await model.save() }
    }

    public static func prepareToQuit() async -> Bool {
        guard let model = controller?.model else { return true }
        return await model.prepareToClose()
    }

    public static func runSmoke() async {
        let controller = showWindow()
        await DemoSmoke.run(controller.model)
    }

    private static func showWindow() -> Controller {
        let controller = controller ?? Controller()
        self.controller = controller
        controller.showWindow(nil)
        controller.window?.makeKeyAndOrderFront(nil)
        return controller
    }

    private final class Controller: NSWindowController, NSWindowDelegate {
        let model: DemoWorkspace
        private var reviewingClose = false

        init() {
            let model = DemoWorkspace()
            self.model = model
            let window = NSWindow(
                contentRect: NSRect(x: 0, y: 0, width: 1190, height: 725),
                styleMask: [.titled, .closable, .miniaturizable, .resizable],
                backing: .buffered,
                defer: false
            )
            window.title = "CAN CONTENT · 版本與引用"
            window.contentMinSize = NSSize(width: 940, height: 620)
            window.contentViewController = NSHostingController(
                rootView: ContentView(model: model)
                    .preferredColorScheme(.light)
            )
            window.setContentSize(NSSize(width: 1190, height: 725))
            window.isReleasedWhenClosed = false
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
