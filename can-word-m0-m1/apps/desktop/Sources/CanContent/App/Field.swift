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
var void: Color { now.ground }
var shell: Color { now.ground }
/// Bars and panels: lighter planes laid on the field.
var paper: Color { now.plane }
/// The second plane: the format bar and the status bar, a step towards the field.
var paper2: Color { now.plane2 }
var rule: Color { Color.black.opacity(0.13) }
var muted: Color { now.muted }
var ink: Color { now.ink }
// Print colours, at full strength.
var pink: Color { now.slides }
var blue: Color { now.word }
var sky: Color { now.cool }
var yellow: Color { now.mark }
var lime: Color { now.bright }
var leaf: Color { now.both }
var orange: Color { now.warm }
/// What is happening now: the caret, the current slide, a version being written.
var signal: Color { now.accent }
var signalNS: NSColor { now.accentNS }
/// The accent everywhere the earlier palette said green.
var green: Color { now.accent }
var selected: Color { now.mark.opacity(0.55) }
/// Each form of the material keeps its colour: Word blue, both green, Slides pink.
func formColour(_ layout: PaneLayout) -> Color {
    switch layout { case .word: blue; case .both: leaf; case .slides: pink }
}
var heat: LinearGradient { LinearGradient(colors: [now.accent, now.warm, now.mark], startPoint: .leading, endPoint: .trailing) }
/// Corner radius of the chrome, from the theme.
var corner: CGFloat { CGFloat(now.theme.radius) }

func mono(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
    .system(size: size, weight: weight, design: now.theme.mono ? .monospaced : .default)
}

/// A command in the chrome: words, not pictures of office supplies.
struct ChromeButton: ButtonStyle {
    var primary = false
    /// A panel this command shows is open.
    var on = false
    @Environment(\.isEnabled) private var enabled
    @State private var hovering = false

    func makeBody(configuration: Configuration) -> some View {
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

/// The edge between Word and Slides while it is dragged. Nothing in SwiftUI follows the mouse: a
/// layer drawn over the panes (`EdgeGhost`) shows where the edge will be and what each side gets,
/// and the panes are laid out once, when the mouse is let go. A step of a drag moves a few layers.
@MainActor @Observable final class EdgeDrag {
    /// A drag is under way: the slider's own knob and reading step aside for the layers'.
    var active = false
    /// What the document strip does when it is dragged sideways (how far; let go?; its window).
    @ObservationIgnored var moved: (CGFloat, Bool, NSWindow?) -> Void = { _, _, _ in }
    /// The panes' area in the window, in SwiftUI's window coordinates (origin at the top left).
    @ObservationIgnored var area: CGRect = .zero
    @ObservationIgnored var strip: CGFloat = 34
    @ObservationIgnored private var ghost: EdgeGhost?

    /// Show Word's share (0 Slides alone, 1 Word alone) over the panes.
    func show(_ share: Double, in window: NSWindow?) {
        // Over everything in the window: in the window's frame view, not among SwiftUI's own views.
        if ghost == nil, let host = window?.contentView, let frame = host.superview {
            let ghost = EdgeGhost(frame: host.convert(Self.frame(area, in: host), to: frame))
            frame.addSubview(ghost, positioned: .above, relativeTo: nil)
            self.ghost = ghost
            active = true
        }
        ghost?.place(share: share, strip: strip)
    }

    /// The drag is over: the panes take their new widths, then the layers go.
    func finish() {
        active = false
        guard let ghost else { return }
        self.ghost = nil
        // After the panes are laid out and drawn at their new widths, so nothing blinks.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.06) { ghost.removeFromSuperview() }
    }

    private static func frame(_ area: CGRect, in host: NSView) -> NSRect {
        host.isFlipped ? area : NSRect(x: area.minX, y: host.bounds.height - area.maxY, width: area.width, height: area.height)
    }
}

/// Word's plane, the edge, Slides' plane, each saying what it will be. Layers only, never redrawn
/// by SwiftUI; it lets the mouse through.
final class EdgeGhost: NSView {
    private let word = CALayer(), slides = CALayer(), edge = CALayer()
    private let wordLabel = CATextLayer(), slidesLabel = CATextLayer()

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        let palette = ThemeStore.shared.palette
        word.backgroundColor = palette.wordGroundNS.cgColor
        slides.backgroundColor = palette.slidesGroundNS.cgColor
        edge.backgroundColor = palette.inkNS.cgColor
        for (label, colour) in [(wordLabel, palette.wordNS), (slidesLabel, NSColor(hex: palette.theme.slides))] {
            label.font = NSFont.monospacedSystemFont(ofSize: 24, weight: .bold)
            label.fontSize = 24
            label.foregroundColor = colour.cgColor
            label.alignmentMode = .center
            label.contentsScale = NSScreen.main?.backingScaleFactor ?? 2
        }
        for sub in [word, slides, edge, wordLabel, slidesLabel] { layer?.addSublayer(sub) }
    }

    required init?(coder: NSCoder) { fatalError() }
    override var isFlipped: Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func place(share: Double, strip: CGFloat) {
        let w = bounds.width, h = bounds.height
        // On whole points, so no hairline of the panes shows between the planes.
        let x = (CGFloat(share) * max(0, w - strip)).rounded()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        word.frame = CGRect(x: 0, y: 0, width: x, height: h)
        edge.frame = CGRect(x: x, y: 0, width: strip, height: h)
        slides.frame = CGRect(x: x + strip, y: 0, width: max(0, w - x - strip), height: h)
        let percent = Int((share * 100).rounded())
        wordLabel.string = share >= 1 ? "只看 WORD" : "WORD \(percent)%"
        slidesLabel.string = share <= 0 ? "只看 SLIDES" : "SLIDES \(100 - percent)%"
        wordLabel.isHidden = share <= 0
        slidesLabel.isHidden = share >= 1
        wordLabel.frame = CGRect(x: 0, y: h / 2 - 16, width: x, height: 34)
        slidesLabel.frame = CGRect(x: x + strip, y: h / 2 - 16, width: max(0, w - x - strip), height: 34)
        CATransaction.commit()
    }
}

/// W────S: one slider for which form is shown and how the width is shared. At the W end only Word,
/// at the S end only Slides, anywhere between both, Word taking more the nearer the knob is to W.
/// It stops at the ends, 30, 50 and 70; ⌘1–3 still jump to Word, 兩者 and Slides.
struct FormSlider: View {
    @Binding var layout: PaneLayout
    /// Word's share of the width in 兩者.
    @Binding var split: Double
    /// The drag under way, if any: shown over the panes, taken on release.
    let drag: EdgeDrag

