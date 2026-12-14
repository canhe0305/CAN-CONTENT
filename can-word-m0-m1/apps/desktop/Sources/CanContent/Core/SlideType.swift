import AppKit
import CanContentKit

// How a slide sets its words: fonts, colours, runs, format commands. Shared by the model, Word
// and Slides.

/// Slide words in slide points, laid out as a slide shows them.
package func slideWords(_ spans: [SlideSpan], points: CGFloat, heading: Bool, look: SlideTheme, align: String?) -> NSAttributedString {
    let text = NSMutableAttributedString(attributedString: richSlideText(spans, size: points, heading: heading, look: look, scale: 1))
    let paragraph = NSMutableParagraphStyle()
    paragraph.alignment = slideAlignment(align)
    text.addAttribute(.paragraphStyle, value: paragraph, range: NSRange(location: 0, length: text.length))
    return text
}

/// Where the first line of `text` has its baseline, from the top.
package func slideFirstBaseline(of text: NSAttributedString) -> CGFloat {
    guard text.length > 0 else { return 0 }
    let storage = NSTextStorage(attributedString: text)
    let manager = NSLayoutManager()
    let container = NSTextContainer(size: CGSize(width: 1e6, height: 1e6))
    container.lineFragmentPadding = 0
    manager.addTextContainer(container)
    storage.addLayoutManager(manager)
    let line = manager.lineFragmentRect(forGlyphAt: 0, effectiveRange: nil)
    // The typesetter gives the baseline from the bottom of the line.
    return line.maxY - manager.typesetter.baselineOffset(in: manager, glyphIndex: 0)
}

let slideInk = NSColor(srgbRed: 0.09, green: 0.16, blue: 0.15, alpha: 1)

/// The slides' look (can_conversion::Theme): colours as 0xRRGGBB, fonts by name.
package struct SlideTheme: Codable, Hashable {
    package var bg = 0xFFFFFF, ink = 0x172927, title = 0x172927
    package var head = "sans", font = "sans"
    package static let plain = SlideTheme()

    /// The fonts a theme can name, with what they are called in the app.
    static let fonts: [(key: String, name: String, family: String?)] = [
        ("sans", "系統黑體（蘋方）", nil), ("hei", "黑體", "Heiti TC"), ("serif", "宋體", "Songti TC"), ("kai", "楷體", "Kaiti TC"),
    ]
}

package func slideColor(_ rgb: Int) -> NSColor {
    NSColor(srgbRed: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255, blue: CGFloat(rgb & 255) / 255, alpha: 1)
}

func slideRGB(_ color: NSColor) -> Int {
    let c = color.usingColorSpace(.sRGB) ?? color
    return Int((c.redComponent * 255).rounded()) << 16 | Int((c.greenComponent * 255).rounded()) << 8 | Int((c.blueComponent * 255).rounded())
}

/// A slide font by theme name; the system font when the family is not installed.
package func slideFont(_ key: String, size: CGFloat, bold: Bool) -> NSFont {
    let stand = NSFont.systemFont(ofSize: size, weight: bold ? .bold : .regular)
    return FontShelf.font("slide|\(key)|\(size)|\(bold)", standIn: stand) {
        guard let family = SlideTheme.fonts.first(where: { $0.key == key })?.family,
              let font = NSFontManager.shared.font(withFamily: family, traits: bold ? .boldFontMask : [], weight: bold ? 9 : 5, size: size)
        else { return stand }
        return font
    } ?? stand
}
/// A typeface by family name, bold when asked; nil when it is not installed.
package func typeface(_ family: String, size: CGFloat, bold: Bool) -> NSFont? {
    FontShelf.font("face|\(family)|\(size)|\(bold)", standIn: nil) {
        NSFontManager.shared.font(withFamily: family, traits: bold ? .boldFontMask : [], weight: bold ? 9 : 5, size: size)
            ?? NSFont(name: family, size: size)
    }
}

/// Fonts kept by what was asked for. The font manager is asked on the main thread only: on another
/// thread a font not yet kept is listed in the thread's `Misses` and a stand-in given, and the
/// words made with it are thrown away (`WordsAhead` asks the main thread for them all at once).
package enum FontShelf {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var kept: [String: NSFont?] = [:]
    private static let missesKey = "FontShelf.misses"

    package final class Misses {
        package var asked: [(key: String, make: () -> NSFont?)] = []
    }

    static func font(_ key: String, standIn: NSFont?, _ make: @escaping () -> NSFont?) -> NSFont? {
        lock.lock()
        let known = kept[key]
        lock.unlock()
        if let known { return known }
        if !Thread.isMainThread {
            let misses = Thread.current.threadDictionary[missesKey] as? Misses
            misses?.asked.append((key, make))
            return standIn
        }
        let made = make()
        keep(key, made)
        return made
    }

    private static func keep(_ key: String, _ font: NSFont?) {
        lock.lock()
        if kept.count > 4000 { kept.removeAll() }
        kept[key] = .some(font)
        lock.unlock()
    }

    /// Runs `work` on this thread listing the fonts it asked for and did not get.
    package static func listing<T>(_ work: () -> T) -> (T, Misses) {
        let misses = Misses()
        Thread.current.threadDictionary[missesKey] = misses
        defer { Thread.current.threadDictionary.removeObject(forKey: missesKey) }
        return (work(), misses)
    }

    /// Makes the fonts listed, on the main thread.
    package static func make(_ misses: Misses) {
        let asked = misses.asked
        guard !asked.isEmpty else { return }
        let fill = { for (key, make) in asked { keep(key, make()) } }
        if Thread.isMainThread { fill() } else { DispatchQueue.main.sync(execute: fill) }
    }
}

