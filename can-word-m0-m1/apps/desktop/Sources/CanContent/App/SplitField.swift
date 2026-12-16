import SwiftUI
import AppKit
import CanContentKit
import CanContentCore
import CanContentWord
import CanContentSlides

/// SwiftUI supplies content. The ratio never participates in measuring the window.
struct PaneField<Bar: View, Body: View>: NSViewRepresentable {
    let model: DemoWorkspace
    let drag: EdgeDrag
    let outline: Bool
    let paged: Bool
    let wordBar: Bar
    let wordBody: Body

    func makeNSView(context: Context) -> SplitField { SplitField(drag: drag) }

    func updateNSView(_ field: SplitField, context: Context) {
        func root<V: View>(_ v: V, fold: CGFloat = 0) -> AnyView {
            AnyView(v.foregroundStyle(ink).tint(signal).environment(\.belowFold, fold))
        }
        // The Word parts come from the view around them and are given each time. The others read the
        // model themselves: given again only when what they are made from changes, since a new root
        // view makes SwiftUI go through the whole of it, and a change of the view (Word, both,
        // Slides) would otherwise do that for every part in one frame.
        let theme = ThemeStore.shared.theme.id
        field.give(.wordBar, root(wordBar))
        field.give(.wordBody, root(wordBody))
        field.giveOnce(.slidesBar, key: theme) { root(SlidesPane(model: model, part: .bar)) }
        field.giveOnce(.slidesBody, key: "\(theme) \(field.slides.fold)") { root(SlidesPane(model: model, part: .body), fold: field.slides.fold) }
        field.giveOnce(.strip, key: theme) { root(Spectrum(model: model, drag: drag).equatable()) }
        if field.sideKeys.outline != theme { field.sideKeys.outline = theme; field.outline.rootView = root(OutlinePane(model: model)) }
        let thumbs = "\(theme) \(model.currentSlide)"
        if field.sideKeys.thumbs != thumbs { field.sideKeys.thumbs = thumbs; field.thumbs.rootView = root(SlideStrip(model: model, active: model.currentSlide)) }
        field.showOutline = outline
        field.hasPages = !model.slides.pages.isEmpty
        field.paged = paged
        field.applyPreferences()
    }
}

/// The five drag surfaces and both fixed-width navigation columns stay attached.
/// A covered editor keeps its last useful width. Closing a column therefore never
/// expands its list under the other one.
final class SplitField: NSView {
    final class SideHost: NSHostingView<AnyView> {
        var covered = false {
            didSet {
                guard oldValue != covered else { return }
                layer?.opacity = covered ? 0 : 1
                setAccessibilityHidden(covered)
            }
        }

        override func hitTest(_ point: NSPoint) -> NSView? {
            covered ? nil : super.hitTest(point)
        }
    }

    let wordBar = PaneView(root: AnyView(EmptyView()))
    let word = PaneView(root: AnyView(EmptyView()))
    let slidesBar = PaneView(root: AnyView(EmptyView()))
    let slides = PaneView(root: AnyView(EmptyView()))
    let strip = PaneView(root: AnyView(EmptyView()))
    let outline = SideHost(rootView: AnyView(EmptyView()))
    let thumbs = SideHost(rootView: AnyView(EmptyView()))
    var showOutline = true, paged = true, hasPages = false
    var sideKeys: (outline: String?, thumbs: String?) = (nil, nil)
    private var keys: [EdgeDrag.Part: String] = [:]
    /// Roots for parts still shown as dragged: given when the part's turn comes (`step`).
    private var pending: [EdgeDrag.Part: AnyView] = [:]

    /// A part's root view; for a part still shown as dragged, when its turn comes.
    func give(_ part: EdgeDrag.Part, _ root: AnyView) {
        if holding.contains(part) { pending[part] = root } else { view(part).host.rootView = root }
    }

    /// A part's root view, made and given only when `key` changes.
    func giveOnce(_ part: EdgeDrag.Part, key: String, _ make: () -> AnyView) {
        guard keys[part] != key else { return }
        keys[part] = key
        give(part, make())
    }
    private var mode = PaneLayout.both
    private var split = 0.48

    var parts: [(EdgeDrag.Part, PaneView)] {
        [(.wordBar, wordBar), (.wordBody, word), (.slidesBar, slidesBar), (.slidesBody, slides), (.strip, strip)]
    }

    init(drag: EdgeDrag) {
        super.init(frame: .zero)
        wantsLayer = true
        clipsToBounds = false
        drag.field = self
        slides.fold = 0.8
        for side in [outline, thumbs] {
            side.sizingOptions = []
            side.wantsLayer = true
            addSubview(side)
        }
        for (_, view) in parts { addSubview(view) }
    }

    required init?(coder: NSCoder) { fatalError() }
    override var isFlipped: Bool { true }

