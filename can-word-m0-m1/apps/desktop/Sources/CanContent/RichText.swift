import AppKit
import SwiftUI

/// Slide text with `**bold**` and `*italic*` shown as formatting (markers hidden). Uses AppKit so
/// Chinese italic can be slanted, which SwiftUI Text cannot do.
struct RichLabel: NSViewRepresentable {
    let text: String
    let size: CGFloat
    let heading: Bool

    func makeNSView(context: Context) -> NSTextField {
        let field = NSTextField(wrappingLabelWithString: "")
        field.isSelectable = false
        field.drawsBackground = false
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return field
    }

    func updateNSView(_ field: NSTextField, context: Context) {
        field.attributedStringValue = richSlideText(text, size: size, heading: heading)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView field: NSTextField, context: Context) -> CGSize? {
        let width = proposal.width ?? 400
        field.preferredMaxLayoutWidth = width
        return CGSize(width: width, height: field.intrinsicContentSize.height)
    }
}

func richSlideText(_ text: String, size: CGFloat, heading: Bool) -> NSAttributedString {
    let out = NSMutableAttributedString()
    let ink = NSColor(srgbRed: 0.09, green: 0.16, blue: 0.15, alpha: 1)
    var bold = false, italic = false
    var buffer = ""
    func flush() {
        guard !buffer.isEmpty else { return }
        var font = NSFont.systemFont(ofSize: size, weight: heading || bold ? .bold : .regular)
        if italic { font = NSFontManager.shared.convert(font, toHaveTrait: .italicFontMask) }
        var attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: ink]
        if italic { attributes[.obliqueness] = 0.2 }
        out.append(NSAttributedString(string: buffer, attributes: attributes))
        buffer = ""
    }
    guard balanced(text) else {
        return NSAttributedString(string: text, attributes: [.font: NSFont.systemFont(ofSize: size, weight: heading ? .bold : .regular), .foregroundColor: ink])
    }
    let chars = Array(text)
    var i = 0
    while i < chars.count {
        if chars[i] == "*" {
            flush()
            if i + 1 < chars.count, chars[i + 1] == "*" { bold.toggle(); i += 2 } else { italic.toggle(); i += 1 }
        } else { buffer.append(chars[i]); i += 1 }
    }
    flush()
    return out
}

func balanced(_ text: String) -> Bool {
    var bold = false, italic = false
    let chars = Array(text)
    var i = 0
    while i < chars.count {
        if chars[i] == "*" {
            if i + 1 < chars.count, chars[i + 1] == "*" { bold.toggle(); i += 2 } else { italic.toggle(); i += 1 }
        } else { i += 1 }
    }
    return !bold && !italic
}