    static let track: CGFloat = 96
    /// Within this of an end, the slider shows only that form.
    static let end = 0.08

    /// Where the knob is, 0 (Word) to 1 (Slides).
    private var place: Double {
        switch layout { case .word: return 0; case .slides: return 1; case .both: return 1 - split }
    }

    /// Word's share, as the panes will take it: 1 or 0 near the ends, else 20–80%, pulled to 30, 50, 70.
    static func settle(_ share: Double) -> Double {
        if share > 1 - end { return 1 }
        if share < end { return 0 }
        var s = min(0.8, max(0.2, share))
        // On a short track the stops pull from a little further.
        for stop in [0.3, 0.5, 0.7] where abs(s - stop) < 0.04 { s = stop }
        return s
    }

    /// Take a share: Word or Slides alone at the ends, 兩者 between.
    static func commit(_ share: Double, layout: inout PaneLayout, split: inout Double) {
        if share >= 1 { if layout != .word { layout = .word }; return }
        if share <= 0 { if layout != .slides { layout = .slides }; return }
        if abs(share - split) > 0.001 { split = share }
        if layout != .both { layout = .both }
    }

    var body: some View {
        HStack(spacing: 8) {
            Text("W").font(mono(12, .heavy)).foregroundStyle(blue).fixedSize()
                .onTapGesture { layout = .word }.help("只看 Word（⌘1）")
            GeometryReader { proxy in
                let width = proxy.size.width
                ZStack(alignment: .leading) {
                    Capsule().fill(LinearGradient(colors: [blue, leaf, pink], startPoint: .leading, endPoint: .trailing))
                        .frame(height: 6)
                    // While dragging, the mouse's own layer draws the knob (SliderMouse).
                    RoundedRectangle(cornerRadius: min(corner, 8), style: .continuous)
                        .fill(formColour(layout))
                        .overlay(RoundedRectangle(cornerRadius: min(corner, 8), style: .continuous).inset(by: 3).fill(Color.white))
                        .frame(width: 16, height: 16)
                        .offset(x: width * place - 8)
                        .opacity(drag.active ? 0 : 1)
                }
                .frame(width: width, height: proxy.size.height)
                .overlay {
                    SliderMouse(moved: { place, done, window in
                                    let share = Self.settle(1 - min(1, max(0, place)))
                                    if done { Self.commit(share, layout: &layout, split: &split); drag.finish() }
                                    else { drag.show(share, in: window) }
                                },
                                twice: { drag.finish(); layout = .both; split = 0.5 })
                }
            }
            .frame(width: Self.track, height: 22)
            Text("S").font(mono(12, .heavy)).foregroundStyle(pink).fixedSize()
                .onTapGesture { layout = .slides }.help("只看 Slides（⌘3）")
            Text(reading).font(mono(10.5, .semibold)).foregroundStyle(muted)
                .frame(width: 84, alignment: .leading)
                .opacity(drag.active ? 0 : 1)
        }
        .fixedSize()
        .help("拖動：往 W 是 Word，往 S 是 Slides，中間兩者並排；雙擊回到一半一半")
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("視圖")
        .accessibilityValue(reading)
        .accessibilityAdjustableAction { direction in
            move(to: place + (direction == .increment ? 0.1 : -0.1))
        }
    }