    // SwiftUI asks the field how big it would like to be whenever anything in it is laid out
    // again; AppKit would answer through Auto Layout, walking every view of both panes. The field
    // takes the space it is given, so it answers at once.
    override var intrinsicContentSize: NSSize { NSSize(width: NSView.noIntrinsicMetric, height: NSView.noIntrinsicMetric) }
    override var fittingSize: NSSize { .zero }
    @objc(systemLayoutSizeFittingSize:withHorizontalFittingPriority:verticalFittingPriority:)
    func fitting(_ size: NSSize, horizontal: Float, vertical: Float) -> NSSize { .zero }

    func commit(_ share: CGFloat) {
        let choice = PaneChoice.shared
        var next = choice.layout, fraction = choice.split
        FormSlider.commit(share, layout: &next, split: &fraction)
        if fraction != choice.split { choice.split = fraction }
        if next != choice.layout { choice.layout = next }
    }

    func applyPreferences() {
        readPreferences()
        arrange()
    }

    /// The Word editor waited behind the Slides view: brought up to date in its turn.
    private var wordBehind = false

    private func readPreferences() {
        let choice = PaneChoice.shared
        let was = mode
        mode = choice.layoutNow
        if was == .slides, mode != .slides {
            if holding.contains(.wordBody) || parts.first(where: { $0.0 == .wordBody })?.1.presenting == true { wordBehind = true }
            else { catchUpWord() }
        }
        split = choice.split
    }

    // MARK: Letting go, one part a frame

    /// Parts still shown as dragged, kept at their frames until their turn (`settle`).
    private var holding: Set<EdgeDrag.Part> = []
    private var queue: [EdgeDrag.Part] = []
    /// A part laid out and drawn last frame, under what is shown of it: put back this frame.
    private var drawn: EdgeDrag.Part?
    /// A part laid out while hidden, to be shown (and drawn) next frame.
    private var unveil: EdgeDrag.Part?
    /// The cards are all laid out: the Slides body is drawn in the next frame.
    private var slidesLast = false
    private var settler: Timer?
    /// The slides, laid out a few cards a frame after their pane took its new width.
    private var cards: SlideColumn?
    var settling: Bool { settler != nil || drawn != nil || unveil != nil || slidesLast || !queue.isEmpty || cards != nil }

