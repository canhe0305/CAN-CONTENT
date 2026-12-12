import AppKit
import SwiftUI

@main
struct CanContentApp: App {
    @NSApplicationDelegateAdaptor(ContentAppDelegate.self) private var delegate
    @State private var model = DemoWorkspace()

    var body: some Scene {
        Window("CAN CONTENT", id: "workspace") {
            ContentView(model: model)
                .preferredColorScheme(.light)
                .task {
                    delegate.model = model
                    if CommandLine.arguments.contains("--smoke") {
                        await DemoSmoke.run(model)
                    } else if model.snapshot == nil {
                        await model.load()
                    }
                }
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1190, height: 725)
        .windowResizability(.contentMinSize)
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("匯入文字…") { Task { await model.chooseImport() } }
                    .keyboardShortcut("o")
                    .disabled(model.busy || model.snapshot == nil)
            }
            CommandGroup(replacing: .saveItem) {
                Button("儲存版本") { Task { await model.save() } }
                    .keyboardShortcut("s")
                    .disabled(!model.canSave)
            }
        }
    }
}

@MainActor
final class ContentAppDelegate: NSObject, NSApplicationDelegate {
    weak var model: DemoWorkspace?

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let model else { return .terminateNow }
        if model.busy { return .terminateCancel }
        guard model.dirty else { return .terminateNow }
        Task {
            let canQuit = await model.prepareToNavigate()
            sender.reply(toApplicationShouldTerminate: canQuit)
        }
        return .terminateLater
    }
}