    private var reading: String {
        return switch layout {
        case .word: "只看 WORD"
        case .slides: "只看 SLIDES"
        case .both: "W \(Int((split * 100).rounded())) · S \(100 - Int((split * 100).rounded()))"
        }
    }

    private func move(to raw: Double) {
        Self.commit(Self.settle(1 - min(1, max(0, raw))), layout: &layout, split: &split)
    }
}

/// A pane's name as a printed tag in its colour.
struct FormTag: View {
    let title: String
    let colour: Color
    var text: Color = .white
    init(_ title: String, _ colour: Color, text: Color = .white) { (self.title, self.colour, self.text) = (title, colour, text) }

    var body: some View {
        Text(title).font(mono(10.5, .bold)).tracking(1).foregroundStyle(text).fixedSize()
            .padding(.horizontal, 8).frame(height: 18)
            .background(RoundedRectangle(cornerRadius: min(corner, 9), style: .continuous).fill(colour))
    }
}


/// Each form's ground: Word on pale blue, Slides on pale pink. Flat colour and a faint dot grid,
/// so the page and the slides carry the detail and the ground only says which form this is.
var wordGround: Color { now.wordGround }
var slidesGround: Color { now.slidesGround }

/// The field itself: a ground colour with a faint dot grid, not a desk.
struct FieldGrid: View {
    var ground: Color = void
    var body: some View {
        ZStack {
            ground
            if ThemeStore.shared.theme.dots {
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
        }
        .allowsHitTesting(false)
    }
}

/// The document as one strip, top to bottom: every heading, every paragraph and how it reached the
/// slides (whole, as one sentence, or kept in Word), pictures, slide breaks and the caret. Click or
/// drag to go there.
struct Spectrum: View, Equatable {
    @Bindable var model: DemoWorkspace
    /// Dragged sideways, the strip moves the edge between Word and Slides: `drag.moved` says how.
    let drag: EdgeDrag
    private let identity: [ObjectIdentifier]

    init(model: DemoWorkspace, drag: EdgeDrag) {
        self.model = model
        self.drag = drag
        identity = [ObjectIdentifier(model), ObjectIdentifier(drag)]
    }

    /// The same paper and the same edge: nothing to draw again when the panes around it move.
    nonisolated static func == (a: Spectrum, b: Spectrum) -> Bool { a.identity == b.identity }

