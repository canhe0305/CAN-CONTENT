import AppKit
import SwiftUI

// The field: everything around the paper and the slides. Office software dresses the screen up as a
// desk: paper with shadows, folders, pens, highlighters, erasers. Here the surroundings show what the
// work actually is: one text, its structure, which of its parts became slides, and the versions it
// keeps. The page and the slide are forms that the material takes when asked; the field is the
// material.

// The colours come from the chosen theme (Theme.swift); these names are what the views use.
private var now: Palette { ThemeStore.shared.palette }
/// The field: a printed grey, not a desk.
package var void: Color { now.ground }
package var shell: Color { now.ground }
/// Bars and panels: lighter planes laid on the field.
package var paper: Color { now.plane }
/// The second plane: the format bar and the status bar, a step towards the field.
package var paper2: Color { now.plane2 }
package var rule: Color { Color.black.opacity(0.13) }
package var muted: Color { now.muted }
package var ink: Color { now.ink }
// Print colours, at full strength.
package var pink: Color { now.slides }
package var blue: Color { now.word }
package var sky: Color { now.cool }
package var yellow: Color { now.mark }
package var lime: Color { now.bright }
package var leaf: Color { now.both }
package var orange: Color { now.warm }
/// What is happening now: the caret, the current slide, a version being written.
package var signal: Color { now.accent }
package var signalNS: NSColor { now.accentNS }
/// The accent everywhere the earlier palette said green.
package var green: Color { now.accent }
package var selected: Color { now.mark.opacity(0.55) }
/// Each form of the material keeps its colour: Word blue, both green, Slides pink.
package func formColour(_ layout: PaneLayout) -> Color {
    switch layout { case .word: blue; case .both: leaf; case .slides: pink }
}
package var heat: LinearGradient { LinearGradient(colors: [now.accent, now.warm, now.mark], startPoint: .leading, endPoint: .trailing) }
/// Corner radius of the chrome, from the theme.
package var corner: CGFloat { CGFloat(now.theme.radius) }

package func mono(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
    .system(size: size, weight: weight, design: now.theme.mono ? .monospaced : .default)
}

/// A command in the chrome: words, not pictures of office supplies.
package struct ChromeButton: ButtonStyle {
    var primary = false
    /// A panel this command shows is open.
    var on = false
    @Environment(\.isEnabled) private var enabled
    @State private var hovering = false
    package init(primary: Bool = false, on: Bool = false) { (self.primary, self.on) = (primary, on) }

    package func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: corner, style: .continuous)
        return configuration.label
            .font(mono(11.5, primary ? .bold : .medium))
            .tracking(0.3)
            .foregroundStyle(primary ? (enabled ? ink : muted) : on ? Color.white : ink)
            .padding(.horizontal, primary ? 13 : 9)
            .frame(height: 24)
            // The primary command glows only when there is something for it to do.
            .background {
                if primary { if enabled { shape.fill(heat) } else { shape.fill(Color.black.opacity(0.07)) } }
                else if on { shape.fill(ink) }
                else if hovering && enabled { shape.fill(yellow) }
            }
            .contentShape(shape)
            .opacity(enabled ? (configuration.isPressed ? 0.6 : 1) : primary ? 1 : 0.35)
            .onHover { hovering = $0 }
    }
}

/// A pane's name as a printed tag in its colour.
package struct FormTag: View {
    let title: String
    let colour: Color
    var text: Color = .white
    package init(_ title: String, _ colour: Color, text: Color = .white) { (self.title, self.colour, self.text) = (title, colour, text) }

    package var body: some View {
        Text(title).font(mono(10.5, .bold)).tracking(1).foregroundStyle(text).fixedSize()
            .padding(.horizontal, 8).frame(height: 18)
            .background(RoundedRectangle(cornerRadius: min(corner, 9), style: .continuous).fill(colour))
    }
}

/// Each form's ground: Word on pale blue, Slides on pale pink. Flat colour and a faint dot grid,
/// so the page and the slides carry the detail and the ground only says which form this is.
package var wordGround: Color { now.wordGround }
package var slidesGround: Color { now.slidesGround }

/// The field itself: a ground colour with a faint dot grid, not a desk.
package struct FieldGrid: View {
    var ground: Color = void
    package init(ground: Color = void) { self.ground = ground }
    package var body: some View {
        ZStack {
            ground
            // A tile repeated by the layer: the pane can change size without a dot drawn again.
            if ThemeStore.shared.theme.dots { DotTiles(ink: ThemeStore.shared.palette.inkNS) }
        }
        .allowsHitTesting(false)
    }
}

/// A dot every 36 points, as a pattern the layer repeats: never redrawn when the size changes.
private struct DotTiles: NSViewRepresentable {
    let ink: NSColor
    func makeNSView(context: Context) -> NSView {
        let view = NSView()
        view.wantsLayer = true
        return view
    }
    func updateNSView(_ view: NSView, context: Context) {
        let step: CGFloat = 36
        let tile = NSImage(size: NSSize(width: step, height: step), flipped: true) { _ in
            ink.withAlphaComponent(0.16).setFill()
            NSRect(x: step / 2 - 0.75, y: step / 2 - 0.75, width: 1.5, height: 1.5).fill()
            return true
        }
        view.layer?.backgroundColor = NSColor(patternImage: tile).cgColor
    }
    func sizeThatFits(_ proposal: ProposedViewSize, nsView: NSView, context: Context) -> CGSize? {
        CGSize(width: proposal.width ?? 400, height: proposal.height ?? 400)
    }
}

package struct BarButton: ButtonStyle {
    let on: Bool
    package init(on: Bool) { self.on = on }
    package func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .padding(.horizontal, 7).padding(.vertical, 4)
            .foregroundStyle(on ? Color.white : ink)
            .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(on ? pink : configuration.isPressed ? yellow : .clear))
            .contentShape(Rectangle())
    }
}

/// A colour's dot for the menu: menus draw only text and pictures, so it is a picture.
package func swatch(_ hex: String) -> NSImage {
    let v = Int(hex, radix: 16) ?? 0
    let colour = NSColor(srgbRed: CGFloat((v >> 16) & 255) / 255, green: CGFloat((v >> 8) & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
    let image = NSImage(size: NSSize(width: 12, height: 12), flipped: false) { rect in
        colour.setFill()
        NSBezierPath(ovalIn: rect.insetBy(dx: 1, dy: 1)).fill()
        return true
    }
    image.isTemplate = false
    return image
}

private struct BelowFold: EnvironmentKey { static let defaultValue: CGFloat = 0 }

extension EnvironmentValues {
    /// The share of a part's height laid out below it, out of sight (`PaneView.fold`): a scroll
    /// view in it keeps its content and indicators above that.
    package var belowFold: CGFloat {
        get { self[BelowFold.self] }
        set { self[BelowFold.self] = newValue }
    }
}