private let slideLink = NSColor(srgbRed: 0.09, green: 0.28, blue: 0.57, alpha: 1)

/// `size` is the paragraph's size in view points; words with a size of their own get it times `scale`.
package func richSlideText(_ spans: [SlideSpan], size base: CGFloat, heading: Bool, look: SlideTheme = .plain, scale: CGFloat = 1) -> NSAttributedString {
    let out = NSMutableAttributedString()
    for span in spans {
        let size = span.size.map { max(4, CGFloat($0) * scale) } ?? base
        let small = span.sup || span.sub
        let fontSize = small ? size * 0.65 : size, fontBold = heading || span.bold
        var font = slideFont(heading ? look.head : look.font, size: fontSize, bold: fontBold)
        var named = "slide|\(heading ? look.head : look.font)|\(fontSize)|\(fontBold)"
        if let family = span.font, let own = typeface(family, size: fontSize, bold: fontBold) { font = own; named = "face|\(family)|\(fontSize)|\(fontBold)" }
        if span.italic {
            let upright = font
            font = FontShelf.font("italic|" + named, standIn: upright) { NSFontManager.shared.convert(upright, toHaveTrait: .italicFontMask) } ?? upright
        }
        var color = slideColor(heading ? look.title : look.ink)
        if let rgb = span.color {
            color = NSColor(srgbRed: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                            blue: CGFloat(rgb & 255) / 255, alpha: 1)
        }
        if span.link != nil { color = slideLink }
        var attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color]
        if let rgb = span.highlight {
            attributes[.backgroundColor] = NSColor(srgbRed: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                                                   blue: CGFloat(rgb & 255) / 255, alpha: rgb == 0xFFFF00 ? 0.55 : 1)
        }
        // Chinese fonts have no italic face; slant the glyphs instead.
        if span.italic { attributes[.obliqueness] = 0.2 }
        if span.underline || span.link != nil { attributes[.underlineStyle] = NSUnderlineStyle.single.rawValue }
        if span.strike { attributes[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
        if span.sup { attributes[.baselineOffset] = size * 0.35 }
        if span.sub { attributes[.baselineOffset] = -size * 0.15 }
        out.append(NSAttributedString(string: span.text, attributes: attributes))
    }
    return out
}

// MARK: Editing slide text as it is shown

extension NSAttributedString.Key {
    /// The marks of a run of slide text (SlideSpan.marksKey), so edited text goes back to Markdown.
    package static let slideMarks = NSAttributedString.Key("CANSlideMarks")
}

/// A format command on slide text.
package enum SlideStyle: Equatable {
    case bold, italic, underline, strike, mark, sup, sub, color(Int?), size(Int?), font(String?), highlight(Int?)
    init?(_ open: String) {
        switch open {
        case "**": self = .bold
        case "*": self = .italic
        case "<u>": self = .underline
        case "~~": self = .strike
        case "<mark>": self = .mark
        default: return nil
        }
    }
    /// Whether a run has it.
    package func on(_ s: SlideSpan) -> Bool {
        switch self {
        case .bold: s.bold
        case .italic: s.italic
        case .underline: s.underline
        case .strike: s.strike
        case .mark: s.highlight == 0xFFFF00
        case .sup: s.sup
        case .sub: s.sub
        case .color(let c): s.color == c
        case .size(let z): s.size == z
        case .font(let f): s.font == f
        case .highlight(let h): s.highlight == h
        }
    }
    package func set(_ s: inout SlideSpan, _ value: Bool) {
        switch self {
        case .bold: s.bold = value
        case .italic: s.italic = value
        case .underline: s.underline = value
        case .strike: s.strike = value
        case .mark: s.highlight = value ? 0xFFFF00 : nil
        case .sup: s.sup = value; if value { s.sub = false }
        case .sub: s.sub = value; if value { s.sup = false }
        case .color(let c): s.color = c
        case .size(let z): s.size = z
        case .font(let f): s.font = f
        case .highlight(let h): s.highlight = h
        }
    }
    /// Set to its value whatever was there (colour, size), rather than switched on and off.
    package var replaces: Bool {
        switch self {
        case .color, .size, .font, .highlight: true
        default: false
        }
    }
}

/// The attributes of one run of slide text, with its marks kept for saving.
package func slideAttributes(_ span: SlideSpan, size: CGFloat, heading: Bool, look: SlideTheme, align: NSTextAlignment, scale: CGFloat = 1) -> [NSAttributedString.Key: Any] {
    var attributes = richSlideText([SlideSpan(text: " ", marks: span.marksKey)], size: size, heading: heading, look: look, scale: scale)
        .attributes(at: 0, effectiveRange: nil)
    let paragraph = NSMutableParagraphStyle()
    paragraph.alignment = align
    attributes[.paragraphStyle] = paragraph
    attributes[.slideMarks] = span.marksKey
    return attributes
}

package func slideAlignment(_ value: String?) -> NSTextAlignment {
    switch value {
    case "center": .center
    case "right": .right
    case "justify": .justified
    default: .natural
    }
}

/// A text view editing a slide box's words (Slides' `SlideTextView`). The model asks it what is
/// picked and has it apply a format; it does not know the view itself.
@MainActor package protocol SlideWordsEditor: NSTextView {
    /// The paragraph's size in view points, and view points per slide point.
    var size: CGFloat { get }
    var scale: CGFloat { get }
    /// The size of the words picked, in slide points; nil when it is the paragraph's own.
    var pickedSize: Int? { get }
    func apply(_ style: SlideStyle)
}
