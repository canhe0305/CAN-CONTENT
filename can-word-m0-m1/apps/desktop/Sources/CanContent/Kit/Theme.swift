import AppKit
import SwiftUI

/// The look of the app itself: its grounds, planes, ink and the colour of each form. A theme
/// never reaches the paper: exported Word, PDF and slides keep their own colours.
package struct Theme: Codable, Equatable, Identifiable, Sendable {
    package var id: String
    package var name: String
    /// The field: everything around the page and the slides.
    package var ground: String
    /// Bars and panels: planes laid on the field.
    package var plane: String
    /// Text of the interface, and its quieter form.
    package var ink: String
    package var muted: String
    /// Each form keeps its colour.
    package var word: String
    package var both: String
    package var slides: String
    /// What is happening now: the caret, the current slide, a version being written.
    package var accent: String
    /// Hover and selection.
    package var mark: String
    /// Three more print colours, for the document strip and the save button.
    package var warm: String
    package var bright: String
    package var cool: String
    /// How strongly the Word and Slides grounds take their form's colour (0.08–0.4).
    package var tint: Double
    /// Corner radius of buttons, tags and the view slider (0 is a sharp print edge).
    package var radius: Double
    /// A faint dot grid on the grounds.
    package var dots: Bool
    /// Commands in a monospaced face, or in the system face.
    package var mono: Bool

    static let print = Theme(id: "print", name: "印刷", ground: "D5D5D1", plane: "F4F3F0", ink: "121214", muted: "666663",
                             word: "5473FA", both: "2EB36B", slides: "FF3D8F", accent: "FF3D8F", mark: "FAE040",
                             warm: "FF6B2B", bright: "DBF547", cool: "8CC7FF", tint: 0.22, radius: 12, dots: true, mono: true)
    static let newspaper = Theme(id: "newspaper", name: "報紙", ground: "E4E2DC", plane: "F8F7F3", ink: "111111", muted: "6B6B68",
                                 word: "111111", both: "6B6B68", slides: "E0201B", accent: "E0201B", mark: "E8E3D2",
                                 warm: "E0201B", bright: "C9C5B8", cool: "A9A69C", tint: 0.1, radius: 0, dots: false, mono: false)
    static let neon = Theme(id: "neon", name: "螢光", ground: "E7E4F6", plane: "FFFFFF", ink: "15121F", muted: "6A6580",
                            word: "2F5BEA", both: "00C46A", slides: "FF2E93", accent: "FF5A1F", mark: "FFF03A",
                            warm: "FF8A00", bright: "B6FF3B", cool: "59D8FF", tint: 0.28, radius: 16, dots: true, mono: true)
    static let quiet = Theme(id: "quiet", name: "安靜", ground: "DCDDD8", plane: "EFEFEA", ink: "2A2B2A", muted: "7A7B77",
                             word: "6F86B8", both: "7FA08A", slides: "C08497", accent: "C0614F", mark: "E9DDA8",
                             warm: "D39368", bright: "CBD5A0", cool: "B8CCDA", tint: 0.18, radius: 6, dots: false, mono: false)
    static let presets = [print, newspaper, neon, quiet]
}

/// A theme's colours, made once when it is chosen.
package struct Palette {
    package let theme: Theme
    package let ground, plane, plane2, ink, muted, word, both, slides, accent, mark, warm, bright, cool: Color
    let wordGround, slidesGround: Color
    package let accentNS, planeNS, wordNS, inkNS, mutedNS, wordGroundNS, slidesGroundNS: NSColor

    init(_ t: Theme) {
        theme = t
        ground = Color(hex: t.ground); plane = Color(hex: t.plane); ink = Color(hex: t.ink); muted = Color(hex: t.muted)
        // The second plane (the format bar, the status bar): between the plane and the field.
        plane2 = Color(nsColor: NSColor(hex: t.plane).blended(withFraction: 0.32, of: NSColor(hex: t.ground)) ?? NSColor(hex: t.plane))
        word = Color(hex: t.word); both = Color(hex: t.both); slides = Color(hex: t.slides)
        accent = Color(hex: t.accent); mark = Color(hex: t.mark)
        warm = Color(hex: t.warm); bright = Color(hex: t.bright); cool = Color(hex: t.cool)
        let tint = min(0.4, max(0.08, t.tint))
        wordGround = Color(nsColor: NSColor.white.blended(withFraction: tint, of: NSColor(hex: t.word)) ?? .white)
        slidesGround = Color(nsColor: NSColor.white.blended(withFraction: tint, of: NSColor(hex: t.slides)) ?? .white)
        accentNS = NSColor(hex: t.accent)
        planeNS = NSColor(hex: t.plane)
        wordNS = NSColor(hex: t.word)
        inkNS = NSColor(hex: t.ink)
        mutedNS = NSColor(hex: t.muted)
        wordGroundNS = NSColor.white.blended(withFraction: tint, of: NSColor(hex: t.word)) ?? .white
        slidesGroundNS = NSColor.white.blended(withFraction: tint, of: NSColor(hex: t.slides)) ?? .white
    }
}

