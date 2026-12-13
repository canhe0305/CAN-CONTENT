import AppKit
import SwiftUI

// The field: everything around the paper and the slides. Office software dresses the screen up as a
// desk: paper with shadows, folders, pens, highlighters, erasers. Here the surroundings show what the
// work actually is: one text, its structure, which of its parts became slides, and the versions it
// keeps. The page and the slide are forms that the material takes when asked; the field is the
// material.

/// The field: a printed grey, not a desk.
let void = Color(red: 0.835, green: 0.835, blue: 0.82)
let shell = void
/// Bars and panels: lighter shapes laid on the field.
let paper = Color(red: 0.955, green: 0.953, blue: 0.94)
let rule = Color.black.opacity(0.13)
let muted = Color(red: 0.40, green: 0.40, blue: 0.39)
let ink = Color(red: 0.07, green: 0.07, blue: 0.08)
// Print colours, at full strength.
let pink = Color(red: 1.0, green: 0.24, blue: 0.56)
let blue = Color(red: 0.33, green: 0.45, blue: 0.98)
let sky = Color(red: 0.55, green: 0.78, blue: 1.0)
let yellow = Color(red: 0.98, green: 0.88, blue: 0.25)
let lime = Color(red: 0.86, green: 0.96, blue: 0.28)
let leaf = Color(red: 0.18, green: 0.70, blue: 0.42)
let orange = Color(red: 1.0, green: 0.42, blue: 0.17)
/// What is happening now: the caret, the current slide, a version being written.
let signal = pink
let signalNS = NSColor(srgbRed: 1.0, green: 0.24, blue: 0.56, alpha: 1)
/// The accent everywhere the earlier palette said green.
let green = signal
let selected = yellow.opacity(0.55)
/// Each form of the material keeps its colour: Word blue, both green, Slides pink.
func formColour(_ layout: PaneLayout) -> Color {
    switch layout { case .word: blue; case .both: leaf; case .slides: pink }
}
let heat = LinearGradient(colors: [pink, orange, yellow], startPoint: .leading, endPoint: .trailing)

func mono(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
    .system(size: size, weight: weight, design: .monospaced)
}

/// A command in the chrome: words, not pictures of office supplies.
struct ChromeButton: ButtonStyle {
    var primary = false
    /// A panel this command shows is open.
    var on = false
    @Environment(\.isEnabled) private var enabled
    @State private var hovering = false

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
        return configuration.label
            .font(mono(11.5, primary ? .bold : .medium))
            .tracking(0.3)
            .foregroundStyle(primary ? (enabled ? ink : muted) : on ? Color.white : ink)
            .padding(.horizontal, primary ? 13 : 9)
            .frame(height: 24)
            // The primary command glows only when there is something for it to do.
            .background {
                if primary { if enabled { shape.fill(heat) } else { shape.strokeBorder(Color.black.opacity(0.22)) } }
                else if on { shape.fill(ink) }
                else if hovering && enabled { shape.fill(yellow) }
            }
            .contentShape(shape)
            .opacity(enabled ? (configuration.isPressed ? 0.6 : 1) : primary ? 1 : 0.35)
            .onHover { hovering = $0 }
    }
}

/// Word, 兩者, Slides: three forms of the same material, numbered as ⌘1–3, each in its colour.
struct FormSwitch: View {
    @Binding var layout: PaneLayout

    var body: some View {
        HStack(spacing: 3) {
            ForEach(Array(PaneLayout.allCases.enumerated()), id: \.element) { index, form in
                let on = form == layout
                let colour = formColour(form)
                Button { layout = form } label: {
                    HStack(spacing: 5) {
                        Text("0\(index + 1)").foregroundStyle(on ? Color.white.opacity(0.75) : colour)
                        Text(form.rawValue.uppercased()).foregroundStyle(on ? Color.white : ink)
                    }
                    .font(mono(11.5, on ? .bold : .medium))
                    .padding(.horizontal, 10)
                    .frame(height: 24)
                    .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(on ? colour : .clear))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? [.isSelected] : [])
            }
        }
        .padding(2)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.black.opacity(0.06)))
        .help("Word（⌘1）· 兩者（⌘2）· Slides（⌘3）")
    }
}

/// A pane's name as a printed tag in its colour.
struct FormTag: View {
    let title: String
    let colour: Color
    var text: Color = .white
    init(_ title: String, _ colour: Color, text: Color = .white) { (self.title, self.colour, self.text) = (title, colour, text) }

    var body: some View {
        Text(title).font(mono(10.5, .bold)).tracking(1).foregroundStyle(text)
            .padding(.horizontal, 8).frame(height: 18)
            .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(colour))
    }
}


/// Each form's ground: Word on pale blue, Slides on pale pink. Flat colour and a faint dot grid,
/// so the page and the slides carry the detail and the ground only says which form this is.
let wordGround = Color(red: 0.855, green: 0.885, blue: 0.985)
let slidesGround = Color(red: 0.985, green: 0.875, blue: 0.915)

