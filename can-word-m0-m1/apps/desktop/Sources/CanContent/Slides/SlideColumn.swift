import AppKit
import SwiftUI

/// The slides one under another, each as wide as the pane allows (and the zoom says).
struct SlideList: View {
    static func fit(_ width: CGFloat) -> CGFloat { min(1040, max(240, width - 40)) }

    @Bindable var model: DemoWorkspace
    @Environment(\.belowFold) private var fold
    /// The slides' size: 1 fits the pane's width.
    @AppStorage("CANSlidesZoom") private var zoom = 1.0

    var body: some View {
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
@MainActor final class SlideColumn: NSScrollView {
    struct Picked: Equatable { var page: Int; var document: UUID; var lines: Set<Int> }
    fileprivate struct Inputs: Equatable { var active: Bool; var picked: Set<Int>; var document: UUID }

    final class Stack: NSView { override var isFlipped: Bool { true } }

    final class Card: NSHostingView<AnyView> {
        fileprivate var inputs: Inputs?
        /// The card width it was last laid out at.
        var laidAt: CGFloat = 0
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
    var deferring = false
    /// Cards not yet laid out at the current width, those in sight first.
    private var stale: [Int] = []
    var settled: Bool { stale.isEmpty }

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
        card.rootView = Self.root(model: model, page: page, document: now.document, active: now.active, picked: now.picked) { [weak self, weak card] height in
            guard let self, let card else { return }
            self.reported(page, card, height)
        }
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

    override func setFrameSize(_ size: NSSize) {
        let wider = size.width != frame.width
        super.setFrameSize(size)
        keepAboveFold()
        if wider && started { widthChanged() }
    }

    private func widthChanged() {
        let width = wanted
        guard width != cardWidth else { return }
        cardWidth = width
        if deferring {
            stale = cards.keys.sorted { distance($0) < distance($1) }
            place()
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
    func settleSome(within budget: Double) {
        let start = CACurrentMediaTime()
        var longest = 0.0
        while let page = stale.first {
            let t = CACurrentMediaTime()
            stale.removeFirst()
            if let card = cards[page] { lay(card) }
            place()
            let now = CACurrentMediaTime()
            longest = max(longest, (now - t) * 1000)
            // Another card only if one as slow as the slowest so far still fits.
            if (now - start) * 1000 + longest > budget { break }
        }
        if stale.isEmpty { fill() }
    }

    /// The card at the current width, measured and drawn.
    private func lay(_ card: Card) {
        let t0 = CACurrentMediaTime()
        var f = card.frame
        f.size.width = cardWidth
        card.frame = f
        card.laidAt = cardWidth
        card.layoutSubtreeIfNeeded()
        let t1 = CACurrentMediaTime()
        card.displayIfNeeded()
        let t2 = CACurrentMediaTime()
        if let report = Self.timing {
            CATransaction.flush()
            report(String(format: "card layout %.1f display %.1f commit %.1f", (t1 - t0) * 1000, (t2 - t1) * 1000, (CACurrentMediaTime() - t2) * 1000))
        }
    }

    /// For measuring: told what laying out each card took.
    static var timing: ((String) -> Void)?

    private func reported(_ page: Int, _ card: Card, _ height: CGFloat) {
        guard heights.indices.contains(page) else { return }
        let width = card.frame.width
        guard heights[page] != height || measured[page] != width else { return }
        heights[page] = height
        measured[page] = width
        needsPlace = true
        needsLayout = true
    }

    private var needsPlace = false

    override func layout() {
        super.layout()
        if needsPlace { place() }
    }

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

    @objc private func scrolled() { fill() }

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
                    let card = Card(rootView: AnyView(EmptyView()))
                    card.sizingOptions = []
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

    override func magnify(with event: NSEvent) {
        let next = min(3, max(0.3, zoom * (1 + event.magnification)))
        UserDefaults.standard.set(next, forKey: "CANSlidesZoom")
    }
}
