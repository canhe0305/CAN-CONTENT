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

/// The edge between Word and Slides while it is dragged, moved as Blender moves an area's edge: each
/// part of the panes is drawn by a hosting view of its own (`SplitField`), and a step of the drag only
/// moves, scales and clips those parts' layers, already drawn, on the GPU. Only newly revealed strips of paper
/// need drawing during a drag. SplitField sets the actual frames on release.
@MainActor @Observable final class EdgeDrag {
    enum Part { case wordBar, wordBody, strip, slidesBar, slidesBody }

    private(set) var active = false
    @ObservationIgnored weak var field: SplitField?

    func moved(_ dx: CGFloat, _ done: Bool, _ window: NSWindow?) {
        guard let field else { return }
        let share = field.share(movingBy: dx)
        if done { finish { field.commit(share) } }
        else { show(share, in: window) }
    }

    func show(_ share: Double, in window: NSWindow?) {
        guard let window, let field, field.window === window else { return }
        if !active { active = true }
        let c = field.columns(share)
        let edge = c.word, high = field.bounds.height
        let left = c.barX + c.inset, right = c.slides
        let palette = ThemeStore.shared.palette
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        field.outline.layer?.opacity = c.outline == 0 ? 0 : 1
        field.thumbs.layer?.opacity = c.inset == 0 ? 0 : 1
        if field.settling { field.settleNow() }
        for (part, view) in field.parts {
            // Where the part was when the drag began: what it shows was drawn there.
            let r = view.base ?? view.frame
            // In the part's own coordinates: where it may be seen, and how it is moved and scaled.
            let below = high - r.minY
            switch part {
            case .wordBar:
                view.present(k: 1, tx: c.outline - r.minX, visible: CGRect(x: c.outline - r.minX, y: -r.minY, width: edge, height: high),
                             ground: palette.planeNS.cgColor, groundHeight: r.height)
            case .wordBody:
                let k = field.paged && r.width > 0 ? PageScroll.fit(width: edge) / PageScroll.fit(width: r.width) : 1
                // Pages scale with the pane and stay in its middle; a continuous column keeps its size.
                let tx = c.outline - r.minX + (field.paged ? (edge - r.width * k) / 2 : 0)
                view.present(k: k, tx: tx, visible: CGRect(x: c.outline - r.minX, y: -r.minY, width: edge, height: high),
                             ground: palette.wordGroundNS.cgColor, groundHeight: below, still: true)
                // Smaller, the pane shows the pages below: drawn as they come into sight.
                if k < 1 && edge > 1 { view.paperBelow(min(below, r.height) / k - r.height) }
            case .strip:
                view.present(k: 1, tx: c.edge - r.minX, visible: nil, ground: nil, groundHeight: 0)
            case .slidesBar:
                view.present(k: 1, tx: c.barX - r.minX, visible: CGRect(x: c.barX - r.minX, y: -r.minY, width: right + c.inset, height: high),
                             ground: palette.planeNS.cgColor, groundHeight: r.height)
            case .slidesBody:
                // The slides scale with their width, and stay in the middle of the pane.
                let k = SlideList.fit(right) / SlideList.fit(r.width)
                let tx = left - r.minX + right / 2 - r.width / 2 * k
                view.present(k: k, tx: tx, visible: CGRect(x: left - r.minX, y: -r.minY, width: right, height: high),
                             ground: palette.slidesGroundNS.cgColor, groundHeight: below, still: true)
            }
        }
        CATransaction.commit()
    }

    /// The drag ended: `commit` sets the new widths, and the panes are laid out at them one part a
    /// frame (`SplitField.settle`), each shown as it was dragged until it is drawn, so no frame waits
    /// on all of them, and nothing is shown twice or blinks.
    func finish(_ commit: () -> Void = {}) {
        let was = active
        commit()
        guard was else { return }
        active = false
        field?.settle()
    }
}

private struct BelowFold: EnvironmentKey { static let defaultValue: CGFloat = 0 }

extension EnvironmentValues {
    /// The share of a part's height laid out below it, out of sight (`PaneView.fold`): a scroll
    /// view in it keeps its content and indicators above that.
    var belowFold: CGFloat {
        get { self[BelowFold.self] }
        set { self[BelowFold.self] = newValue }
    }
}

