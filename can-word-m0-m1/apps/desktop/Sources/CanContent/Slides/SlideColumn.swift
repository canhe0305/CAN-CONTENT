import AppKit
import SwiftUI
import CanContentKit
import CanContentCore

/// The slides one under another, each as wide as the pane allows (and the zoom says).
package struct SlideList: View {
    package static func fit(_ width: CGFloat) -> CGFloat { min(1040, max(240, width - 40)) }

    @Bindable var model: DemoWorkspace
    @Environment(\.belowFold) private var fold
    /// The slides' size: 1 fits the pane's width.
    @AppStorage("CANSlidesZoom") private var zoom = 1.0

    package var body: some View {
        SlideColumnView(model: model, fold: fold, zoom: zoom)
    }
}

private struct SlideColumnView: NSViewRepresentable {
    @Bindable var model: DemoWorkspace
    let fold: CGFloat
    let zoom: Double

    func makeNSView(context: Context) -> SlideColumn { SlideColumn(model: model) }

    func updateNSView(_ column: SlideColumn, context: Context) {
        let picked = model.pickedObject.map { SlideColumn.Picked(page: $0.page, document: $0.document, lines: model.pickedLines.union([$0.line])) }
        column.update(count: max(1, model.slides.pages.count), active: model.activeSlide, current: model.currentSlide,
                      document: model.document, picked: picked, fold: fold, zoom: zoom, epoch: model.slidesEpoch)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView: SlideColumn, context: Context) -> CGSize? {
        CGSize(width: proposal.width ?? 400, height: proposal.height ?? 400)
    }
}

/// Weak box so `SlideCard` holds a reference to its `SlideColumn` without a retain cycle or a
/// `weak var` field inside a SwiftUI `View` struct.
@MainActor final class SlideColumnRef {
    weak var column: SlideColumn?
    init(_ column: SlideColumn?) { self.column = column }
}

/// Blocks `SlideColumn` hover/wake/rest transitions while the user is dragging slide objects, so
/// dragging an object downward past a card edge never kills the active gesture or stalls on wake.
@MainActor enum SlideDragGate {
    static var active = false
}

