import AppKit
import SwiftUI

// The field: everything around the paper and the slides. Office software dresses the screen up as a
// desk: paper with shadows, folders, pens, highlighters, erasers. Here the surroundings show what the
// work actually is: one text, its structure, which of its parts became slides, and the versions it
// keeps. The page and the slide are forms that the material takes when asked; the field is the
// material.

let void = Color(red: 0.043, green: 0.043, blue: 0.047)
let shell = void
/// Panels raised a step from the field.
let paper = Color(red: 0.071, green: 0.071, blue: 0.078)
let rule = Color.white.opacity(0.09)
let muted = Color(red: 0.55, green: 0.545, blue: 0.525)
let ink = Color(red: 0.93, green: 0.92, blue: 0.89)
/// The one colour that speaks: the caret, the seam to the slides, what is happening now.
let signal = Color(red: 1.0, green: 0.31, blue: 0.12)
let signalNS = NSColor(srgbRed: 1.0, green: 0.31, blue: 0.12, alpha: 1)
/// The accent everywhere the earlier palette said green.
let green = signal
let selected = signal.opacity(0.16)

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
        configuration.label
            .font(mono(11.5, primary ? .semibold : .medium))
            .tracking(0.4)
            .foregroundStyle(primary ? (enabled ? Color.black : muted) : (hovering && enabled) || on ? signal : ink.opacity(0.86))
            .padding(.horizontal, primary ? 12 : 8)
            .frame(height: 24)
            // The primary command is lit only when there is something for it to do.
            .background(primary ? (enabled ? signal : .clear) : hovering && enabled ? Color.white.opacity(0.05) : .clear)
            .overlay { if primary && !enabled { Rectangle().strokeBorder(Color.white.opacity(0.14)) } }
            .contentShape(Rectangle())
            .opacity(enabled ? (configuration.isPressed ? 0.6 : 1) : primary ? 1 : 0.32)
            .onHover { hovering = $0 }
    }
}

/// Word, 兩者, Slides: three forms of the same material, numbered as ⌘1–3.
struct FormSwitch: View {
    @Binding var layout: PaneLayout

    var body: some View {
        HStack(spacing: 0) {
            ForEach(Array(PaneLayout.allCases.enumerated()), id: \.element) { index, form in
                let on = form == layout
                Button { layout = form } label: {
                    HStack(spacing: 5) {
                        Text("0\(index + 1)").foregroundStyle(on ? signal : muted.opacity(0.6))
                        Text(form.rawValue.uppercased()).foregroundStyle(on ? ink : muted)
                    }
                    .font(mono(11.5, on ? .semibold : .regular))
                    .padding(.horizontal, 10)
                    .frame(height: 32)
                    .overlay(alignment: .bottom) { (on ? signal : .clear).frame(height: 2) }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? [.isSelected] : [])
                if index < PaneLayout.allCases.count - 1 {
                    Text("/").font(mono(11)).foregroundStyle(muted.opacity(0.4))
                }
            }
        }
        .help("Word（⌘1）· 兩者（⌘2）· Slides（⌘3）")
    }
}

/// The field itself: a measuring grid, not a desk.
struct FieldGrid: View {
    var body: some View {
        Canvas { g, size in
            let step: CGFloat = 36, arm: CGFloat = 2.5
            var path = Path()
            var y = step / 2
            while y < size.height {
                var x = step / 2
                while x < size.width {
                    path.move(to: CGPoint(x: x - arm, y: y)); path.addLine(to: CGPoint(x: x + arm, y: y))
                    path.move(to: CGPoint(x: x, y: y - arm)); path.addLine(to: CGPoint(x: x, y: y + arm))
                    x += step
                }
                y += step
            }
            g.stroke(path, with: .color(.white.opacity(0.075)), lineWidth: 0.7)
        }
        .background(void)
        .allowsHitTesting(false)
    }
}

/// Under every form, the material: the draft's own source, line by line, with the marks the
/// views keep hidden (positions, slide words, themes). The page and the slides lie on top of it.
struct MaterialField: View {
    @Bindable var model: DemoWorkspace

    var body: some View {
        let plan = model.slides
        let page = min(model.activeSlide, max(0, plan.pages.count - 1))
        let blocks = plan.pages.indices.contains(page) ? plan.pages[page].filter { !$0.only } : []
        MaterialCanvas(source: model.slidesSource,
                       hot: NSRange(location: blocks.map(\.start).min() ?? 0,
                                    length: max(0, (blocks.map(\.end).max() ?? 0) - (blocks.map(\.start).min() ?? 0))))
            .equatable()
    }
}

private struct MaterialCanvas: View, Equatable {
    let source: String
    /// The current slide's part of the source, drawn brighter.
    let hot: NSRange

