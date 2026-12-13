import AppKit
import SwiftUI

/// Slide text drawn from the runs the conversion module reads (the same reading as Word), so the
/// slide never interprets Markdown on its own. AppKit, so Chinese italic can be slanted.
struct RichLabel: NSViewRepresentable {
    let spans: [SlideSpan]
    let size: CGFloat
    let heading: Bool

    final class Coordinator { var shown: ([SlideSpan], CGFloat, Bool)? }
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> NSTextField {
        let field = NSTextField(wrappingLabelWithString: "")
        field.isSelectable = false
        field.drawsBackground = false
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return field
    }

    func updateNSView(_ field: NSTextField, context: Context) {
        // Lay the text out again only when it changed, not on every redraw of the slide.
        if let shown = context.coordinator.shown, shown.0 == spans, shown.1 == size, shown.2 == heading { return }
        context.coordinator.shown = (spans, size, heading)
        field.attributedStringValue = richSlideText(spans, size: size, heading: heading)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView field: NSTextField, context: Context) -> CGSize? {
        let width = proposal.width ?? 400
        field.preferredMaxLayoutWidth = width
        return CGSize(width: width, height: field.intrinsicContentSize.height)
    }
}

let slideInk = NSColor(srgbRed: 0.09, green: 0.16, blue: 0.15, alpha: 1)
private let slideLink = NSColor(srgbRed: 0.09, green: 0.28, blue: 0.57, alpha: 1)

func richSlideText(_ spans: [SlideSpan], size: CGFloat, heading: Bool) -> NSAttributedString {
    let out = NSMutableAttributedString()
    for span in spans {
        let small = span.sup || span.sub
        var font = NSFont.systemFont(ofSize: small ? size * 0.65 : size, weight: heading || span.bold ? .bold : .regular)
        if span.italic { font = NSFontManager.shared.convert(font, toHaveTrait: .italicFontMask) }
        var color = slideInk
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
