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

/// The edge between Word and Slides while it is dragged. The panes in sight are taken as one picture,
/// just as they are drawn: Word's bar and paper, the document strip, Slides' bar and slides. It is
/// taken when the mouse rests on the slider or the strip, so a drag starts at once, or else when the
/// drag starts. While the mouse moves, the pieces are moved and scaled as the panes will be (the
/// paper and the slides scaled to their width, as they are laid out; the bars cut at the edge), in
/// layers over the panes, and nothing is laid out or drawn again. A pane that was out of sight comes
/// in at the width it had, moved only, and is taken as a picture once it has been drawn. Let go, the
/// panes are laid out once at their new widths and the pictures go.
@MainActor @Observable final class EdgeDrag {
    /// Where the panes are, as ContentView last laid them out.
    struct Geometry: Equatable {
        /// The panes' area in the window (SwiftUI's window coordinates, origin at the top left).
        var area: CGRect = .zero
        /// The panes' width together; the strip's width; where the strip is.
        var total: CGFloat = 0, strip: CGFloat = 34, edge: CGFloat = 0
        /// Word's width, and whether it is in sight.
        var word: CGFloat = 0, wordShown = true
        /// Slides' place and width, and whether they are in sight.
        var slidesX: CGFloat = 0, slides: CGFloat = 0, slidesShown = true
        var paged = true
        /// The slides' thumbnails at the left of the list, in Slides alone.
        var inset: CGFloat = 0
    }

    /// Word's share while dragging (0 Slides alone, 1 Word alone); nil when nothing is dragged. Only
    /// a pane without a picture follows it.
    private(set) var share: Double?
    /// A drag is under way: set when it begins and when it ends, not at each step.
    private(set) var active = false
    /// What the document strip does when it is dragged sideways (how far; let go?; its window).
    @ObservationIgnored var moved: (CGFloat, Bool, NSWindow?) -> Void = { _, _, _ in }
    @ObservationIgnored var geometry = Geometry()
    /// Something that changes whenever what the panes show changes (the text, the caret, the slide).
    @ObservationIgnored var stamp: () -> Int = { 0 }
    /// The slides' list, to draw more of it than is in sight.
    @ObservationIgnored var slideList: (() -> AnyView)?
    /// The whole slides pane, to draw it when it is out of sight.
    @ObservationIgnored var slidesPane: (() -> AnyView)?
    /// Which panes are shown as pictures now.
    @ObservationIgnored private(set) var pictured = (word: false, slides: false)
    @ObservationIgnored private var pictures: EdgePictures?
    /// Taken while the mouse rests on a handle: the picture, and what it was taken of.
    @ObservationIgnored private var ready: (shot: EdgePictures.Shot, geometry: Geometry, stamp: Int)?
    @ObservationIgnored private var resting = 0
    @ObservationIgnored private var steps = 0

    /// The mouse came onto the slider or the strip (or left it): once it rests there, take the
    /// pictures, a piece at a time, so a press while they are taken waits for one piece at most.
    func hover(_ inside: Bool, in window: NSWindow?) {
        resting += 1
        ready = nil
        guard inside, let window else { return }
        let mark = resting
        var pieces: [(inout EdgePictures.Shot, NSView) -> Void] = []
        let g = geometry
        if let list = slideList { pieces.append { shot, host in EdgePictures.addSlidesBelow(&shot, g, host: host, list: list) } }
        if let pane = slidesPane { pieces.append { shot, host in EdgePictures.addHidden(&shot, g, host: host, slidesPane: pane) } }
        func next(_ delay: Double) {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self, weak window] in
                guard let self, let window, self.resting == mark, !self.active, let host = window.contentView else { return }
                // The panes moved since (a view still settling): begin again from where they are now.
                if self.geometry != g { self.hover(true, in: window); return }
                if self.ready == nil {
                    guard let shot = EdgePictures.take(g, host: host) else { return }
                    self.ready = (shot, g, self.stamp())
                } else if !pieces.isEmpty, var shot = self.ready?.shot {
                    pieces.removeFirst()(&shot, host)
                    self.ready?.shot = shot
                } else { return }
                next(0)
            }
        }
        next(0.12)
    }

    func show(_ share: Double, in window: NSWindow?) {
        if !active, let window, let host = window.contentView {
            let fresh = ready.flatMap { $0.geometry == geometry && $0.stamp == stamp() ? $0.shot : nil }
            ready = nil
            if let shot = fresh ?? EdgePictures.take(geometry, host: host) {
                let pictures = EdgePictures(geometry: geometry, shot: shot, host: host)
                pictured = (pictures.word != nil, pictures.slides != nil)
                self.pictures = pictures
            }
            steps = 0
            active = true
        }
        steps += 1
        if let pictures {
            // A pane that came into sight is taken as a picture once it has been drawn.
            if steps >= 2, !pictured.slides, let host = window?.contentView { pictured.slides = pictures.takeSlides(host: host) }
            if steps >= 2, !pictured.word, let host = window?.contentView { pictured.word = pictures.takeWord(host: host) }
            pictures.place(share: share)
        }
        // Only a pane without a picture follows the edge.
        if pictures == nil || !(pictured.word && pictured.slides), self.share != share { self.share = share }
    }

    func finish() {
        if share != nil { share = nil }
        if active { active = false }
        pictured = (false, false)
        guard let pictures else { return }
        self.pictures = nil
        // After the panes are laid out and drawn at their new widths, so nothing blinks.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) { pictures.removeFromSuperview() }
    }
}