    var body: some View {
        let plan = model.slides
        let blocks = plan.pages.enumerated().flatMap { page, blocks in blocks.map { (page, $0) } }
        let total = max(1, blocks.map { $0.1.end }.max() ?? 1)
        // The blocks are drawn again only when the slides change; the caret, on its own, as it moves.
        StripArt(blocks: blocks, total: total)
            .equatable()
            .overlay { StripCaret(model: model, total: total) }
            .background(ink)
            // AppKit takes the clicks, so the first one counts even when the window is in the background.
            .overlay { StripClicks(pressed: { y, height in jump(y, height: height, total: total, blocks: blocks.map(\.1)) }, moved: { [drag] dx, done, window in drag.moved(dx, done, window) }) }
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

/// Every block of the document on the strip.
private struct StripArt: View, Equatable {
    let blocks: [(Int, SlideBlock)]
    let total: Int

    nonisolated static func == (a: StripArt, b: StripArt) -> Bool {
        a.total == b.total && a.blocks.count == b.blocks.count && zip(a.blocks, b.blocks).allSatisfy { x, y in
            x.0 == y.0 && x.1.start == y.1.start && x.1.end == y.1.end && x.1.role == y.1.role
                && x.1.only == y.1.only && x.1.notes == y.1.notes && x.1.condensed == y.1.condensed
        }
    }

    var body: some View {
        Canvas { g, size in
            let pad: CGFloat = 14
            let height = size.height - pad * 2
            func y(_ offset: Int) -> CGFloat { pad + CGFloat(offset) / CGFloat(total) * height }
            // Slide breaks: where a new form begins.
            var lastPage = -1
            for (page, b) in blocks where page != lastPage && !b.only {
                lastPage = page
                g.fill(Path(CGRect(x: 0, y: y(b.start), width: size.width, height: 0.6)), with: .color(.white.opacity(0.22)))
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
        }
    }
}

/// Where the caret is on the strip.
private struct StripCaret: View {
    @Bindable var model: DemoWorkspace
    let total: Int

    var body: some View {
        let caret = min(model.selection.location, total)
        Canvas { g, size in
            let pad: CGFloat = 14
            let at = pad + CGFloat(caret) / CGFloat(total) * (size.height - pad * 2)
            g.fill(Path(CGRect(x: 0, y: at - 1, width: size.width, height: 2)), with: .color(lime))
            var mark = Path()
            mark.move(to: CGPoint(x: 0, y: at - 4)); mark.addLine(to: CGPoint(x: 5, y: at)); mark.addLine(to: CGPoint(x: 0, y: at + 4))
            g.fill(mark, with: .color(lime))
            let percent = Text("\(Int((Double(caret) / Double(total) * 100).rounded()))").font(mono(8.5, .bold)).foregroundColor(lime)
            g.draw(percent, at: CGPoint(x: size.width / 2, y: size.height - 6))
        }
        .allowsHitTesting(false)
    }
}

/// Clicks and drags on the strip, as a height from its top.
private struct StripClicks: NSViewRepresentable {
    let pressed: (CGFloat, CGFloat) -> Void
    let moved: (CGFloat, Bool, NSWindow?) -> Void

    /// A click, or a drag up and down, goes to that place; a drag sideways moves the strip.
    final class Area: NSView {
        var pressed: ((CGFloat, CGFloat) -> Void)?
        var moved: ((CGFloat, Bool, NSWindow?) -> Void)?
        private enum Drag { case undecided, jumping, moving }
        private var drag = Drag.undecided
        private var from = NSPoint.zero
        /// Sideways in the window: the strip itself moves while it is dragged.
        private var fromX: CGFloat = 0
        override var isFlipped: Bool { true }
        override var mouseDownCanMoveWindow: Bool { false }
        override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
        override func mouseDown(with event: NSEvent) { from = point(event); fromX = event.locationInWindow.x; drag = .undecided }
        override func mouseDragged(with event: NSEvent) {
            let p = point(event), dx = event.locationInWindow.x - fromX, dy = p.y - from.y
            if drag == .undecided {
                if abs(dx) > 4 && abs(dx) > abs(dy) { drag = .moving; NSCursor.resizeLeftRight.push() }
                else if abs(dy) > 3 { drag = .jumping }
            }
            switch drag {
            case .moving: moved?(dx, false, window)
            case .jumping: pressed?(p.y, bounds.height)
            case .undecided: break
            }
        }
        override func mouseUp(with event: NSEvent) {
            switch drag {
            case .moving: moved?(event.locationInWindow.x - fromX, true, window); NSCursor.pop()
            case .undecided: pressed?(from.y, bounds.height)
            case .jumping: break
            }
            drag = .undecided
        }
        override func resetCursorRects() {
            // The edges say the strip can be moved; the middle, that it can be clicked.
            addCursorRect(bounds, cursor: .pointingHand)
            addCursorRect(NSRect(x: 0, y: 0, width: 7, height: bounds.height), cursor: .resizeLeftRight)
            addCursorRect(NSRect(x: bounds.width - 7, y: 0, width: 7, height: bounds.height), cursor: .resizeLeftRight)
        }
        private func point(_ event: NSEvent) -> NSPoint { convert(event.locationInWindow, from: nil) }
    }

    func makeNSView(context: Context) -> Area {
        let area = Area()
        area.toolTip = "整份文件從上到下：黃線是標題，粉紅條紋是整段上了投影片，淺藍是濃縮成一句，藍色只留在 Word，綠圓是圖片，綠點只在投影片。點一下或上下拖動跳過去；左右拖動調整 Word 與 Slides 的寬度"
        return area
    }
    func updateNSView(_ view: Area, context: Context) { view.pressed = pressed; view.moved = moved }
}

/// The mouse on the view slider, taken here so a drag moves the knob and not the window (the slider
/// sits in the title bar, where a drag would otherwise move the window).
private struct SliderMouse: NSViewRepresentable {
    /// Where the mouse is, 0 to 1 along the track; whether it was let go; the window.
    let moved: (Double, Bool, NSWindow?) -> Void
    let twice: () -> Void

    final class Area: NSView {
        var moved: ((Double, Bool, NSWindow?) -> Void)?
        var twice: (() -> Void)?
        /// The knob while dragging: a layer, moved with the mouse, no SwiftUI in between.
        private var knob: CALayer?
        override var mouseDownCanMoveWindow: Bool { false }
        override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
        override func mouseDown(with event: NSEvent) { if event.clickCount == 2 { twice?() } else { report(event, done: false) } }
        override func mouseDragged(with event: NSEvent) { report(event, done: false) }
        override func mouseUp(with event: NSEvent) { if event.clickCount < 2 { report(event, done: true) } }
        override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }
        private func report(_ event: NSEvent, done: Bool) {
            let place = Double(convert(event.locationInWindow, from: nil).x / max(1, bounds.width))
            if done { knob?.removeFromSuperlayer(); knob = nil } else { showKnob(at: place) }
            moved?(place, done, window)
        }
        private func showKnob(at place: Double) {
            wantsLayer = true
            layer?.masksToBounds = false
            let share = FormSlider.settle(1 - min(1, max(0, place)))
            let palette = ThemeStore.shared.palette
            let colour = share >= 1 ? palette.wordNS : share <= 0 ? NSColor(hex: palette.theme.slides) : NSColor(hex: palette.theme.both)
            let knob = self.knob ?? {
                let k = CALayer()
                k.bounds = CGRect(x: 0, y: 0, width: 18, height: 18)
                k.borderWidth = 3.5
                k.backgroundColor = NSColor.white.cgColor
                k.cornerRadius = min(CGFloat(palette.theme.radius), 9)
                layer?.addSublayer(k)
                self.knob = k
                return k
            }()
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            knob.borderColor = colour.cgColor
            knob.position = CGPoint(x: CGFloat(1 - share) * bounds.width, y: bounds.midY)
            CATransaction.commit()
        }
    }

    func makeNSView(context: Context) -> Area { Area() }
    func updateNSView(_ view: Area, context: Context) { view.moved = moved; view.twice = twice }
}

/// A form appearing: a tag says what it became.
struct FormFlash: View {
    let stamp: Date?
    let label: String

    /// A still tag in the corner that says what the view became, gone after a moment. Nothing moves:
    /// no frame is drawn again while it shows, so it never competes with typing or dragging.
    var body: some View {
        if stamp != nil {
            Text(label).font(mono(12, .bold)).foregroundStyle(ink)
                .padding(.horizontal, 14).frame(height: 24)
                .background(RoundedRectangle(cornerRadius: min(corner, 12), style: .continuous).fill(yellow))
                .fixedSize()
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                .padding(20)
                .allowsHitTesting(false)
        }
    }
}

/// The empty part of the top bar moves the window, as a title bar does.
struct DragArea: NSViewRepresentable {
    /// The window itself is not movable (see `dressAsField`): the system would otherwise take a drag
    /// anywhere in the title bar, the view slider's included. The bar's empty places move it here.
    final class Area: NSView {
        override var mouseDownCanMoveWindow: Bool { false }
        override func mouseDown(with event: NSEvent) {
            guard let window else { return }
            if event.clickCount == 2 { window.performZoom(nil); return }
            let start = NSEvent.mouseLocation, origin = window.frame.origin
            while let next = window.nextEvent(matching: [.leftMouseDragged, .leftMouseUp]), next.type == .leftMouseDragged {
                let now = NSEvent.mouseLocation
                window.setFrameOrigin(NSPoint(x: origin.x + now.x - start.x, y: origin.y + now.y - start.y))
            }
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
        // Moved only from the top bar's empty places (DragArea), never by a drag on its controls.
        isMovable = false
        backgroundColor = ThemeStore.shared.palette.planeNS
    }
}
