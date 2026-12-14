import SwiftUI
import AppKit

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
        field.wordBar.host.rootView = root(wordBar)
        field.word.host.rootView = root(wordBody)
        field.slidesBar.host.rootView = root(SlidesPane(model: model, part: .bar))
        field.slides.host.rootView = root(SlidesPane(model: model, part: .body), fold: field.slides.fold)
        field.strip.host.rootView = root(Spectrum(model: model, drag: drag).equatable())
        field.outline.rootView = root(OutlinePane(model: model))
        field.thumbs.rootView = root(SlideStrip(model: model, active: model.activeSlide))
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

    func commit(_ share: CGFloat) {
        var next = mode, fraction = split
        FormSlider.commit(share, layout: &next, split: &fraction)
        let defaults = UserDefaults.standard
        if fraction != split { defaults.set(fraction, forKey: "CANContentSplit") }
        if next != mode { defaults.set(next.rawValue, forKey: "CANContentPaneLayout") }
    }

    func applyPreferences() {
        let defaults = UserDefaults.standard
        mode = defaults.string(forKey: "CANContentPaneLayout").flatMap(PaneLayout.init(rawValue:)) ?? .both
        split = defaults.object(forKey: "CANContentSplit") as? Double ?? 0.48
        arrange()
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
        else if total < 638 { word = (total * share).rounded() }
        else { word = min(max(312, (total * share).rounded()), total - 326) }
        return Columns(outline: x, word: word, inset: inset, slides: max(0, total - word - inset))
    }

    private func arrange() {
        guard bounds.width > 34, bounds.height > 32 else { return }
        let h = bounds.height, body = h - 32, w = bounds.width
        let c = columns(mode == .word ? 1 : mode == .slides ? 0 : split)
        func set(_ view: NSView, _ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ height: CGFloat) {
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