/// The field itself: a ground colour with a faint dot grid, not a desk.
struct FieldGrid: View {
    var ground: Color = void
    var body: some View {
        ZStack {
            ground
            Canvas { g, size in
                let step: CGFloat = 36
                var path = Path()
                var y = step / 2
                while y < size.height {
                    var x = step / 2
                    while x < size.width {
                        path.addRect(CGRect(x: x - 0.75, y: y - 0.75, width: 1.5, height: 1.5))
                        x += step
                    }
                    y += step
                }
                g.fill(path, with: .color(ink.opacity(0.16)))
            }
        }
        .allowsHitTesting(false)
    }
}

/// The document as one strip, top to bottom: every heading, every paragraph and how it reached the
/// slides (whole, as one sentence, or kept in Word), pictures, slide breaks and the caret. Click or
/// drag to go there.
struct Spectrum: View {
    @Bindable var model: DemoWorkspace
    @State private var pulse: Date?

    var body: some View {
        let plan = model.slides
        let caret = model.selection.location
        let blocks = plan.pages.enumerated().flatMap { page, blocks in blocks.map { (page, $0) } }
        let total = max(1, blocks.map { $0.1.end }.max() ?? 1, caret)
        TimelineView(.animation(minimumInterval: 1 / 30, paused: pulse == nil)) { context in
            let age = pulse.map { context.date.timeIntervalSince($0) } ?? 9
            Canvas { g, size in
                let pad: CGFloat = 14
                let height = size.height - pad * 2
                func y(_ offset: Int) -> CGFloat { pad + CGFloat(offset) / CGFloat(total) * height }
                // Slide breaks: where a new form begins.
                var lastPage = -1
                for (page, b) in blocks where page != lastPage && !b.only {
                    lastPage = page
                    let top = y(b.start)
                    g.fill(Path(CGRect(x: 0, y: top, width: size.width, height: 0.6)), with: .color(.white.opacity(0.22)))
                }
                for (_, b) in blocks {
                    let top = y(b.start), extent = max(1, y(b.end) - top - 0.6)
                    if b.only {
                        // On the slides only: outside the paper, at the strip's edge.
                        g.fill(Path(ellipseIn: CGRect(x: size.width - 8, y: top - 2.5, width: 5, height: 5)), with: .color(lime))
                    } else if b.role == "image" {
                        g.fill(Path(ellipseIn: CGRect(x: 8, y: top, width: 14, height: 14)), with: .color(leaf))
                    } else if b.role.hasPrefix("h") {
                        g.fill(Path(CGRect(x: 3, y: top, width: size.width - 6, height: 2.4)), with: .color(yellow))
                    } else if b.notes {
                        g.fill(Path(CGRect(x: 8, y: top, width: 18, height: extent)), with: .color(blue))
                    } else if b.condensed {
                        g.fill(Path(CGRect(x: 8, y: top, width: 18, height: extent)), with: .color(sky.opacity(0.9)))
                        g.fill(Path(CGRect(x: 8, y: top, width: 18, height: min(extent, 2.6))), with: .color(pink))
                    } else if b.role == "table" {
                        g.fill(Path(CGRect(x: 8, y: top, width: 18, height: extent)), with: .color(orange))
                    } else {
                        // On the slides whole: pink stripes.
                        var stripes = Path()
                        for k in 0..<5 { stripes.addRect(CGRect(x: 8 + CGFloat(k) * 4, y: top, width: 2.4, height: extent)) }
                        g.fill(stripes, with: .color(pink))
                    }
                }
                // The caret, and the signal it sends when it moves.
                let at = y(min(caret, total))
                if age < 0.9 {
                    let k = age / 0.9
                    let spread = CGFloat(4 + 26 * k)
                    g.fill(Path(CGRect(x: 0, y: at - spread, width: size.width, height: spread * 2)),
                           with: .color(lime.opacity(0.4 * (1 - k))))
                }
                g.fill(Path(CGRect(x: 0, y: at - 1, width: size.width, height: 2)), with: .color(lime))
                var mark = Path()
                mark.move(to: CGPoint(x: 0, y: at - 4)); mark.addLine(to: CGPoint(x: 5, y: at)); mark.addLine(to: CGPoint(x: 0, y: at + 4))
                g.fill(mark, with: .color(lime))
                let percent = Text("\(Int((Double(min(caret, total)) / Double(total) * 100).rounded()))").font(mono(8.5, .bold)).foregroundColor(lime)
                g.draw(percent, at: CGPoint(x: size.width / 2, y: size.height - 6))
            }
        }
        .background(ink)
        // AppKit takes the clicks, so the first one counts even when the window is in the background.
        .overlay { StripClicks { y, height in jump(y, height: height, total: total, blocks: blocks.map(\.1)) } }
        .onChange(of: caret) { _, _ in
            guard !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else { return }
            let started = Date.now
            pulse = started
            Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(950))
                if pulse == started { pulse = nil }
            }
        }
        .accessibilityLabel("文件全貌")
    }

    private func jump(_ y: CGFloat, height: CGFloat, total: Int, blocks: [SlideBlock]) {
        guard model.snapshot != nil else { return }
        let span = max(1, height - 28)
        let offset = Int((min(max(0, y - 14), span) / span) * CGFloat(total))
        // The start of the paragraph there, so the jump lands on a line, not inside a word.
        let start = blocks.filter { !$0.only && $0.start <= offset }.map(\.start).max() ?? 0
        if start != model.selection.location { model.jump(toOffset: start) }
    }
}