    var body: some View {
        Canvas { g, size in
            let text = source as NSString
            guard text.length > 0 else { return }
            let lineHeight: CGFloat = 13
            let rows = Int(size.height / lineHeight) + 1
            // Begin a few lines above the current slide.
            var location = text.lineRange(for: NSRange(location: min(hot.location, text.length), length: 0)).location
            var number = text.substring(to: location).reduce(0) { $1 == "\n" ? $0 + 1 : $0 }
            for _ in 0..<5 where location > 0 {
                location = text.lineRange(for: NSRange(location: location - 1, length: 0)).location
                number -= 1
            }
            var y: CGFloat = 10
            for _ in 0..<rows {
                guard location < text.length else { break }
                let range = text.lineRange(for: NSRange(location: location, length: 0))
                let line = text.substring(with: NSRange(location: range.location, length: min(range.length, 260)))
                    .trimmingCharacters(in: .newlines)
                let inside = NSLocationInRange(range.location, hot) || (hot.length == 0 && range.location == hot.location)
                let mark = line.contains("<!-- can:")
                let colour: Color = mark ? signal.opacity(inside ? 0.42 : 0.2) : Color.white.opacity(inside ? 0.17 : 0.07)
                g.draw(Text(String(format: "%04d", number + 1)).font(mono(8.5)).foregroundColor(.white.opacity(inside ? 0.22 : 0.08)),
                       at: CGPoint(x: 14, y: y), anchor: .topLeading)
                g.draw(Text(line.isEmpty ? "¶" : line).font(mono(9)).foregroundColor(colour),
                       at: CGPoint(x: 46, y: y), anchor: .topLeading)
                y += lineHeight
                number += 1
                location = NSMaxRange(range)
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
                    g.fill(Path(CGRect(x: 0, y: top, width: size.width, height: 0.5)), with: .color(.white.opacity(0.12)))
                }
                for (_, b) in blocks {
                    let top = y(b.start), extent = max(1, y(b.end) - top - 0.6)
                    if b.only {
                        // On the slides only: outside the paper, at the strip's edge.
                        g.fill(Path(ellipseIn: CGRect(x: size.width - 7, y: top - 2, width: 4, height: 4)), with: .color(signal))
                    } else if b.role == "image" {
                        g.stroke(Path(CGRect(x: 9, y: top, width: 12, height: max(6, extent))), with: .color(signal), lineWidth: 1)
                    } else if b.role.hasPrefix("h") {
                        g.fill(Path(CGRect(x: 4, y: top, width: size.width - 8, height: 1.6)), with: .color(ink))
                    } else if b.notes {
                        g.fill(Path(CGRect(x: 9, y: top, width: 18, height: extent)), with: .color(.white.opacity(0.16)))
                    } else if b.condensed {
                        g.fill(Path(CGRect(x: 9, y: top, width: 18, height: extent)), with: .color(.white.opacity(0.16)))
                        g.fill(Path(CGRect(x: 9, y: top, width: 18, height: min(extent, 2.2))), with: .color(signal))
                    } else {
                        g.fill(Path(CGRect(x: 9, y: top, width: 18, height: extent)), with: .color(signal.opacity(b.role == "table" ? 0.4 : 0.78)))
                    }
                }
                // The caret, and the signal it sends when it moves.
                let at = y(min(caret, total))
                if age < 0.9 {
                    let k = age / 0.9
                    let spread = CGFloat(4 + 26 * k)
                    g.fill(Path(CGRect(x: 0, y: at - spread, width: size.width, height: spread * 2)),
                           with: .color(signal.opacity(0.22 * (1 - k))))
                }
                g.fill(Path(CGRect(x: 0, y: at - 0.75, width: size.width, height: 1.5)), with: .color(signal))
                var mark = Path()
                mark.move(to: CGPoint(x: 0, y: at - 4)); mark.addLine(to: CGPoint(x: 5, y: at)); mark.addLine(to: CGPoint(x: 0, y: at + 4))
                g.fill(mark, with: .color(signal))
                let percent = Text("\(Int((Double(min(caret, total)) / Double(total) * 100).rounded()))").font(mono(8.5)).foregroundColor(muted)
                g.draw(percent, at: CGPoint(x: size.width / 2, y: size.height - 6))
            }
        }
        .background(void)
        .overlay(alignment: .trailing) { rule.frame(width: 1) }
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
        area.toolTip = "整份文件從上到下：白線是標題，紅色是上了投影片的段落，灰色只留在 Word，紅點只在投影片。點一下或拖動跳過去"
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
                    let band = CGRect(x: 0, y: max(0, y - 90), width: size.width, height: min(90, y))
                    g.fill(Path(band), with: .linearGradient(Gradient(colors: [signal.opacity(0), signal.opacity(0.10 * fade)]),
                                                            startPoint: CGPoint(x: 0, y: band.minY), endPoint: CGPoint(x: 0, y: band.maxY)))
                    g.fill(Path(CGRect(x: 0, y: y - 0.5, width: size.width, height: 1)), with: .color(signal.opacity(fade)))
                    let text = Text(label).font(mono(11, .semibold)).foregroundColor(signal.opacity(fade))
                    g.draw(text, at: CGPoint(x: size.width - 40, y: min(size.height - 14, max(14, y - 12))), anchor: .trailing)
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
        appearance = NSAppearance(named: .darkAqua)
        titlebarAppearsTransparent = true
        titleVisibility = .hidden
        titlebarSeparatorStyle = .none
        backgroundColor = NSColor(srgbRed: 0.043, green: 0.043, blue: 0.047, alpha: 1)
    }
}