/// The view under a `SplitField`: its hosting view, and, while dragging, how its layers are shown.
final class PaneView: NSView {
    let host: NSHostingView<AnyView>
    private let mask = CALayer(), ground = CALayer()
    /// While a scaled part is dragged: a copy of its layers, sharing what they have drawn (`Still`).
    private var stage: CALayer?
    /// Shown moved or scaled now (a drag of the edge), and how far it is moved.
    private(set) var presenting = false
    private(set) var shift: CGFloat = 0
    /// The frame when the drag began, where what is shown was drawn; the part may be laid out
    /// elsewhere before it is put back (`SplitField.settle`), and is still shown as it was.
    private(set) var base: CGRect?
    private var shown: (k: CGFloat, tx: CGFloat, visible: CGRect?, ground: CGColor?, groundHeight: CGFloat, still: Bool)?
    /// Laid out below the part, out of sight, as a share of its height (`PaneView.fold`).
    var fold: CGFloat = 0 {
        didSet { if fold != oldValue { needsLayout = true } }
    }
    /// At rest, what is below the fold is hidden by this mask, not clipped: AppKit draws only what
    /// no view clips away.
    private let restMask = CALayer()
    private var seen: CGFloat { (bounds.height / (1 + fold)).rounded() }

    init(root: AnyView) {
        host = NSHostingView(rootView: root)
        super.init(frame: .zero)
        wantsLayer = true
        clipsToBounds = false
        host.sizingOptions = []
        addSubview(host)
        mask.backgroundColor = NSColor.black.cgColor
        restMask.backgroundColor = NSColor.black.cgColor
    }

    required init?(coder: NSCoder) { fatalError() }
    override var isFlipped: Bool { true }

    override func setFrameSize(_ size: NSSize) {
        super.setFrameSize(size)
        if host.frame != bounds { host.frame = bounds }
        reshow()
    }

    override func setFrameOrigin(_ origin: NSPoint) {
        super.setFrameOrigin(origin)
        reshow()
    }

    /// Laid out anew while still shown as dragged: shown where it was.
    private func reshow() {
        guard presenting, let s = shown else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        present(k: s.k, tx: s.tx, visible: s.visible, ground: s.ground, groundHeight: s.groundHeight, still: s.still)
        CATransaction.commit()
    }

    override func layout() {
        super.layout()
        if host.frame != bounds { host.frame = bounds }
        guard let layer, !presenting else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        restMask.frame = CGRect(x: -4000, y: 0, width: bounds.width + 8000, height: seen)
        layer.mask = fold > 0 ? restMask : nil
        CATransaction.commit()
    }

    // AppKit skips drawing hidden views. Keep the live content ready to reveal.
    var covered = false {
        didSet {
            guard covered != oldValue else { return }
            if !presenting { layer?.opacity = covered ? 0 : 1 }
            setAccessibilityHidden(covered)
        }
    }

    /// Below the fold is out of sight, and takes no clicks.
    override func hitTest(_ point: NSPoint) -> NSView? {
        guard !covered else { return nil }
        let p = convert(point, from: superview)
        return fold > 0 && p.y > seen ? nil : super.hitTest(point)
    }

    /// Moves and scales what is drawn: a point x, y of the part is shown at tx + k·x, k·y. Only
    /// `visible` is seen (in the part's coordinates; nil: all of it), over `ground` down to
    /// `groundHeight` where the part does not reach. AppKit draws its views again whenever their
    /// scale changes, so a part that is scaled (`still`) is shown as a copy of its layers, which
    /// share what was drawn and are never drawn again; one that is only moved is moved as it is.
    func present(k: CGFloat, tx given: CGFloat, visible seen: CGRect?, ground colour: CGColor?, groundHeight: CGFloat, still: Bool = false) {
        guard let layer else { return }
        if base == nil { base = frame }
        shown = (k, given, seen, colour, groundHeight, still)
        // Given as at the drag's start (`base`); the part may have been laid out elsewhere since.
        let moved = frame.minX - (base?.minX ?? frame.minX)
        let tx = given - moved
        let visible = seen?.offsetBy(dx: -moved, dy: 0)
        presenting = true
        shift = given
        layer.opacity = 1
        var target = layer
        if still, let hostLayer = host.layer {
            if stage == nil {
                let stage = CALayer()
                stage.anchorPoint = .zero
                stage.frame = hostLayer.frame.union(layer.bounds)
                stage.addSublayer(Still.copy(hostLayer))
                layer.mask = nil
                layer.addSublayer(stage)
                hostLayer.opacity = 0
                self.stage = stage
            }
            target = stage ?? layer
        }
        var t = CATransform3DMakeTranslation(tx, 0, 0)
        t = CATransform3DScale(t, k, k, 1)
        target.sublayerTransform = t
        // The mask and the ground are drawn through the same transform: placed where they land.
        func back(_ r: CGRect) -> CGRect { CGRect(x: (r.minX - tx) / k, y: r.minY / k, width: r.width / k, height: r.height / k) }
        if let visible {
            mask.frame = back(visible)
            if target.mask !== mask { target.mask = mask }
        }
        if let colour, let visible {
            ground.backgroundColor = colour
            ground.frame = back(CGRect(x: visible.minX, y: 0, width: visible.width, height: groundHeight))
            if ground.superlayer !== target { target.insertSublayer(ground, at: 0) }
        }
    }