/// The chosen theme and the user's own, kept in the preferences. Changing it redraws every view
/// that reads a colour; the Word editor, drawn by AppKit, is told by a notification.
@Observable package final class ThemeStore: @unchecked Sendable {
    package nonisolated(unsafe) static let shared = ThemeStore()
    package static let changed = Notification.Name("CANThemeChanged")

    package private(set) var palette: Palette
    /// Themes the user made, after the presets.
    private(set) var custom: [Theme]

    package var theme: Theme { palette.theme }
    package var all: [Theme] { Theme.presets + custom }

    private init() {
        let defaults = UserDefaults.standard
        let mine = (defaults.data(forKey: "CANThemes")).flatMap { try? JSONDecoder().decode([Theme].self, from: $0) } ?? []
        let id = defaults.string(forKey: "CANTheme") ?? Theme.print.id
        custom = mine
        palette = Palette((Theme.presets + mine).first { $0.id == id } ?? .print)
    }

    package func use(_ theme: Theme) {
        guard theme != palette.theme else { return }
        palette = Palette(theme)
        UserDefaults.standard.set(theme.id, forKey: "CANTheme")
        NotificationCenter.default.post(name: Self.changed, object: nil)
    }

    package func isPreset(_ theme: Theme) -> Bool { Theme.presets.contains { $0.id == theme.id } }

    /// Keep a user's theme (new or changed) and use it.
    package func save(_ theme: Theme) {
        guard !isPreset(theme) else { return }
        if let i = custom.firstIndex(where: { $0.id == theme.id }) { custom[i] = theme } else { custom.append(theme) }
        store()
        if palette.theme.id == theme.id { palette = Palette(theme); NotificationCenter.default.post(name: Self.changed, object: nil) }
        else { use(theme) }
    }

    /// A copy of a theme the user can change.
    package func copy(of theme: Theme) -> Theme {
        var copy = theme
        copy.id = UUID().uuidString
        var name = theme.name + " 副本"
        var n = 2
        while all.contains(where: { $0.name == name }) { name = theme.name + " 副本 \(n)"; n += 1 }
        copy.name = name
        save(copy)
        return copy
    }

    package func delete(_ theme: Theme) {
        custom.removeAll { $0.id == theme.id }
        store()
        if palette.theme.id == theme.id { use(.print) }
    }

    private func store() {
        UserDefaults.standard.set(try? JSONEncoder().encode(custom), forKey: "CANThemes")
    }

    /// A theme file: the theme as JSON.
    package static func data(_ theme: Theme) -> Data? {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        return try? encoder.encode(theme)
    }

    /// A theme read from a file, as a new theme of the user's.
    package func read(_ data: Data) -> Theme? {
        guard var theme = try? JSONDecoder().decode(Theme.self, from: data) else { return nil }
        let hexes = [theme.ground, theme.plane, theme.ink, theme.muted, theme.word, theme.both, theme.slides,
                     theme.accent, theme.mark, theme.warm, theme.bright, theme.cool]
        guard hexes.allSatisfy({ $0.count == 6 && UInt32($0, radix: 16) != nil }) else { return nil }
        theme.id = UUID().uuidString
        if all.contains(where: { $0.name == theme.name }) { theme.name += "（匯入）" }
        save(theme)
        return theme
    }
}

extension Color {
    package init(hex: String) { self.init(nsColor: NSColor(hex: hex)) }
}

extension NSColor {
    package convenience init(hex: String) {
        let v = UInt32(hex, radix: 16) ?? 0
        self.init(srgbRed: CGFloat((v >> 16) & 0xFF) / 255, green: CGFloat((v >> 8) & 0xFF) / 255, blue: CGFloat(v & 0xFF) / 255, alpha: 1)
    }

    /// `RRGGBB`.
    package var hex: String {
        let c = usingColorSpace(.sRGB) ?? self
        return String(format: "%02X%02X%02X", Int((c.redComponent * 255).rounded()), Int((c.greenComponent * 255).rounded()), Int((c.blueComponent * 255).rounded()))
    }
}