/// The panes as pictures, in layers over them: Word's bar and paper, the document strip, Slides' bar
/// and slides. Moved and scaled as the edge moves; never laid out or drawn again. It lets the mouse
/// through.
final class EdgePictures: NSView {
    final class Pane {
        let clip = CALayer(), ground = CALayer(), bar = CALayer(), body = CALayer()
        /// More of the paper, below what was in sight: it comes into view as the paper gets smaller.
        let more = CALayer()
        var moreHeight: CGFloat = 0
        /// Where `more` starts across the pane (after the slides' thumbnails, in Slides alone).
        var moreX: CGFloat = 0
        /// The width the pane was laid out at, and how much of it, from its left, is in the picture.
        let laidOut: CGFloat, shown: CGFloat
        init(laidOut: CGFloat, shown: CGFloat) { self.laidOut = laidOut; self.shown = shown }
    }
    let geometry: EdgeDrag.Geometry
    private(set) var word: Pane?, slides: Pane?
    private let strip = CALayer()
    private let scale: CGFloat
    /// Where the edge is now, in the window's coordinates (for checks).
    private(set) var edgeInWindow: CGFloat = 0
    private var edge: CGFloat = 0
    private static let bar: CGFloat = 32

    /// The panes' area as it is drawn now, and the paper below what is in sight.
    struct Shot {
        let image: CGImage
        let more: CGImage?
        /// How tall `more` is, in the window's points.
        let moreHeight: CGFloat
        /// The slides below those in sight (only when there was time: the mouse resting on a handle).
        var slides: CGImage? = nil
        var slidesHeight: CGFloat = 0
        /// A pane out of sight, drawn on its own: the whole slides pane (bar, slides and more below),
        /// or Word's paper (no bar).
        var hiddenSlides: CGImage? = nil
        var hiddenSlidesHeight: CGFloat = 0
        var hiddenWord: CGImage? = nil
    }

    /// The panes' area as it is drawn now, and the paper below what is in sight.
    static func take(_ g: EdgeDrag.Geometry, host: NSView) -> Shot? {
        guard let image = take(NSRect(origin: .zero, size: g.area.size), g, host: host) else { return nil }
        let (more, height) = g.wordShown ? paperBelow(g, host: host) : (nil, 0)
        return Shot(image: image, more: more, moreHeight: height)
    }

    /// The slides below those in sight: drawn in a list of their own, as wide and scrolled as far as
    /// the one in the pane, only taller.
    static func addSlidesBelow(_ shot: inout Shot, _ g: EdgeDrag.Geometry, host: NSView, list: () -> AnyView) {
        guard g.slidesShown else { return }
        (shot.slides, shot.slidesHeight) = slidesBelow(g, host: host, list: list)
    }

    /// A pane out of sight, drawn on its own: Slides when Word is alone, Word's paper when Slides are.
    static func addHidden(_ shot: inout Shot, _ g: EdgeDrag.Geometry, host: NSView, slidesPane: () -> AnyView) {
        if !g.slidesShown {
            // The slides pane as wide as it is laid out, and taller.
            let h = g.area.height
            let least = slideWidth(326, inset: 0) / slideWidth(g.total, inset: 0)
            let extra = min(h * (1 / least - 1), h * 2.5).rounded(.up)
            let real = scrollers(host).filter { host.convert($0.bounds, from: $0).minX >= host.bounds.maxX - 1 }.max { $0.frame.height < $1.frame.height }
            shot.hiddenSlides = offscreen(slidesPane(), size: NSSize(width: g.total, height: h + extra),
                                          scrolledTo: real?.contentView.bounds.origin, rect: NSRect(x: 0, y: 0, width: g.total, height: h + extra))
            shot.hiddenSlidesHeight = extra
        }
        if !g.wordShown, let scroll = allViews(host).first(where: { $0 is PageScroll }) as? PageScroll,
           let rep = scroll.bitmapImageRepForCachingDisplay(in: scroll.bounds) {
            // Word's paper, as it is laid out under the slides.
            scroll.cacheDisplay(in: scroll.bounds, to: rep)
            shot.hiddenWord = rep.cgImage
        }
    }