    /// After a drag: each part is laid out at its new width in a frame of its own, while it is still
    /// shown as it was dragged (`PaneView.present`); a scaled part is put back a frame later, once
    /// it is drawn under what is shown, so the switch costs nothing and shows nothing twice.
    func settle() {
        readPreferences()
        holding = Set(parts.filter { $0.1.presenting }.map(\.0))
        queue = Self.order.filter(holding.contains)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        arrange()
        outline.layer?.opacity = outline.covered ? 0 : 1
        thumbs.layer?.opacity = thumbs.covered ? 0 : 1
        CATransaction.commit()
        guard settler == nil, !queue.isEmpty else { return }
        Self.first(SlideColumn.self, in: slides)?.holding = true
        let timer = Timer(timeInterval: 1.0 / 120, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.step() }
        }
        RunLoop.main.add(timer, forMode: .common)
        settler = timer
    }

    private func catchUpWord() {
        (Self.views(word).first { $0 is PageScroll } as? PageScroll)?.catchUp?()
    }

    private static func views(_ v: NSView) -> [NSView] { [v] + v.subviews.flatMap(views) }

    /// Cheapest first: the strip is only moved; the bars are laid out as they are shown.
    private static let order: [EdgeDrag.Part] = [.strip, .wordBar, .slidesBar, .wordBody, .slidesBody]
    private static let scaled: Set<EdgeDrag.Part> = [.wordBody, .slidesBody]

    private func view(_ part: EdgeDrag.Part) -> PaneView { parts.first { $0.0 == part }!.1 }

    /// For measuring: told what each step of letting go did and how long it took, commit included.
    static var steps: ((String, Double) -> Void)?

    private func step() {
        if let report = Self.steps {
            let t = CACurrentMediaTime()
            let what = step(timed: ())
            CATransaction.flush()
            report(what, (CACurrentMediaTime() - t) * 1000)
            return
        }
        step(timed: ())
    }

    /// What it did, for measuring.
    @discardableResult private func step(timed: Void) -> String {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer {
            let t = CACurrentMediaTime()
            CATransaction.commit()
            Self.steps?("  commit", (CACurrentMediaTime() - t) * 1000)
        }
        var did = ""
        if let part = drawn { view(part).rest(); drawn = nil; did = "put back \(part) · " }
        // Laid out last frame while hidden: shown, and so drawn, this frame; put back the next.
        if let part = unveil {
            view(part).host.isHidden = false
            unveil = nil
            drawn = part
            return did + "draw \(part)"
        }
        if let column = cards {
            column.settleSome(within: Self.budget)
            guard column.settled else { return did + "cards" }
            column.deferring = false
            cards = nil
            // Shown drawn in a frame of its own.
            slidesLast = true
            return did + "cards, last"
        }
        if slidesLast {
            slidesLast = false
            view(.slidesBody).displayIfNeeded()
            drawn = .slidesBody
            return did + "draw slidesBody"
        }
        guard !queue.isEmpty else {
            settler?.invalidate()
            settler = nil
            Self.first(SlideColumn.self, in: slides)?.holding = false
            return did + "done"
        }
        let part = queue.removeFirst()
        holding.remove(part)
        let view = view(part)
        // Word's page is laid out in one frame and drawn in the next: hidden, it is neither drawn
        // nor are its tracking areas worked out again, which with the layout is more than a frame.
        // What is seen meanwhile is the part as dragged (`PaneView.present`).
        let split = part == .wordBody
        if split { view.host.isHidden = true }
        if let root = pending.removeValue(forKey: part) { view.host.rootView = root }
        if part == .wordBody, wordBehind { wordBehind = false; catchUpWord() }
        let column = part == .slidesBody ? Self.first(SlideColumn.self, in: view) : nil
        column?.deferring = true
        arrange()
        view.layoutSubtreeIfNeeded()
        if split { unveil = part; return did + "lay \(part)" }
        if let column, !column.settled { cards = column; return did + "lay \(part)" }
        column?.deferring = false
        if Self.scaled.contains(part) { view.displayIfNeeded(); drawn = part }
        else { view.rest() }
        return did + "lay \(part)"
    }

    /// What one frame of letting go may take, in milliseconds, leaving room for drawing.
    private static let budget = 4.0

    private static func first<T: NSView>(_ type: T.Type, in view: NSView) -> T? {
        if let found = view as? T { return found }
        for sub in view.subviews { if let found = first(type, in: sub) { return found } }
        return nil
    }

    /// Everything at once: a new drag began before the last one was laid out.
    func settleNow() {
        while settling { step(timed: ()) }
    }

    override func layout() {
        super.layout()
        arrange()
    }

    struct Columns {
        let outline, word, inset, slides: CGFloat
        var edge: CGFloat { outline + word }
        var barX: CGFloat { edge + 34 }
    }

    private var outlineWidth: CGFloat { showOutline && bounds.width > 254 ? 220 : 0 }

    func share(movingBy dx: CGFloat) -> Double {
        let origin = mode == .slides ? 0 : outlineWidth
        return FormSlider.settle((strip.frame.minX + dx - origin) / max(1, bounds.width - origin - 34))
    }

    // One calculation for the moving layers and for the final AppKit frames. At the
    // Slides stop the outline gives way to thumbnails, including in the preview.
    func columns(_ share: Double) -> Columns {
        let x = share > 0 ? outlineWidth : 0
        let total = max(1, bounds.width - x - 34)
        let inset = share <= 0 && hasPages ? SlideStrip.width : 0
        let word: CGFloat
        if share >= 1 { word = total }
        else if share <= 0 { word = 0 }
        // Without snapping, nothing holds a pane wider than the share gives it.
        else if total < 638 || !PaneChoice.shared.snap { word = (total * share).rounded() }
        else { word = min(max(312, (total * share).rounded()), total - 326) }
        return Columns(outline: x, word: word, inset: inset, slides: max(0, total - word - inset))
    }

    private func arrange() {
        guard bounds.width > 34, bounds.height > 32 else { return }
        let h = bounds.height, body = h - 32, w = bounds.width
        let c = columns(mode == .word ? 1 : mode == .slides ? 0 : split)
        func set(_ view: NSView, _ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ height: CGFloat) {
            if let part = view as? PaneView, holding.contains(where: { self.view($0) === part }) { return }
            let frame = NSRect(x: x, y: y, width: max(1, width), height: height)
            if view.frame != frame { view.frame = frame }
        }
        set(outline, 0, 0, 220, h)
        outline.covered = c.outline == 0
        set(thumbs, 34, 32, SlideStrip.width, body)
        thumbs.covered = c.inset == 0
        func retainedWidth(_ view: PaneView, within width: CGFloat) -> CGFloat {
            view.frame.width > 0 ? min(width, view.frame.width) : width
        }
        let left = mode == .slides ? retainedWidth(word, within: w - 34) : c.word
        let right = mode == .word ? retainedWidth(slides, within: c.word) : c.slides
        set(wordBar, c.outline, 0, left, 32)
        set(word, c.outline, 32, left, body)
        set(strip, c.edge, 0, 34, h)
        set(slidesBar, w - right - c.inset, 0, right + c.inset, 32)
        set(slides, w - right, 32, right, body * (1 + slides.fold))
        word.covered = mode == .slides
        wordBar.covered = mode == .slides
        slides.covered = mode == .word
        slidesBar.covered = mode == .word
    }
}