    /// The paper below what is in sight, in the part's points, drawn so far this drag.
    private var belowDrawn: CGFloat = 0
    /// The tallest strip drawn at once, in the part's points.
    static let paperStrip: CGFloat = 180
    /// What drawing a point of the paper's height cost lately, in milliseconds: a paper of long
    /// lines, many pictures or a small scale costs many times another, so each strip is as tall as
    /// `paperBudget` allows. Kept from one drag to the next.
    private static var costPerPoint = 0.05
    static let paperBudget = 2.5

    /// Draws Word's paper below what is in sight, down to `height` below the part, one strip per
    /// call: AppKit draws nothing past the window, so the pages a smaller pane shows are drawn here,
    /// a few milliseconds at a time, as they come into sight.
    func paperBelow(_ height: CGFloat) {
        guard let stage, belowDrawn < height,
              let scroll = Self.views(host).first(where: { $0 is PageScroll }) as? NSScrollView,
              let paper = scroll.documentView else { return }
        let seen = paper.convert(scroll.contentView.bounds, from: scroll.contentView)
        let k = max(0.01, scroll.magnification)
        // Each strip starts a little above where the last one ends: scaled, a picture's edge blends
        // with what is beyond it, and the overlap keeps the seam out of sight.
        let top = seen.maxY + (belowDrawn - 3) / k
        let strip = min(Self.paperStrip, max(12, CGFloat(Self.paperBudget / max(0.0005, Self.costPerPoint))))
        let tall = min(strip / k, paper.bounds.maxY - top)
        guard tall >= 1 else { belowDrawn = .infinity; return }
        // On whole pixels, so the strips meet without a seam.
        let rect = paper.backingAlignedRect(NSRect(x: seen.minX, y: top, width: seen.width, height: tall), options: .alignAllEdgesOutward)
        guard let rep = paper.bitmapImageRepForCachingDisplay(in: rect) else { return }
        let started = CACurrentMediaTime()
        paper.cacheDisplay(in: rect, to: rep)
        let cost = (CACurrentMediaTime() - started) * 1000 / max(1, Double(rect.height * k))
        // A dearer strip is believed at once; a cheaper one a little at a time.
        Self.costPerPoint = cost > Self.costPerPoint ? cost : Self.costPerPoint * 0.7 + cost * 0.3
        let piece = Still()
        piece.contents = rep.cgImage
        piece.contentsGravity = .resize
        piece.frame = convert(rect, from: paper)
        stage.addSublayer(piece)
        belowDrawn = (rect.maxY - seen.maxY) * k
    }

    private static func views(_ v: NSView) -> [NSView] { [v] + v.subviews.flatMap(views) }

    /// Back as laid out.
    func rest() {
        guard let layer else { return }
        presenting = false
        base = nil
        shown = nil
        layer.opacity = covered ? 0 : 1
        shift = 0
        layer.sublayerTransform = CATransform3DIdentity
        layer.mask = fold > 0 ? restMask : nil
        ground.removeFromSuperlayer()
        belowDrawn = 0
        if let stage {
            stage.removeFromSuperlayer()
            self.stage = nil
            host.layer?.opacity = 1
        }
    }
}

/// A layer copied from one already drawn: the same pictures (shared, not drawn again), colours,
/// corners, borders, clips and places, and copies of its sublayers. It is never drawn itself.
final class Still: CALayer {
    override func display() {}
    override func draw(in ctx: CGContext) {}
    override func setNeedsDisplay() {}
    override func setNeedsDisplay(_ r: CGRect) {}