    private static func scrollers(_ host: NSView) -> [NSScrollView] {
        allViews(host).compactMap { $0 as? NSScrollView }.filter { !($0.documentView is NSTextView) && $0.frame.height > 100 }
    }

    /// `view` drawn on its own, at `size`, its scrolling list scrolled to `origin`: the part in `rect`.
    private static func offscreen(_ view: AnyView, size: NSSize, scrolledTo origin: NSPoint?, rect: NSRect) -> CGImage? {
        let window = NSWindow(contentRect: NSRect(origin: NSPoint(x: -30000, y: -30000), size: size), styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        let hosting = NSHostingView(rootView: view.preferredColorScheme(.light))
        hosting.frame = NSRect(origin: .zero, size: size)
        window.contentView = hosting
        defer { window.contentView = nil; window.close() }
        hosting.layoutSubtreeIfNeeded()
        if let origin, let scroll = scrollers(hosting).max(by: { $0.frame.height < $1.frame.height }) {
            scroll.contentView.scroll(to: origin)
            scroll.reflectScrolledClipView(scroll.contentView)
            hosting.needsLayout = true
            hosting.layoutSubtreeIfNeeded()
        }
        let r = hosting.isFlipped ? rect : NSRect(x: rect.minX, y: size.height - rect.maxY, width: rect.width, height: rect.height)
        guard let rep = hosting.bitmapImageRepForCachingDisplay(in: r) else { return nil }
        hosting.cacheDisplay(in: r, to: rep)
        return rep.cgImage
    }

    /// The slides' width at a pane's width (as `SlideList` lays them out).
    static func slideWidth(_ width: CGFloat, inset: CGFloat) -> CGFloat {
        let zoom = UserDefaults.standard.object(forKey: "CANSlidesZoom") as? Double ?? 1
        return max(200, min(1040, max(240, width - inset - 40)) * zoom)
    }

    private static func slidesBelow(_ g: EdgeDrag.Geometry, host: NSView, list: () -> AnyView) -> (CGImage?, CGFloat) {
        // The pane's own list: the tallest scrolling view in the slides' part of the area.
        let part = NSRect(x: g.area.minX + g.slidesX, y: g.area.minY + 32, width: g.slides, height: g.area.height - 32)
        let inHost = host.isFlipped ? part : NSRect(x: part.minX, y: host.bounds.height - part.maxY, width: part.width, height: part.height)
        guard let real = scrollers(host).filter({ host.convert($0.bounds, from: $0).intersects(inHost) })
                .max(by: { $0.frame.height < $1.frame.height }) else { return (nil, 0) }
        let shown = real.contentView.bounds
        let least = slideWidth(326, inset: g.inset) / slideWidth(g.slides, inset: g.inset)
        guard least < 1, shown.height > 1 else { return (nil, 0) }
        let extra = min(shown.height * (1 / least - 1), shown.height * 2.5).rounded(.up)
        let size = NSSize(width: real.frame.width, height: shown.height + extra)
        let image = offscreen(list(), size: size, scrolledTo: shown.origin, rect: NSRect(x: 0, y: shown.height, width: size.width, height: extra))
        return (image, extra)
    }

    /// The paper below what is in sight, as far as it can come into view in this drag: the pages get
    /// smaller as Word narrows, down to its narrowest width.
    private static func paperBelow(_ g: EdgeDrag.Geometry, host: NSView) -> (CGImage?, CGFloat) {
        guard g.paged, let scroll = allViews(host).first(where: { $0 is PageScroll }) as? PageScroll,
              let paper = scroll.documentView else { return (nil, 0) }
        let shown = scroll.contentView.documentVisibleRect
        let least = PageScroll.fit(width: 312) / PageScroll.fit(width: g.word)
        guard least < 1, shown.height > 1 else { return (nil, 0) }
        let below = NSRect(x: shown.minX, y: shown.maxY, width: shown.width, height: min(shown.height * (1 / least - 1), shown.height * 2.5))
        guard let rep = paper.bitmapImageRepForCachingDisplay(in: below) else { return (nil, 0) }
        paper.cacheDisplay(in: below, to: rep)
        return (rep.cgImage, below.height * scroll.magnification)
    }

    private static func allViews(_ v: NSView) -> [NSView] { [v] + v.subviews.flatMap(allViews) }

    /// Part of the panes' area (in its own points) as it is drawn now.
    private static func take(_ rect: NSRect, _ g: EdgeDrag.Geometry, host: NSView) -> CGImage? {
        let r = rect.offsetBy(dx: g.area.minX, dy: g.area.minY)
        let inHost = host.isFlipped ? r : NSRect(x: r.minX, y: host.bounds.height - r.maxY, width: r.width, height: r.height)
        guard rect.width >= 1, rect.height >= 1, let rep = host.bitmapImageRepForCachingDisplay(in: inHost) else { return nil }
        host.cacheDisplay(in: inHost, to: rep)
        return rep.cgImage
    }

    init(geometry g: EdgeDrag.Geometry, shot: EdgePictures.Shot, host: NSView) {
        let image = shot.image
        geometry = g
        scale = CGFloat(image.width) / max(1, g.area.width)
        let area = host.isFlipped ? g.area : NSRect(x: g.area.minX, y: host.bounds.height - g.area.maxY, width: g.area.width, height: g.area.height)
        super.init(frame: host.convert(area, to: host.superview))
        wantsLayer = true
        // The strip on top; the panes go in below it.
        layer?.addSublayer(strip)
        edge = g.edge
        if g.wordShown {
            let p = pane(image, x: 0, laidOut: g.word, shown: g.word, ground: ThemeStore.shared.palette.wordGroundNS)
            if let more = shot.more {
                p.more.contents = more
                p.more.contentsScale = scale
                p.more.anchorPoint = .zero
                p.more.contentsGravity = .resize
                p.moreHeight = shot.moreHeight
                p.clip.addSublayer(p.more)
            }
            word = p
        }
        if g.slidesShown {
            let p = pane(image, x: g.slidesX, laidOut: g.slides, shown: g.slides, ground: ThemeStore.shared.palette.slidesGroundNS)
            if let more = shot.slides {
                p.more.contents = more
                p.more.contentsScale = scale
                p.more.anchorPoint = .zero
                p.more.contentsGravity = .resize
                p.moreHeight = shot.slidesHeight
                p.moreX = g.inset
                p.clip.addSublayer(p.more)
            }
            slides = p
        }
        if !g.slidesShown, let whole = shot.hiddenSlides {
            // Slides out of sight: their own picture, laid out at the whole width.
            let p = paneFrom(whole, laidOut: g.total, ground: ThemeStore.shared.palette.slidesGroundNS, cover: slidesCover)
            if let more = whole.cropping(to: CGRect(x: 0, y: g.area.height * scale, width: CGFloat(whole.width), height: shot.hiddenSlidesHeight * scale).integral) {
                p.more.contents = more
                p.more.contentsScale = scale
                p.more.anchorPoint = .zero
                p.more.contentsGravity = .resize
                p.moreHeight = shot.hiddenSlidesHeight
                p.clip.addSublayer(p.more)
            }
            slides = p
        }
        if !g.wordShown, let paper = shot.hiddenWord {
            // Word out of sight: its paper as laid out under the slides; its bar, a plain plane.
            let p = Pane(laidOut: g.word, shown: g.word)
            p.clip.masksToBounds = true
            p.clip.backgroundColor = ThemeStore.shared.palette.wordGroundNS.cgColor
            p.ground.backgroundColor = ThemeStore.shared.palette.planeNS.cgColor
            p.ground.anchorPoint = .zero
            p.clip.addSublayer(p.ground)
            p.body.contents = paper
            p.body.contentsScale = scale
            p.body.anchorPoint = .zero
            p.body.contentsGravity = .resize
            p.clip.addSublayer(p.body)
            layer?.insertSublayer(p.clip, at: 0)
            word = p
        }
        strip.contents = crop(image, NSRect(x: g.edge, y: 0, width: g.strip, height: g.area.height))
        strip.contentsScale = scale
        host.superview?.addSubview(self, positioned: .above, relativeTo: nil)
    }

    required init?(coder: NSCoder) { fatalError() }
    override var isFlipped: Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    private func crop(_ image: CGImage, _ rect: NSRect) -> CGImage? {
        image.cropping(to: CGRect(x: rect.minX * scale, y: rect.minY * scale, width: rect.width * scale, height: rect.height * scale).integral)
    }

    /// A pane from the picture: its bar and its body, cut at `x` in the panes' area.
    private func pane(_ image: CGImage, x: CGFloat, laidOut: CGFloat, shown: CGFloat, ground: NSColor) -> Pane {
        let p = Pane(laidOut: laidOut, shown: shown)
        let h = geometry.area.height, bar = Self.bar
        p.clip.masksToBounds = true
        p.clip.backgroundColor = ground.cgColor
        p.ground.backgroundColor = ThemeStore.shared.palette.planeNS.cgColor
        p.ground.anchorPoint = .zero
        p.clip.addSublayer(p.ground)
        for (layer, rect) in [(p.bar, NSRect(x: x, y: 0, width: shown, height: bar)), (p.body, NSRect(x: x, y: bar, width: shown, height: h - bar))] {
            layer.contents = crop(image, rect)
            layer.contentsScale = scale
            layer.anchorPoint = .zero
            layer.contentsGravity = .resize
            layer.bounds = CGRect(origin: .zero, size: rect.size)
            p.clip.addSublayer(layer)
        }
        layer?.insertSublayer(p.clip, at: 0)
        return p
    }

    /// Slides out of sight when the drag began: drawn under the cover at the width they were laid out
    /// at (`LiveEdge`), and taken whole. Whether they could be.
    func takeSlides(host: NSView) -> Bool {
        let w = geometry.total
        guard w >= 1, let image = Self.take(NSRect(x: geometry.strip, y: 0, width: w, height: bounds.height), geometry, host: host) else { return false }
        slides = paneFrom(image, laidOut: w, ground: ThemeStore.shared.palette.slidesGroundNS, cover: slidesCover)
        return true
    }

    /// Word, out of sight when the drag began: drawn under the cover at its width, and taken whole.
    func takeWord(host: NSView) -> Bool {
        let w = geometry.word
        guard w >= 1, let image = Self.take(NSRect(x: 0, y: 0, width: w, height: bounds.height), geometry, host: host) else { return false }
        word = paneFrom(image, laidOut: w, ground: ThemeStore.shared.palette.wordGroundNS, cover: wordCover)
        return true
    }

    /// A pane from a picture of it alone.
    private func paneFrom(_ image: CGImage, laidOut: CGFloat, ground: NSColor, cover: CALayer) -> Pane {
        let shown = laidOut
        let p = Pane(laidOut: laidOut, shown: shown)
        let h = bounds.height, bar = Self.bar
        p.clip.masksToBounds = true
        p.clip.backgroundColor = ground.cgColor
        p.ground.backgroundColor = ThemeStore.shared.palette.planeNS.cgColor
        p.ground.anchorPoint = .zero
        p.clip.addSublayer(p.ground)
        for (layer, rect) in [(p.bar, NSRect(x: 0, y: 0, width: shown, height: bar)), (p.body, NSRect(x: 0, y: bar, width: shown, height: h - bar))] {
            layer.contents = image.cropping(to: CGRect(x: rect.minX * scale, y: rect.minY * scale, width: rect.width * scale, height: rect.height * scale).integral)
            layer.contentsScale = scale
            layer.anchorPoint = .zero
            layer.contentsGravity = .resize
            layer.bounds = CGRect(origin: .zero, size: rect.size)
            p.clip.addSublayer(layer)
        }
        layer?.insertSublayer(p.clip, below: strip)
        cover.removeFromSuperlayer()
        return p
    }

    /// Over a pane not yet taken: its ground and its bar, so the pane being drawn below is not seen.
    private lazy var wordCover = cover(ThemeStore.shared.palette.wordGroundNS)
    private lazy var slidesCover = cover(ThemeStore.shared.palette.slidesGroundNS)
    private func cover(_ ground: NSColor) -> CALayer {
        let c = CALayer(), bar = CALayer()
        c.backgroundColor = ground.cgColor
        c.masksToBounds = true
        bar.backgroundColor = ThemeStore.shared.palette.planeNS.cgColor
        bar.frame = CGRect(x: 0, y: 0, width: 4000, height: Self.bar)
        c.addSublayer(bar)
        layer?.insertSublayer(c, below: strip)
        return c
    }

    /// The paper's scale at a pane's width (as `PageScroll` fits it), or 1 when not paged.
    private func paperScale(_ width: CGFloat) -> CGFloat { geometry.paged ? PageScroll.fit(width: width) : 1 }
    private func slideWidth(_ width: CGFloat) -> CGFloat { Self.slideWidth(width, inset: geometry.inset) }

    func place(share: Double) {
        let g = geometry, h = bounds.height, bar = Self.bar
        let total = g.total
        edge = (share >= 1 ? total : share <= 0 ? 0 : min(max(312, total * CGFloat(share)), total - 326)).rounded()
        edgeInWindow = frame.minX + edge
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if word == nil { wordCover.frame = CGRect(x: 0, y: 0, width: edge, height: h) }
        if slides == nil { slidesCover.frame = CGRect(x: edge + g.strip, y: 0, width: max(0, bounds.width - edge - g.strip), height: h) }
        if let p = word {
            let w = edge
            p.clip.frame = CGRect(x: 0, y: 0, width: w, height: h)
            p.ground.bounds = CGRect(x: 0, y: 0, width: w, height: bar)
            p.bar.position = .zero
            // Pages scale with the pane and stay in its middle; a continuous column keeps its size.
            let k = g.paged ? paperScale(w) / paperScale(p.laidOut) : 1
            p.body.bounds = CGRect(x: 0, y: 0, width: p.shown * k, height: (h - bar) * k)
            p.body.position = CGPoint(x: g.paged ? (w - p.laidOut * k) / 2 : 0, y: bar)
            p.more.bounds = CGRect(x: 0, y: 0, width: p.shown * k, height: p.moreHeight * k)
            p.more.position = CGPoint(x: p.body.position.x, y: bar + (h - bar) * k)
        }
        strip.frame = CGRect(x: edge, y: 0, width: g.strip, height: h)
        if let p = slides {
            let x = edge + g.strip, w = max(0, bounds.width - x)
            p.clip.frame = CGRect(x: x, y: 0, width: w, height: h)
            p.ground.bounds = CGRect(x: 0, y: 0, width: w, height: bar)
            p.bar.position = .zero
            // The slides scale with their width, and stay in the middle of the pane.
            let k = slideWidth(w) / slideWidth(p.laidOut)
            p.body.bounds = CGRect(x: 0, y: 0, width: p.shown * k, height: (h - bar) * k)
            p.body.position = CGPoint(x: (w - p.laidOut * k) / 2, y: bar)
            p.more.bounds = CGRect(x: 0, y: 0, width: (p.shown - p.moreX) * k, height: p.moreHeight * k)
            p.more.position = CGPoint(x: p.body.position.x + p.moreX * k, y: bar + (h - bar) * k)
        }
        CATransaction.commit()
    }
}

/// The view under the slider or the strip: tells when the mouse comes onto it and leaves, so the
/// panes can be taken as a picture before a drag starts.
class EdgeHandle: NSView {
    var hover: ((Bool, NSWindow?) -> Void)?
    private var watch: NSTrackingArea?
    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let watch { removeTrackingArea(watch) }
        let area = NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect], owner: self)
        addTrackingArea(area)
        watch = area
    }
    override func mouseEntered(with event: NSEvent) { hover?(true, window) }
    override func mouseExited(with event: NSEvent) { hover?(false, window) }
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
                                twice: { drag.finish(); layout = .both; split = 0.5 },
                                hover: { inside, window in drag.hover(inside, in: window) })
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
            .overlay { StripClicks(pressed: { y, height in jump(y, height: height, total: total, blocks: blocks.map(\.1)) }, moved: { [drag] dx, done, window in drag.moved(dx, done, window) },
                                         hover: { [drag] inside, window in drag.hover(inside, in: window) }) }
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
    let hover: (Bool, NSWindow?) -> Void

    /// A click, or a drag up and down, goes to that place; a drag sideways moves the strip.
    final class Area: EdgeHandle {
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
    func updateNSView(_ view: Area, context: Context) { view.pressed = pressed; view.moved = moved; view.hover = hover }
}

/// The mouse on the view slider, taken here so a drag moves the knob and not the window (the slider
/// sits in the title bar, where a drag would otherwise move the window).
private struct SliderMouse: NSViewRepresentable {
    /// Where the mouse is, 0 to 1 along the track; whether it was let go; the window.
    let moved: (Double, Bool, NSWindow?) -> Void
    let twice: () -> Void
    let hover: (Bool, NSWindow?) -> Void

    final class Area: EdgeHandle {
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
    func updateNSView(_ view: Area, context: Context) { view.moved = moved; view.twice = twice; view.hover = hover }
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
