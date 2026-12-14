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
        column.update(count: max(1, model.slides.pages.count), active: model.activeSlide, document: model.document,
                      picked: picked, fold: fold, zoom: zoom)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView: SlideColumn, context: Context) -> CGSize? {
        CGSize(width: proposal.width ?? 400, height: proposal.height ?? 400)
    }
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
        override func mouseDown(with event: NSEvent) { again(event) }
        override func rightMouseDown(with event: NSEvent) { again(event) }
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

    static let top: CGFloat = 44, gap: CGFloat = 48, bottom: CGFloat = 20, side: CGFloat = 20
    /// Room above a card for the bar of its picked objects, which belongs to the card.
    static let barRoom: CGFloat = 40

    private let model: DemoWorkspace
    private let stack = Stack()
    private var cards: [Int: Card] = [:]
    /// Each card's height (without the room above it), and the card width it was measured at.
    private var heights: [CGFloat] = [], measured: [CGFloat] = []
    private var tops: [CGFloat] = []
    private var count = 0, active = 0
    private var document = UUID()
    private var picked: Picked?
    private var fold: CGFloat = 0
    private var zoom = 1.0
    private(set) var cardWidth: CGFloat = 0
    /// Laid out once, after `update` gives the first values.
    private var started = false

    /// After a drag of the edge: a new width lays the cards out only when `settleSome` says.
    package var deferring = false
    /// Cards not yet laid out at the current width, those in sight first.
    private var stale: [Int] = []
    /// Views of cards laid out at the new width, still to be drawn: one or a few a frame.
    private var unbaked: [Baked] = []
    package var settled: Bool { stale.isEmpty && unbaked.isEmpty }

    init(model: DemoWorkspace) {
        self.model = model
        super.init(frame: NSRect(x: 0, y: 0, width: 400, height: 400))
        drawsBackground = false
        contentView.drawsBackground = false
        hasVerticalScroller = true
        autohidesScrollers = true
        automaticallyAdjustsContentInsets = false
        documentView = stack
        contentView.postsBoundsChangedNotifications = true
        NotificationCenter.default.addObserver(self, selector: #selector(scrolled), name: NSView.boundsDidChangeNotification, object: contentView)
    }

    required init?(coder: NSCoder) { fatalError() }

    // MARK: Values from SwiftUI

    func update(count: Int, active: Int, document: UUID, picked: Picked?, fold: CGFloat, zoom: Double) {
        let follow = started && active != self.active
        let opened = started && document != self.document
        let changedCount = count != self.count
        self.active = active
        self.document = document
        self.picked = picked
        if fold != self.fold { self.fold = fold; keepAboveFold() }
        if changedCount {
            self.count = count
            heights = Array(heights.prefix(count)) + Array(repeating: 0, count: max(0, count - heights.count))
            measured = Array(measured.prefix(count)) + Array(repeating: 0, count: max(0, count - measured.count))
            for (page, card) in cards where page >= count { card.removeFromSuperview(); cards[page] = nil }
        }
        started = true
        if zoom != self.zoom { self.zoom = zoom; widthChanged() }
        else if cardWidth == 0 { widthChanged() }
        for (page, card) in cards { dress(card, page) }
        place()
        fill()
        if opened { scroll(to: active) }
        else if follow {
            // Follow the Word caret, not a click on a slide that is already in view.
            if model.selectionFromSlides { model.selectionFromSlides = false } else { scroll(to: active) }
        }
    }

    private func inputs(_ page: Int) -> Inputs {
        Inputs(active: page == active,
               picked: picked.map { $0.page == page && $0.document == document ? $0.lines : [] } ?? [],
               document: document)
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

    func root(_ card: Card) -> AnyView {
        let now = card.inputs ?? inputs(card.page)
        return Self.root(model: model, page: card.page, document: now.document, active: now.active, picked: now.picked) { [weak self, weak card] height in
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
        guard !holding else { return }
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
        guard let card = dwelling, !holding, !card.live, card.pointed else { return }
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
    /// picked, or words on it being written.
    func rest(_ card: Card) {
        guard card.live, !inUse(card) else { return }
        card.host?.isHidden = true
        card.still.isHidden = false
        reported(card.page, card, card.still.height(card.bounds.width))
    }

    private func inUse(_ card: Card) -> Bool {
        if card.inputs?.picked.isEmpty == false { return true }
        if let editing = model.slideEditing, editing.page == card.page { return true }
        if let host = card.host, let responder = window?.firstResponder as? NSView, responder.isDescendant(of: host) { return true }
        return card.pointed
    }

    /// The card that edits, told its height (without the room above it).
    static func root(model: DemoWorkspace, page: Int, document: UUID, active: Bool, picked: Set<Int>,
                     height: @escaping (CGFloat) -> Void) -> AnyView {
        AnyView(
            SlideCard(model: model, page: page, document: document, active: active, picked: picked)
                .fixedSize(horizontal: false, vertical: true)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height($0) }
                .padding(.top, barRoom)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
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

    private func widthChanged() {
        let width = wanted
        guard width != cardWidth else { return }
        cardWidth = width
        for (_, card) in cards { rest(card) }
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
        var longestLay = 0.0, longestBake = 0.0
        while true {
            let t = CACurrentMediaTime()
            if !unbaked.isEmpty {
                let view = unbaked.removeFirst()
                view.bake()
                longestBake = max(longestBake, (CACurrentMediaTime() - t) * 1000)
                Self.timing?(String(format: "  bake %@ %.0fx%.0f %.1f", "\(type(of: view))", view.bounds.width, view.bounds.height, (CACurrentMediaTime() - t) * 1000))
            } else if let page = stale.first {
                stale.removeFirst()
                if let card = cards[page] { lay(card, later: true) }
                place()
                longestLay = max(longestLay, (CACurrentMediaTime() - t) * 1000)
            } else { break }
            let used = (CACurrentMediaTime() - start) * 1000
            let next = unbaked.isEmpty ? longestLay : max(longestBake, 0.5)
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

    /// A card's height at the current width: as measured, or guessed from another width (the slide
    /// scales with the width; the notes are as tall as their words wrap).
    private func height(_ page: Int) -> CGFloat {
        let slide = cardWidth * 9 / 16
        guard heights.indices.contains(page), measured[page] > 0 else { return slide + 48 }
        if measured[page] == cardWidth { return heights[page] }
        let notes = max(0, heights[page] - measured[page] * 9 / 16)
        return slide + notes * measured[page] / max(1, cardWidth)
    }

    /// Every card where it goes, the one at the top of what is in sight kept where it is seen.
    private func place() {
        needsPlace = false
        guard count > 0 else { return }
        let seen = contentView.bounds
        var anchor: (page: Int, at: CGFloat)?
        if tops.count == count, let first = (0..<count).first(where: { tops[$0] + height($0) > seen.minY }) {
            anchor = (first, tops[first] - seen.minY)
        }
        var y = Self.top
        tops = []
        tops.reserveCapacity(count)
        for page in 0..<count {
            tops.append(y)
            y += height(page) + Self.gap
        }
        let docWidth = max(frame.width, cardWidth + Self.side * 2)
        let docHeight = y - Self.gap + Self.bottom
        let x = ((docWidth - cardWidth) / 2).rounded()
        if stack.frame.size != NSSize(width: docWidth, height: docHeight) {
            stack.setFrameSize(NSSize(width: docWidth, height: docHeight))
        }
        hasHorizontalScroller = docWidth > frame.width + 1
        for (page, card) in cards {
            // A card not laid out at the new width yet keeps its width (`deferring`).
            let frame = NSRect(x: x, y: tops[page] - Self.barRoom, width: card.laidAt > 0 ? card.laidAt : cardWidth,
                               height: height(page) + Self.barRoom)
            if card.frame != frame { card.frame = frame }
        }
        if let anchor {
            let y = tops[anchor.page] - anchor.at
            if abs(y - seen.minY) > 0.5 { scrollTo(y) }
        }
    }

    private func scrollTo(_ y: CGFloat) {
        let limit = max(0, stack.frame.height - contentView.bounds.height + contentInsets.bottom)
        contentView.scroll(to: NSPoint(x: contentView.bounds.minX, y: min(max(0, y), limit)))
        reflectScrolledClipView(contentView)
    }

    /// The slide `page` at the top of what is in sight.
    func scroll(to page: Int) {
        guard tops.indices.contains(page) else { return }
        scrollTo(tops[page] - Self.barRoom)
        fill()
    }

    // MARK: Cards near what is in sight

    @objc private func scrolled() {
        fill()
        // The card that comes under a pointer that did not move.
        for (_, card) in cards where !card.live && card.pointed { hover(card) }
    }

    /// Makes the cards near what is in sight and lets go of those far from it.
    private func fill() {
        guard started, count > 0, tops.count == count, !deferring || stale.isEmpty else { return }
        let seen = contentView.bounds
        let near = seen.insetBy(dx: 0, dy: -seen.height * 0.5)
        let far = seen.insetBy(dx: 0, dy: -seen.height * 2.5)
        var made = false
        for page in 0..<count {
            let top = tops[page] - Self.barRoom, bottom = tops[page] + height(page)
            if bottom >= near.minY && top <= near.maxY {
                if cards[page] == nil {
                    let card = Card(model: model, page: page)
                    card.column = self
                    card.still.reported = { [weak self, weak card] height in
                        guard let self, let card, !card.live else { return }
                        self.reported(page, card, height)
                    }
                    cards[page] = card
                    dress(card, page)
                    card.laidAt = cardWidth
                    card.frame = NSRect(x: 0, y: top, width: cardWidth, height: height(page) + Self.barRoom)
                    stack.addSubview(card)
                    made = true
                }
            } else if (bottom < far.minY || top > far.maxY), let card = cards[page] {
                card.removeFromSuperview()
                cards[page] = nil
            }
        }
        if made { place() }
    }

    // MARK: Below the fold

    /// Laid out further down than is in sight (`belowFold`): the slides end above it.
    private func keepAboveFold() {
        let below = (frame.height * fold / (1 + fold)).rounded()
        guard contentInsets.bottom != below else { return }
        contentInsets = NSEdgeInsets(top: 0, left: 0, bottom: below, right: 0)
        scrollerInsets = NSEdgeInsets(top: 0, left: 0, bottom: below, right: 0)
    }

    // MARK: Pinch to zoom, as in Word

    package override func magnify(with event: NSEvent) {
        let next = min(3, max(0.3, zoom * (1 + event.magnification)))
        UserDefaults.standard.set(next, forKey: "CANSlidesZoom")
    }
}