/// Clicks and drags on the strip, as a height from its top.
private struct StripClicks: NSViewRepresentable {
    let pressed: (CGFloat, CGFloat) -> Void

    final class Area: NSView {
        var pressed: ((CGFloat, CGFloat) -> Void)?
        override var isFlipped: Bool { true }
        override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
        override func mouseDown(with event: NSEvent) { report(event) }
        override func mouseDragged(with event: NSEvent) { report(event) }
        override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }
        private func report(_ event: NSEvent) {
            pressed?(convert(event.locationInWindow, from: nil).y, bounds.height)
        }
    }

    func makeNSView(context: Context) -> Area {
        let area = Area()
        area.toolTip = "整份文件從上到下：黃線是標題，粉紅條紋是整段上了投影片，淺藍是濃縮成一句，藍色只留在 Word，綠圓是圖片，綠點只在投影片。點一下或拖動跳過去"
        return area
    }
    func updateNSView(_ view: Area, context: Context) { view.pressed = pressed }
}

/// A form appearing: a line sweeps the field and says what it became.
struct FormFlash: View {
    let stamp: Date?
    let label: String

    var body: some View {
        if let stamp {
            TimelineView(.animation(minimumInterval: 1 / 60)) { context in
                let t = context.date.timeIntervalSince(stamp)
                Canvas { g, size in
                    let sweep = min(1, t / 0.55)
                    let eased = 1 - pow(1 - sweep, 3)
                    let y = eased * size.height
                    let fade = max(0, 1 - max(0, t - 0.55) / 0.6)
                    let band = CGRect(x: 0, y: max(0, y - 120), width: size.width, height: min(120, y))
                    g.fill(Path(band), with: .linearGradient(Gradient(colors: [sky.opacity(0), pink.opacity(0.22 * fade)]),
                                                            startPoint: CGPoint(x: 0, y: band.minY), endPoint: CGPoint(x: 0, y: band.maxY)))
                    g.fill(Path(CGRect(x: 0, y: y - 5, width: size.width, height: 10)),
                           with: .linearGradient(Gradient(colors: [pink, orange, yellow, lime, sky, blue].map { $0.opacity(fade) }),
                                                 startPoint: .zero, endPoint: CGPoint(x: size.width, y: 0)))
                    let text = Text(label).font(mono(12, .bold)).foregroundColor(ink.opacity(fade))
                    let at = CGPoint(x: size.width - 40, y: min(size.height - 20, max(20, y - 22)))
                    let width = CGFloat(label.count) * 9 + 28
                    g.fill(Path(roundedRect: CGRect(x: at.x - width + 14, y: at.y - 12, width: width, height: 24), cornerRadius: 12),
                           with: .color(yellow.opacity(fade)))
                    g.draw(text, at: at, anchor: .trailing)
                }
            }
            .allowsHitTesting(false)
        }
    }
}

/// The empty part of the top bar moves the window, as a title bar does.
struct DragArea: NSViewRepresentable {
    final class Area: NSView {
        override var mouseDownCanMoveWindow: Bool { true }
        override func mouseDown(with event: NSEvent) {
            if event.clickCount == 2 { window?.performZoom(nil) } else { window?.performDrag(with: event) }
        }
    }
    func makeNSView(context: Context) -> NSView { Area() }
    func updateNSView(_ view: NSView, context: Context) {}
}

extension DemoWorkspace {
    /// Go to a place in the document, bringing it to the top of the Word view.
    func jump(toOffset offset: Int) {
        let location = min(max(0, offset), draft.utf16.count)
        selectionFromSlides = false
        selection = NSRange(location: location, length: 0)
        outlineJump = (location, (outlineJump?.count ?? 0) + 1)
    }
}

extension NSWindow {
    /// No grey title bar: the window's buttons sit in the field's top bar, which carries the title.
    func dressAsField() {
        styleMask.insert(.fullSizeContentView)
        appearance = NSAppearance(named: .aqua)
        titlebarAppearsTransparent = true
        titleVisibility = .hidden
        titlebarSeparatorStyle = .none
        backgroundColor = NSColor(srgbRed: 0.955, green: 0.953, blue: 0.94, alpha: 1)
    }
}
