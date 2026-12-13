import CanContentWorkspace
import Foundation

// CAN CONTENT: its own program. It shares the Rust engine with CAN WORD, not CAN WORD's code.
ContentRegistration.registerInBackground()
MainActor.assumeIsolated {
    ContentWorkspaceWindow.runDesktop(register: {})
}

/// CAN SERIES discovery: write `~/.can/apps/can-content.json`, as `AppManifest` in
/// CAN-TRANSLATION/crates/can-protocol defines it. Failures are logged and never affect the app.
enum ContentRegistration {
    static func registerInBackground() {
        DispatchQueue.global(qos: .utility).async {
            do { try register() } catch {
                FileHandle.standardError.write(Data("[can-suite] register failed: \(error)\n".utf8))
            }
        }
    }

    static func register() throws {
        guard let executable = Bundle.main.executablePath else { return }
        let cli = URL(fileURLWithPath: executable).deletingLastPathComponent().appendingPathComponent("canword-engine").path
        let hasCLI = FileManager.default.isExecutableFile(atPath: cli)
        let manifest: [String: Any] = [
            "protocol": 1,
            "id": "can-content",
            "name": "CAN CONTENT",
            "version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
            "executable": executable,
            "cli": hasCLI ? cli : NSNull(),
            "url_scheme": "cancontent",
            "capabilities": hasCLI ? ["word.extract_text", "word.outline", "word.stats", "word.inspect", "word.import_docx", "word.export"] : [],
            "updated_at_ms": UInt64(Date().timeIntervalSince1970 * 1000),
        ]
        let home = ProcessInfo.processInfo.environment["CAN_SUITE_HOME"].flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : URL(fileURLWithPath: $0, isDirectory: true) }
            ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".can", isDirectory: true)
        let dir = home.appendingPathComponent("apps", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let data = try JSONSerialization.data(withJSONObject: manifest, options: [.prettyPrinted, .sortedKeys])
        try data.write(to: dir.appendingPathComponent("can-content.json"), options: .atomic)
    }
}