    static func copy(_ l: CALayer) -> CALayer {
        let c: CALayer
        if let shape = l as? CAShapeLayer {
            let s = CAShapeLayer()
            s.path = shape.path; s.fillColor = shape.fillColor; s.fillRule = shape.fillRule
            s.strokeColor = shape.strokeColor; s.lineWidth = shape.lineWidth; s.lineCap = shape.lineCap
            s.lineJoin = shape.lineJoin; s.lineDashPattern = shape.lineDashPattern; s.lineDashPhase = shape.lineDashPhase
            s.strokeStart = shape.strokeStart; s.strokeEnd = shape.strokeEnd; s.miterLimit = shape.miterLimit
            c = s
        } else if let gradient = l as? CAGradientLayer {
            let g = CAGradientLayer()
            g.colors = gradient.colors; g.locations = gradient.locations; g.type = gradient.type
            g.startPoint = gradient.startPoint; g.endPoint = gradient.endPoint
            c = g
        } else {
            c = Still()
        }
        c.anchorPoint = l.anchorPoint
        c.bounds = l.bounds
        c.position = l.position
        c.zPosition = l.zPosition
        c.transform = l.transform
        c.sublayerTransform = l.sublayerTransform
        c.isGeometryFlipped = l.isGeometryFlipped
        c.contents = l.contents
        c.contentsRect = l.contentsRect
        c.contentsCenter = l.contentsCenter
        c.contentsGravity = l.contentsGravity
        c.contentsScale = l.contentsScale
        c.contentsFormat = l.contentsFormat
        c.minificationFilter = l.minificationFilter
        c.magnificationFilter = l.magnificationFilter
        c.backgroundColor = l.backgroundColor
        c.cornerRadius = l.cornerRadius
        c.cornerCurve = l.cornerCurve
        c.maskedCorners = l.maskedCorners
        // What a scroll view has drawn past its edge (ready for scrolling) is shown too: below a
        // part made smaller is what comes next in it.
        c.masksToBounds = l.masksToBounds && !(l.delegate is NSClipView)
        c.borderWidth = l.borderWidth
        c.borderColor = l.borderColor
        c.opacity = l.opacity
        c.isHidden = l.isHidden
        c.compositingFilter = l.compositingFilter
        c.filters = l.filters
        c.backgroundFilters = l.backgroundFilters
        if l.shadowOpacity > 0 {
            c.shadowOpacity = l.shadowOpacity; c.shadowColor = l.shadowColor; c.shadowOffset = l.shadowOffset
            c.shadowRadius = l.shadowRadius; c.shadowPath = l.shadowPath
        }
        if let m = l.mask { c.mask = copy(m) }
        if let subs = l.sublayers, !subs.isEmpty { c.sublayers = subs.map(copy) }
        return c
    }
}

/// W────S: one slider for which form is shown and how the width is shared. At the W end only Word,
/// at the S end only Slides, anywhere between both, Word taking more the nearer the knob is to W.
/// It stops at the ends, 30, 50 and 70, unless 滑桿吸附 is off; ⌘1–3 still jump to Word, 兩者 and Slides.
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
    /// Without snapping (`PaneChoice.snap` off): only the very end, and nothing pulled.
    static func settle(_ share: Double) -> Double {
        let snap = PaneChoice.shared.snap
        let end = snap ? Self.end : 0.005
        if share > 1 - end { return 1 }
        if share < end { return 0 }
        // Without snapping, anywhere from one end to the other.
        guard snap else { return min(1, max(0, share)) }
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
                                    if done {
                                        drag.finish {
                                            var next = layout, fraction = split
                                            Self.commit(share, layout: &next, split: &fraction)
                                            if fraction != split { split = fraction }
                                            if next != layout { layout = next }
                                        }
                                    } else { drag.show(share, in: window) }
                                },
                                twice: { drag.finish { layout = .both; split = 0.5 } })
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
        private enum Drag { case idle, undecided, jumping, moving }
        private var drag = Drag.idle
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
            case .idle, .undecided: break
            }
        }
        override func mouseUp(with event: NSEvent) {
            let completed = drag
            drag = .idle
            switch completed {
            case .moving: moved?(event.locationInWindow.x - fromX, true, window); NSCursor.pop()
            case .undecided: pressed?(from.y, bounds.height)
            case .idle, .jumping: break
            }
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
        // A late mouseUp can still be routed here after the drag has committed.
        // Consume each press once, before invoking any callback that might reenter AppKit.
        private var tracking = false
        override func mouseDown(with event: NSEvent) {
            tracking = event.clickCount != 2
            if tracking { report(event, done: false) } else { twice?() }
        }
        override func mouseDragged(with event: NSEvent) {
            if tracking { report(event, done: false) }
        }
        override func mouseUp(with event: NSEvent) {
            guard tracking else { return }
            tracking = false
            report(event, done: true)
        }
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
            // Snapping, the knob shows where the edge will go; without, it follows the mouse all the
            // way, past where a pane is at its narrowest, and goes back there when let go.
            let at = PaneChoice.shared.snap ? 1 - share : min(1, max(0, place))
            knob.position = CGPoint(x: CGFloat(at) * bounds.width, y: bounds.midY)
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
