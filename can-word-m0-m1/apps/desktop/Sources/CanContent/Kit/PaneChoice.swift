import Foundation
import Observation

/// One draft, three views. Switching only changes what is shown; the draft is never converted.
package enum PaneLayout: String, CaseIterable {
    case word = "Word", both = "兩者", slides = "Slides"
}

/// Which view is shown (Word, 兩者, Slides) and Word's share of the width: kept here and read by the
/// views and the panes, and written to the preferences afterwards on another thread.
///
/// They were the preferences themselves (`@AppStorage`). Setting a preference tells every observer of
/// the preferences at once, and the next read builds them again: 4–6 ms, most of the frame in which
/// the W────S slider or the strip is let go.
@MainActor @Observable package final class PaneChoice {
    package static let shared = PaneChoice()

    package var layout: PaneLayout {
        didSet {
            guard layout != oldValue else { return }
            layoutNow = layout
            Self.changed?(layout)
            save("CANContentPaneLayout", layout.rawValue)
        }
    }
    package var split: Double {
        didSet { if split != oldValue { save("CANContentSplit", split) } }
    }
    /// Whether the W────S slider and the strip pull to the ends and to 30, 50 and 70 (顯示 › 滑桿吸附).
    /// Off, the edge stays where it is let go, and only the very end shows one form alone.
    @ObservationIgnored package var snap: Bool {
        didSet { if snap != oldValue { save("CANContentSnap", snap) } }
    }
    /// `layout`, read without being watched: for a view that must not be updated when it changes
    /// (the Word editor waits behind the Slides view and catches up in its own turn).
    @ObservationIgnored package private(set) var layoutNow: PaneLayout

    /// For checks: told when the view changes.
    @ObservationIgnored static var changed: ((PaneLayout) -> Void)?

    private init() {
        let defaults = UserDefaults.standard
        let layout = defaults.string(forKey: "CANContentPaneLayout").flatMap(PaneLayout.init(rawValue:)) ?? .both
        self.layout = layout
        layoutNow = layout
        split = defaults.object(forKey: "CANContentSplit") as? Double ?? 0.48
        snap = defaults.object(forKey: "CANContentSnap") as? Bool ?? true
    }

    nonisolated private static let writer = DispatchQueue(label: "app.can.content.preferences", qos: .utility)

    private func save(_ key: String, _ value: some Sendable) {
        Self.writer.async { UserDefaults.standard.set(value, forKey: key) }
    }

    /// Returns once what was set has been written to the preferences.
    package nonisolated static func written() { writer.sync {} }
}