/// The slides, placed by AppKit, each card in a hosting view of its own: a new width lays each card
/// out again on its own, with nothing measured across the column, and after a drag of the edge one
/// card at a time, a few a frame (`deferring`, `SplitField.settle`). Only the cards near what is in
/// sight are made.
@MainActor package final class SlideColumn: NSScrollView {
    struct Picked: Equatable { var page: Int; var document: UUID; var lines: Set<Int> }
    fileprivate struct Inputs: Equatable { var active: Bool; var picked: Set<Int>; var document: UUID }

    final class Stack: NSView { override var isFlipped: Bool { true } }

    /// A slide card: drawn by AppKit at rest (`StillCard`), and the card that edits (`SlideCard`,
    /// SwiftUI) while the pointer is on it or something on it is picked or written in. The two look
    /// the same to the pixel (tools/content_still_check.swift); a new width lays out only the first.
    final class Card: NSView {
        let page: Int
        let still: StillCard
        fileprivate(set) var host: NSHostingView<AnyView>?
        fileprivate var inputs: Inputs?
        /// The card width it was last laid out at.
        var laidAt: CGFloat = 0
        fileprivate weak var column: SlideColumn?
        var live: Bool { host.map { !$0.isHidden } ?? false }

        override var isFlipped: Bool { true }

        init(model: DemoWorkspace, page: Int) {
            self.page = page
            still = StillCard(model: model, page: page)
            super.init(frame: .zero)
            addSubview(still)
        }
        required init?(coder: NSCoder) { fatalError() }

        override func setFrameSize(_ size: NSSize) {
            super.setFrameSize(size)
            // The still card follows at once (it costs little); the card that edits when it shows.
            still.frame = bounds
            if live { host?.frame = bounds }
        }

        // The room above the slide holds ObjectBar only when objects are picked; at narrow zoom
        // levels it can overlap the bottom gap of the card above, so pass clicks through when empty.
        override func hitTest(_ point: NSPoint) -> NSView? {
            let local = convert(point, from: superview)
            if local.y < SlideColumn.room(bounds.width), inputs?.picked.isEmpty != false { return nil }
            return super.hitTest(point)
        }

        private var tracking: NSTrackingArea?
        override func updateTrackingAreas() {
            super.updateTrackingAreas()
            if let tracking { removeTrackingArea(tracking) }
            let area = NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .mouseMoved, .activeAlways, .inVisibleRect], owner: self)
            addTrackingArea(area)
            tracking = area
        }
        override func mouseEntered(with event: NSEvent) { column?.hover(self) }
        override func mouseMoved(with event: NSEvent) { if !live { column?.hover(self) } }
        override func mouseExited(with event: NSEvent) { column?.rest(self) }

        // A click that reaches the still card (the pointer came without moving, as when the slides
        // scroll under it): the card that edits is shown and given the click.
        override func mouseDown(with event: NSEvent) {
            column?.selectViewed(page)
            again(event)
        }
        override func rightMouseDown(with event: NSEvent) {
            column?.selectViewed(page)
            again(event)
        }
        private func again(_ event: NSEvent) {
            guard !live else { return }
            column?.wake(self)
            if live { window?.postEvent(event, atStart: true) }
        }

        /// The pointer is on the card, where the slides are in sight.
        var pointed: Bool {
            guard let window, let column else { return false }
            // Where the pointer is on the screen now, not where the last event said it was.
            let at = window.convertPoint(fromScreen: NSEvent.mouseLocation)
            return bounds.contains(convert(at, from: nil)) && column.contentView.bounds.contains(column.contentView.convert(at, from: nil))
        }
    }

    /// The spaces between the cards, at `NotesView.reference`: they scale with the cards, as the
    /// slides and their notes do, so the column is one picture at every width, only larger or smaller,
    /// and letting go of the W────S edge shows it as it was dragged (the user's wish, 2026-12-14).
    static let side: CGFloat = 20
    private static let topAt: CGFloat = 44, gapAt: CGFloat = 48, bottomAt: CGFloat = 20, roomAt: CGFloat = 40
    /// Room above a card for the bar of its picked objects, which belongs to the card: scaled, but
    /// never less than the bar (which keeps its size); what it takes is taken from the gap above.
    static func room(_ width: CGFloat) -> CGFloat {
        half(max(ObjectBar.height + 6, roomAt * width / NotesView.reference))
    }
    /// From one slide's notes to the room above the next: with that room, the scaled space between.
    private static func gap(_ width: CGFloat) -> CGFloat { max(0, (roomAt + gapAt) * width / NotesView.reference - room(width)) }
    private static func top(_ width: CGFloat) -> CGFloat { max(topAt * width / NotesView.reference, room(width) + 4) }
    private static func bottom(_ width: CGFloat) -> CGFloat { bottomAt * width / NotesView.reference }
    /// On a Retina screen's pixels.
    private static func half(_ v: CGFloat) -> CGFloat { (v * 2).rounded() / 2 }

    private let model: DemoWorkspace
    private let stack = Stack()
    private var cards: [Int: Card] = [:]
    /// Each card's height (without the room above it), and the card width it was measured at.
    private var heights: [CGFloat] = [], measured: [CGFloat] = []
    private var tops: [CGFloat] = []
    private var count = 0, active = 0, current = 0
    private var programmaticScroll = false
    private var document = UUID()
    private var picked: Picked?
    private var fold: CGFloat = 0
    private var zoom = 1.0
    private var epoch = -1
    private(set) var cardWidth: CGFloat = 0
    /// The card width the cards were last placed at.
    private var placedWidth: CGFloat = 0
    /// Laid out once, after `update` gives the first values.
    private var started = false

    /// After a drag of the edge: a new width lays the cards out only when `settleSome` says.
    package var deferring = false
    /// Cards not yet laid out at the current width, those in sight first.
    private var stale: [Int] = []
    /// Views of cards laid out at the new width, still to be drawn: one or a few a frame.
    private var unbaked: [Baked] = []
    /// All laid out and drawn at the new width, and every card near what is in sight made.
    package var settled: Bool { stale.isEmpty && unbaked.isEmpty && (!deferring || missing == nil) }

    init(model: DemoWorkspace) {
        self.model = model
        super.init(frame: NSRect(x: 0, y: 0, width: 400, height: 400))
        drawsBackground = false
        contentView.drawsBackground = false
        hasVerticalScroller = true
        autohidesScrollers = true
        scrollerStyle = .overlay
        automaticallyAdjustsContentInsets = false
        documentView = stack
        contentView.postsBoundsChangedNotifications = true
        NotificationCenter.default.addObserver(self, selector: #selector(scrolled), name: NSView.boundsDidChangeNotification, object: contentView)
    }

    required init?(coder: NSCoder) { fatalError() }

    // MARK: Values from SwiftUI

    func update(count: Int, active: Int, current: Int? = nil, document: UUID, picked: Picked?, fold: CGFloat, zoom: Double, epoch: Int) {
        let follow = started && active != self.active
        let opened = started && document != self.document
        let changedCount = count != self.count
        let changedEpoch = started && epoch != self.epoch
        self.active = active
        self.current = current ?? active
        self.document = document
        self.picked = picked
        self.epoch = epoch
        if fold != self.fold { self.fold = fold; keepAboveFold() }
        if changedCount || opened {
            self.count = count
            // Reset stale heights when slides are inserted, removed, or reordered so a slide never
            // inherits a previous page's height and overlaps its neighbour.
            heights = Array(repeating: 0, count: count)
            measured = Array(repeating: 0, count: count)
            for (page, card) in cards where page >= count { card.removeFromSuperview(); cards[page] = nil }
        }
        started = true
        if zoom != self.zoom { self.zoom = zoom; widthChanged(forceRest: true) }
        else if cardWidth == 0 { widthChanged(forceRest: false) }
        for (page, card) in cards { dress(card, page) }
        if changedEpoch || changedCount || opened {
            for (page, card) in cards where heights.indices.contains(page) {
                card.still.refresh()
                if !card.live || changedCount || opened {
                    heights[page] = card.still.height(cardWidth)
                    measured[page] = cardWidth
                }
            }
        }
        place()
        fill()
        if opened { scroll(to: active) }
        else if follow {
            // Follow the Word caret, not a click on a slide that is already in view.
            if !model.selectionFromSlides { scroll(to: active) }
        }
        if model.selectionFromSlides { model.selectionFromSlides = false }
    }

    private func inputs(_ page: Int) -> Inputs {
        Inputs(active: page == current,
               picked: picked.map { $0.page == page && $0.document == document ? $0.lines : [] } ?? [],
               document: document)
    }

    func selectViewed(_ page: Int) {
        if model.viewedSlide != page { model.viewedSlide = page }
    }

    /// The card's view, given anew only when what it is given changes.
    private func dress(_ card: Card, _ page: Int) {
        let now = inputs(page)
        guard card.inputs != now else { return }
        card.inputs = now
        card.still.active = now.active
        if let host = card.host { host.rootView = root(card) }
        if !now.picked.isEmpty { wake(card) } else if card.live { rest(card) }
    }

    /// Result of dropping objects after a continuous canvas drag across slides.
    struct CanvasDrop {
        let targetPage: Int
        let placements: [Int: CGRect]
        let isNewSlide: Bool
    }

    private final class CanvasDragSession {
        let sourcePage: Int
        let blocks: [SlideBlock]
        let rects: [Int: CGRect]
        let groupOrigin: CGPoint
        let groupSize: CGSize
        let grabOffset: CGSize
        let ghost: NSView
        let highlight: NSView
        let newSlideHint: NSView
        var scrollTimer: Timer?
        init(sourcePage: Int, blocks: [SlideBlock], rects: [Int: CGRect], groupOrigin: CGPoint,
             groupSize: CGSize, grabOffset: CGSize, ghost: NSView, highlight: NSView, newSlideHint: NSView) {
            self.sourcePage = sourcePage
            self.blocks = blocks
            self.rects = rects
            self.groupOrigin = groupOrigin
            self.groupSize = groupSize
            self.grabOffset = grabOffset
            self.ghost = ghost
            self.highlight = highlight
            self.newSlideHint = newSlideHint
        }
    }

    private var dragSession: CanvasDragSession?

    /// Rect of slide `page`'s white 16:9 canvas in `stack` coordinates.
    private func slideRect(for page: Int) -> CGRect? {
        guard tops.indices.contains(page), cardWidth > 0 else { return nil }
        let docWidth = max(frame.width, cardWidth + Self.side * 2)
        let x = ((docWidth - cardWidth) / 2).rounded()
        return CGRect(x: x, y: tops[page], width: cardWidth, height: cardWidth * 9 / 16)
    }

    /// Lift `blocks` onto a top-level floating layer over the whole slide column so they glide
    /// freely across slide boundaries like a single continuous canvas.
    func beginCanvasDrag(page: Int, blocks: [SlideBlock], rects: [Int: CGRect], look: SlideTheme, currentShift: CGSize) {
        guard dragSession == nil, let window, let srcSlide = slideRect(for: page), !blocks.isEmpty else { return }
        let group = blocks.compactMap { rects[$0.line] }.reduce(CGRect.null) { $0.union($1) }
        guard !group.isNull else { return }
        let scale = cardWidth / 960
        let ghostSize = CGSize(width: max(8, group.width * scale), height: max(8, group.height * scale))
        let ghostOrigin = CGPoint(
            x: srcSlide.minX + (group.minX + currentShift.width) * scale,
            y: srcSlide.minY + (group.minY + currentShift.height) * scale
        )
        let ghost = makeGhostView(blocks: blocks, rects: rects, groupOrigin: group.origin, size: ghostSize, scale: scale, look: look)
        ghost.frame = CGRect(origin: ghostOrigin, size: ghostSize)

        let highlight = NSView(frame: .zero)
        highlight.wantsLayer = true
        highlight.layer?.borderColor = ThemeStore.shared.palette.accentNS.cgColor
        highlight.layer?.borderWidth = 2.5
        highlight.layer?.backgroundColor = ThemeStore.shared.palette.accentNS.withAlphaComponent(0.05).cgColor
        highlight.isHidden = true

        let hint = makeNewSlideHint(width: cardWidth)
        hint.isHidden = true

        stack.addSubview(highlight)
        stack.addSubview(hint)
        stack.addSubview(ghost)

        let pointer = stack.convert(window.convertPoint(fromScreen: NSEvent.mouseLocation), from: nil)
        let grabOffset = CGSize(width: pointer.x - ghostOrigin.x, height: pointer.y - ghostOrigin.y)
        let session = CanvasDragSession(sourcePage: page, blocks: blocks, rects: rects, groupOrigin: group.origin,
                                        groupSize: group.size, grabOffset: grabOffset, ghost: ghost, highlight: highlight, newSlideHint: hint)
        session.scrollTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 60.0, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.tickAutoScroll() }
        }
        RunLoop.main.add(session.scrollTimer!, forMode: .common)
        dragSession = session
        updateCanvasDrag()
    }

    private func makeGhostView(blocks: [SlideBlock], rects: [Int: CGRect], groupOrigin: CGPoint,
                               size: CGSize, scale: CGFloat, look: SlideTheme) -> NSView {
        let container = Stack()
        container.wantsLayer = true
        container.layer?.backgroundColor = NSColor.white.withAlphaComponent(0.92).cgColor
        container.layer?.borderColor = ThemeStore.shared.palette.accentNS.cgColor
        container.layer?.borderWidth = 1.5
        container.layer?.cornerRadius = 3
        container.layer?.shadowColor = NSColor.black.cgColor
        container.layer?.shadowOpacity = 0.22
        container.layer?.shadowRadius = 10
        container.layer?.shadowOffset = CGSize(width: 0, height: -4)
        for b in blocks {
            guard let r = rects[b.line] else { continue }
            let local = CGRect(x: (r.minX - groupOrigin.x) * scale, y: (r.minY - groupOrigin.y) * scale,
                               width: max(4, r.width * scale), height: max(4, r.height * scale))
            if b.role == "image", let img = b.imagePath.flatMap({ model.media.image($0) }) {
                let iv = NSImageView(frame: local)
                iv.image = img
                iv.imageScaling = .scaleAxesIndependently
                container.addSubview(iv)
            } else if let shape = b.shape {
                let sv = NSView(frame: local)
                sv.wantsLayer = true
                sv.layer?.backgroundColor = slideColor(shape.fill).withAlphaComponent(CGFloat(shape.alpha) / 100).cgColor
                if shape.ellipse { sv.layer?.cornerRadius = min(local.width, local.height) / 2 }
                else if shape.round { sv.layer?.cornerRadius = min(local.width, local.height) * 0.16 }
                container.addSubview(sv)
            } else {
                let plan = WordsPlan(b, look: look, scale: scale, boxPoints: r.width)
                let wv = SlideWords()
                wv.text = slideWords(b.runs, points: plan.points, heading: b.bold, look: look, align: b.align)
                wv.scale = scale
                wv.wrap = plan.wrap
                wv.frame = CGRect(x: local.minX + plan.indent, y: local.minY + 3 * scale,
                                  width: plan.width, height: max(local.height, wv.height(plan.width)))
                wv.bake()
                container.addSubview(wv)
            }
        }
        return container
    }

    private func makeNewSlideHint(width: CGFloat) -> NSView {
        let h: CGFloat = min(110, width * 9 / 16 * 0.45)
        let box = Stack()
        box.frame = CGRect(x: 0, y: 0, width: width, height: h)
        box.wantsLayer = true
        box.layer?.backgroundColor = ThemeStore.shared.palette.accentNS.withAlphaComponent(0.08).cgColor
        box.layer?.borderColor = ThemeStore.shared.palette.accentNS.withAlphaComponent(0.75).cgColor
        box.layer?.borderWidth = 1.5
        box.layer?.cornerRadius = 4
        let label = NSTextField(labelWithString: "+ 放開以建立新投影片")
        label.font = NSFont.monospacedSystemFont(ofSize: 12, weight: .semibold)
        label.textColor = ThemeStore.shared.palette.accentNS
        label.alignment = .center
        label.frame = CGRect(x: 0, y: (h - 18) / 2, width: width, height: 18)
        box.addSubview(label)
        return box
    }

    private func tickAutoScroll() {
        guard dragSession != nil, let window else { return }
        let at = contentView.convert(window.convertPoint(fromScreen: NSEvent.mouseLocation), from: nil)
        let vis = contentView.bounds
        let margin: CGFloat = 52
        var delta: CGFloat = 0
        if at.y < vis.minY + margin {
            let t = min(1, max(0, (vis.minY + margin - at.y) / margin))
            delta = -(4 + 14 * t)
        } else if at.y > vis.maxY - margin {
            let t = min(1, max(0, (at.y - (vis.maxY - margin)) / margin))
            delta = 4 + 14 * t
        }
        guard delta != 0 else { return }
        scrollTo(vis.minY + delta)
        updateCanvasDrag()
    }

    /// Move the floating layer with the pointer and highlight the destination slide under it.
    func updateCanvasDrag() {
        guard let session = dragSession, let window else { return }
        let pointer = stack.convert(window.convertPoint(fromScreen: NSEvent.mouseLocation), from: nil)
        let origin = CGPoint(x: pointer.x - session.grabOffset.width, y: pointer.y - session.grabOffset.height)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        session.ghost.frame = CGRect(origin: origin, size: session.ghost.frame.size)
        CATransaction.commit()
        let center = CGPoint(x: session.ghost.frame.midX, y: session.ghost.frame.midY)
        if let lastSlide = slideRect(for: count - 1), center.y > lastSlide.maxY + 36 {
            session.highlight.isHidden = true
            let docWidth = max(frame.width, cardWidth + Self.side * 2)
            let x = ((docWidth - cardWidth) / 2).rounded()
            let hintY = min(stack.bounds.height - session.newSlideHint.frame.height - 8, lastSlide.maxY + 24)
            session.newSlideHint.frame.origin = CGPoint(x: x, y: max(lastSlide.maxY + 12, hintY))
            session.newSlideHint.isHidden = false
            return
        }
        session.newSlideHint.isHidden = true
        if let target = bestSlide(for: center), target != session.sourcePage, let r = slideRect(for: target) {
            session.highlight.frame = r.insetBy(dx: -2, dy: -2)
            session.highlight.isHidden = false
        } else {
            session.highlight.isHidden = true
        }
    }

    /// The slide whose 16:9 canvas contains `point`, or the nearest slide within a generous margin.
    private func bestSlide(for point: CGPoint) -> Int? {
        for p in 0..<count {
            if let r = slideRect(for: p), r.insetBy(dx: -40, dy: -24).contains(point) { return p }
        }
        return (0..<count).min { a, b in
            let da = slideRect(for: a).map { abs($0.midY - point.y) } ?? .infinity
            let db = slideRect(for: b).map { abs($0.midY - point.y) } ?? .infinity
            return da < db
        }
    }

    /// End the continuous canvas drag and compute exact 960 × 540 drop coordinates on the target slide.
    func endCanvasDrag() -> CanvasDrop? {
        guard let session = dragSession else { return nil }
        updateCanvasDrag()
        session.scrollTimer?.invalidate()
        let ghostFrame = session.ghost.frame
        let isNewSlide = !session.newSlideHint.isHidden
        session.ghost.removeFromSuperview()
        session.highlight.removeFromSuperview()
        session.newSlideHint.removeFromSuperview()
        dragSession = nil
        let scale = max(0.01, cardWidth / 960)
        if isNewSlide {
            var placements: [Int: CGRect] = [:]
            for b in session.blocks {
                guard let r = session.rects[b.line] else { continue }
                let dx = r.minX - session.groupOrigin.x, dy = r.minY - session.groupOrigin.y
                let x = max(0, min(960 - r.width, 52 + dx))
                let y = max(0, min(540 - r.height, 44 + dy))
                placements[b.line] = CGRect(x: x, y: y, width: r.width, height: r.height)
            }
            return CanvasDrop(targetPage: count, placements: placements, isNewSlide: true)
        }
        let center = CGPoint(x: ghostFrame.midX, y: ghostFrame.midY)
        guard let target = bestSlide(for: center), let slide = slideRect(for: target) else { return nil }
        let dropGroupX = (ghostFrame.minX - slide.minX) / scale
        let dropGroupY = (ghostFrame.minY - slide.minY) / scale
        var placements: [Int: CGRect] = [:]
        for b in session.blocks {
            guard let r = session.rects[b.line] else { continue }
            let dx = r.minX - session.groupOrigin.x, dy = r.minY - session.groupOrigin.y
            let w = min(960, max(8, r.width)), h = min(540, max(8, r.height))
            let x = max(0, min(960 - w, dropGroupX + dx))
            let y = max(0, min(540 - h, dropGroupY + dy))
            placements[b.line] = CGRect(x: x, y: y, width: w, height: h)
        }
        return CanvasDrop(targetPage: target, placements: placements, isNewSlide: false)
    }

    func root(_ card: Card) -> AnyView {
        let now = card.inputs ?? inputs(card.page)
        return Self.root(model: model, page: card.page, document: now.document, active: now.active, picked: now.picked, columnRef: SlideColumnRef(self)) { [weak self, weak card] height in
            guard let self, let card, card.live else { return }
            self.reported(card.page, card, height)
        }
    }

    /// The card that edits, in place of the still card.
    /// While the panes are being laid out after a drag, a card the pointer comes over waits: making
    /// the card that edits takes longer than a frame. Woken once all is laid out. A click does not wait.
    package var holding = false {
        didSet {
            guard oldValue, !holding else { return }
            for (_, card) in cards where !card.live && card.pointed { wake(card) }
        }
    }

    /// The pointer came onto a card, or the slides moved under it. Making the card that edits takes
    /// two or three frames (SwiftUI builds the whole card), so it waits until the pointer and the
    /// slides have been still a moment: then nothing on the screen is moving to be held up. A click
    /// does not wait (`Card.again`).
    func hover(_ card: Card) {
        guard !holding, !SlideDragGate.active else { return }
        dwelling = card
        dwell?.invalidate()
        let timer = Timer(timeInterval: Self.dwellTime, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.dwelt() }
        }
        RunLoop.main.add(timer, forMode: .common)
        dwell = timer
    }

    static let dwellTime: TimeInterval = 0.12
    private var dwell: Timer?
    private weak var dwelling: Card?

    private func dwelt() {
        dwell = nil
        guard let card = dwelling, !holding, !SlideDragGate.active, !card.live, card.pointed else { return }
        wake(card)
    }

    func wake(_ card: Card) {
        guard !card.live else { return }
        let tw = CACurrentMediaTime()
        defer { Self.timing?(String(format: "WAKE card %d %.1f", card.page, (CACurrentMediaTime() - tw) * 1000)) }
        if card.host == nil {
            let host = NSHostingView(rootView: root(card))
            host.sizingOptions = []
            host.isHidden = true
            card.host = host
            card.addSubview(host)
        }
        guard let host = card.host else { return }
        if host.frame != card.bounds { host.frame = card.bounds }
        host.layoutSubtreeIfNeeded()
        host.isHidden = false
        card.still.isHidden = true
    }

    /// The still card again, unless the card is still in use: the pointer on it, something on it
    /// picked, or words on it being written. `force` is used during zoom changes so every non-typing
    /// card lays out cleanly at the new scale via AppKit without SwiftUI one-frame scale lag.
    func rest(_ card: Card, force: Bool = false) {
        guard card.live else { return }
        if SlideDragGate.active { return }
        if force {
            if let editing = model.slideEditing, editing.page == card.page { return }
            if let host = card.host, let responder = window?.firstResponder as? NSView, responder.isDescendant(of: host) { return }
        } else if inUse(card) {
            return
        }
        card.host?.isHidden = true
        card.still.isHidden = false
        reported(card.page, card, card.still.height(cardWidth > 0 ? cardWidth : card.bounds.width))
    }

    private func inUse(_ card: Card) -> Bool {
        if card.inputs?.picked.isEmpty == false { return true }
        if let editing = model.slideEditing, editing.page == card.page { return true }
        if let host = card.host, let responder = window?.firstResponder as? NSView, responder.isDescendant(of: host) { return true }
        return card.pointed
    }

    /// The card that edits, told its height (without the room above it).
    static func root(model: DemoWorkspace, page: Int, document: UUID, active: Bool, picked: Set<Int>,
                     columnRef: SlideColumnRef? = nil, height: @escaping (CGFloat) -> Void) -> AnyView {
        AnyView(
            GeometryReader { box in
                SlideCard(model: model, page: page, document: document, active: active, picked: picked, columnRef: columnRef)
                    .fixedSize(horizontal: false, vertical: true)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height($0) }
                    .padding(.top, room(box.size.width))
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            }
                .foregroundStyle(ink).tint(signal))
    }

    // MARK: Width

    private var wanted: CGFloat { max(200, SlideList.fit(frame.width) * zoom) }

    package override func setFrameSize(_ size: NSSize) {
        let wider = size.width != frame.width
        super.setFrameSize(size)
        keepAboveFold()
        if wider && started { widthChanged() }
    }

    private func widthChanged(forceRest: Bool = false) {
        let width = wanted
        guard width != cardWidth else { return }
        cardWidth = width
        for (_, card) in cards { rest(card, force: forceRest) }
        if deferring {
            stale = cards.keys.sorted { distance($0) < distance($1) }
            unbaked = []
            place()
            // Their words are made meanwhile on another thread, nearest first.
            WordsAhead.shared.prepare(stale.flatMap { cards[$0]?.still.wordsAhead(width) ?? [] })
        } else {
            stale = []
            for (_, card) in cards { lay(card) }
            place()
            fill()
        }
    }

    /// How far a card is from what is in sight, to lay out the nearest first.
    private func distance(_ page: Int) -> CGFloat {
        guard tops.indices.contains(page) else { return .infinity }
        let seen = contentView.bounds
        let top = tops[page], bottom = top + height(page)
        return bottom < seen.minY ? seen.minY - bottom : top > seen.maxY ? top - seen.maxY : 0
    }

    /// Lays out cards still at the old width, nearest first, until `budget` milliseconds are used
    /// (at least one).
    package func settleSome(within budget: Double) {
        let start = CACurrentMediaTime()
        // The slowest of each kind of work so far: another is begun only if one as slow still fits.
        var longestLay = 0.0, longestBake = 0.0, longestMake = 0.0
        while true {
            let t = CACurrentMediaTime()
            if let view = unbaked.first {
                // One strip of a tall picture at a time: the next is drawn only if it still fits.
                if view.bakeSome() { unbaked.removeFirst() }
                longestBake = max(longestBake, (CACurrentMediaTime() - t) * 1000)
                Self.timing?(String(format: "  bake %@ %.0fx%.0f %.1f", "\(type(of: view))", view.bounds.width, view.bounds.height, (CACurrentMediaTime() - t) * 1000))
            } else if let page = stale.first {
                stale.removeFirst()
                if let card = cards[page] { lay(card, later: true) }
                place()
                longestLay = max(longestLay, (CACurrentMediaTime() - t) * 1000)
            } else if deferring, let page = missing {
                // A card come into reach: made, laid out, and drawn in strips like the others.
                lay(make(page), later: true)
                place()
                longestMake = max(longestMake, (CACurrentMediaTime() - t) * 1000)
                Self.timing?(String(format: "  made card %d %.1f", page, (CACurrentMediaTime() - t) * 1000))
            } else { break }
            let used = (CACurrentMediaTime() - start) * 1000
            let next = !unbaked.isEmpty ? max(longestBake, 0.5) : !stale.isEmpty ? longestLay : max(longestMake, longestLay)
            if used + next > budget { break }
        }
        if settled {
            let tf = CACurrentMediaTime()
            let before = cards.count
            fill()
            Self.timing?(String(format: "fill %.1f (%d → %d cards)", (CACurrentMediaTime() - tf) * 1000, before, cards.count))
        }
    }

    /// The card at the current width, measured and drawn.
    private func lay(_ card: Card, later: Bool = false) {
        let t0 = CACurrentMediaTime()
        var f = card.frame
        f.size.width = cardWidth
        card.frame = f
        card.laidAt = cardWidth
        if card.live, let host = card.host { host.layoutSubtreeIfNeeded() }
        card.still.layoutSubtreeIfNeeded()
        let t1 = CACurrentMediaTime()
        // Drawn now, not when the frame is committed: what a card costs is then counted against the
        // frame's budget, and the frame holds no more cards than it can draw. While the pane is
        // still shown as dragged, its views are drawn in the frames after, a few a frame.
        if later { unbaked += Self.baked(in: card.live ? card.host : card.still) }
        else { Self.drawNow(card.live ? card.host : card.still) }
        let t2 = CACurrentMediaTime()
        Self.timing?(String(format: "card layout %.1f draw %.1f", (t1 - t0) * 1000, (t2 - t1) * 1000))
    }

    private static func baked(in view: NSView?) -> [Baked] {
        guard let view, !view.isHidden else { return [] }
        return ((view as? Baked).map { [$0] } ?? []) + view.subviews.flatMap { baked(in: $0) }
    }

    private static func drawNow(_ view: NSView?) {
        guard let view, !view.isHidden else { return }
        // Baked views keep their picture: drawn here, inside the budget, and only handed over when
        // AppKit shows their layers at the end of the frame.
        if let b = view as? Baked {
            let t = CACurrentMediaTime()
            b.bake()
            let ms = (CACurrentMediaTime() - t) * 1000
            if ms > 0.3 { Self.timing?(String(format: "  bake %@ %.0fx%.0f %.1f", "\(type(of: b))", b.bounds.width, b.bounds.height, ms)) }
        }
        for sub in view.subviews { drawNow(sub) }
    }

    /// For measuring: told what laying out each card took.
    static var timing: ((String) -> Void)?

    private func reported(_ page: Int, _ card: Card, _ height: CGFloat) {
        guard heights.indices.contains(page) else { return }
        let width = card.frame.width
        guard heights[page] != height || measured[page] != width else { return }
        heights[page] = height
        measured[page] = width
        // Placed again soon, once for all the cards that changed; not by asking for layout, which
        // AppKit passes up to the SwiftUI view the column is in, and SwiftUI lays the pane out again.
        guard !needsPlace else { return }
        needsPlace = true
        DispatchQueue.main.async { [weak self] in
            guard let self, self.needsPlace else { return }
            self.place()
        }
    }

    private var needsPlace = false

    // MARK: Places

    /// A card's height at the current width: as measured, or from another width (the slide and its
    /// notes both scale with the width, `NotesView.reference`).
    private func height(_ page: Int) -> CGFloat {
        let slide = cardWidth * 9 / 16
        guard heights.indices.contains(page) else { return slide + 48 * cardWidth / NotesView.reference }
        if measured[page] <= 0 {
            if let card = cards[page] {
                let h = card.still.height(cardWidth)
                heights[page] = h
                measured[page] = cardWidth
                return h
            }
            return slide + 48 * cardWidth / NotesView.reference
        }
        if measured[page] == cardWidth { return heights[page] }
        let notes = max(0, heights[page] - measured[page] * 9 / 16)
        return slide + notes * cardWidth / measured[page]
    }

    /// Every card where it goes, the one at the top of what is in sight kept where it is seen.
    private func place() {
        needsPlace = false
        guard count > 0 else { return }
        let seen = contentView.bounds
        var anchor: (page: Int, at: CGFloat)?
        if tops.count == count, let first = (0..<count).first(where: { tops[$0] + height($0) > seen.minY }) {
            // Where it was seen, at the new width: the column was shown scaled while the edge moved.
            anchor = (first, (tops[first] - seen.minY) * (placedWidth > 0 ? cardWidth / placedWidth : 1))
        }
        placedWidth = cardWidth
        let gap = Self.gap(cardWidth)
        var y = Self.top(cardWidth)
        tops = []
        tops.reserveCapacity(count)
        for page in 0..<count {
            tops.append(Self.half(y))
            y += height(page) + gap
        }
        let docWidth = max(frame.width, cardWidth + Self.side * 2)
        let docHeight = (y - gap + Self.bottom(cardWidth)).rounded(.up)
        let x = ((docWidth - cardWidth) / 2).rounded()
        if stack.frame.size != NSSize(width: docWidth, height: docHeight) {
            stack.setFrameSize(NSSize(width: docWidth, height: docHeight))
        }
        hasHorizontalScroller = docWidth > frame.width + 1
        for (page, card) in cards {
            // A card not laid out at the new width yet keeps its width (`deferring`).
            let width = card.laidAt > 0 ? card.laidAt : cardWidth
            let room = Self.room(width)
            let frame = NSRect(x: x, y: tops[page] - room, width: width, height: height(page) + room)
            if card.frame != frame { card.frame = frame }
        }
        if let anchor {
            let y = tops[anchor.page] - anchor.at
            if abs(y - seen.minY) > 0.5 { scrollTo(y) }
        }
    }

    private func scrollTo(_ y: CGFloat) {
        let limit = max(0, stack.frame.height - contentView.bounds.height + contentInsets.bottom)
        programmaticScroll = true
        contentView.scroll(to: NSPoint(x: contentView.bounds.minX, y: min(max(0, y), limit)))
        reflectScrolledClipView(contentView)
        programmaticScroll = false
    }

    /// The slide occupying the largest vertical slice of the viewport (tie-broken by viewport centre).
    private func visibleSlide() -> Int? {
        guard count > 0, tops.count == count, cardWidth > 0 else { return nil }
        let vis = contentView.bounds
        let slideH = cardWidth * 9 / 16
        let midY = vis.midY
        var bestPage: Int?
        var bestOverlap: CGFloat = -1
        var bestDist: CGFloat = .infinity
        for p in 0..<count {
            let top = tops[p]
            let bottom = top + slideH
            let overlap = max(0, min(bottom, vis.maxY) - max(top, vis.minY))
            let dist = abs((top + bottom) * 0.5 - midY)
            if overlap > bestOverlap + 0.5 || (abs(overlap - bestOverlap) <= 0.5 && dist < bestDist) {
                bestOverlap = overlap
                bestDist = dist
                bestPage = p
            }
        }
        return bestPage
    }

    /// The slide `page` at the top of what is in sight.
    func scroll(to page: Int) {
        guard tops.indices.contains(page) else { return }
        scrollTo(tops[page] - Self.room(cardWidth))
        fill()
    }

    // MARK: Cards near what is in sight

    @objc private func scrolled() {
        fill()
        if !programmaticScroll, !deferring, !holding, dragSession == nil,
           let vis = visibleSlide(), model.viewedSlide != vis {
            model.viewedSlide = vis
        }
        // The card that comes under a pointer that did not move.
        for (_, card) in cards where !card.live && card.pointed { hover(card) }
    }

    /// The part of the column cards are kept for: what is in sight and half as much again each way.
    private var near: CGRect { let seen = contentView.bounds; return seen.insetBy(dx: 0, dy: -seen.height * 0.5) }

    private func reaches(_ page: Int, _ rect: CGRect) -> Bool {
        let room = Self.room(cardWidth)
        return tops[page] + height(page) >= rect.minY && tops[page] - room <= rect.maxY
    }

    /// A card now near what is in sight that has none yet, the nearest first: the narrower column
    /// after letting go of the W────S edge holds more of them.
    private var missing: Int? {
        guard started, count > 0, tops.count == count else { return nil }
        let near = near
        return (0..<count).filter { cards[$0] == nil && reaches($0, near) }.min { distance($0) < distance($1) }
    }

    /// Makes the card for `page`, at the current width.
    @discardableResult private func make(_ page: Int) -> Card {
        let room = Self.room(cardWidth)
        let card = Card(model: model, page: page)
        card.column = self
        card.still.reported = { [weak self, weak card] height in
            guard let self, let card, !card.live else { return }
            self.reported(page, card, height)
        }
        cards[page] = card
        dress(card, page)
        card.laidAt = cardWidth
        card.frame = NSRect(x: 0, y: tops[page] - room, width: cardWidth, height: height(page) + room)
        stack.addSubview(card)
        return card
    }

    /// Makes the cards near what is in sight and lets go of those far from it.
    private func fill() {
        guard started, count > 0, tops.count == count, !deferring || stale.isEmpty else { return }
        let seen = contentView.bounds
        let near = near
        let far = seen.insetBy(dx: 0, dy: -seen.height * 2.5)
        var made = false
        for page in 0..<count {
            if reaches(page, near) {
                if cards[page] == nil {
                    make(page)
                    made = true
                }
            } else if !reaches(page, far), let card = cards[page], dragSession?.sourcePage != page {
                card.removeFromSuperview()
                cards[page] = nil
            }
        }
        if made { place() }
    }

    // MARK: Below the fold

    /// Laid out further down than is in sight (`belowFold`): the slides end above it.
    /// AppKit already applies `contentInsets` to the scroller region, so `scrollerInsets` must
    /// stay zero or the vertical/horizontal scrollers shrink twice by `below` into the slide content.
    private func keepAboveFold() {
        let below = (frame.height * fold / (1 + fold)).rounded()
        guard contentInsets.bottom != below else { return }
        contentInsets = NSEdgeInsets(top: 0, left: 0, bottom: below, right: 0)
        scrollerInsets = NSEdgeInsets()
    }

    // MARK: Pinch to zoom, as in Word

    package override func magnify(with event: NSEvent) {
        let next = min(3, max(0.3, zoom * (1 + event.magnification)))
        UserDefaults.standard.set(next, forKey: "CANSlidesZoom")
    }
}
