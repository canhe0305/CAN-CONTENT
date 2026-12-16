import AppKit
import Observation
import SwiftUI
import CanContentKit
import CanContentCore

/// A slide card at rest, laid out and drawn by AppKit: the slide's objects where `SlideCard` puts
/// them, its words drawn by the same `SlideWords`, its notes by the same `NotesView`. A new width
/// moves and scales a handful of views, where SwiftUI laid the whole card out again; the column
/// shows this until the pointer comes onto the card, then the card that edits (`SlideColumn`).
@MainActor final class StillCard: NSView {
    let model: DemoWorkspace
    let page: Int
    /// Told the card's height (without the room above it) when it changes.
    var reported: (CGFloat) -> Void = { _ in }

    private let face = Face()
    private let over = Over()
    private let notes = NotesView()
    private var objects: [NSView] = []
    private var content: Content?

    var active = false { didSet { if active != oldValue { over.needsDisplay = true } } }
    private var dropping = false { didSet { if dropping != oldValue { over.needsDisplay = true } } }

    override var isFlipped: Bool { true }

    init(model: DemoWorkspace, page: Int) {
        self.model = model
        self.page = page
        super.init(frame: .zero)
        face.wantsLayer = true
        face.layer?.masksToBounds = true
        addSubview(face)
        // The notes over the slide's outline, as the card that edits draws them.
        addSubview(over)
        addSubview(notes)
        notes.interactive = false
        over.card = self
        registerForDraggedTypes([.fileURL])
        refresh()
        Self.quiet(self)
    }

    /// Drawn again only when a view says so. By default AppKit draws a layer again whenever the
    /// view is moved or its card resized, at the end of the frame and outside its budget, even what
    /// is already drawn; every view here marks itself when what it shows or its size changes.
    static func quiet(_ view: NSView) {
        view.layerContentsRedrawPolicy = .never
        for sub in view.subviews { quiet(sub) }
    }

    required init?(coder: NSCoder) { fatalError() }

    // MARK: What is drawn

    /// What the card shows, read from the model; compared to draw again only when it changes.
    private struct Content: Equatable {
        var blocks: [SlideBlock]
        var rects: [CGRect]
        var images: [ObjectIdentifier?]
        var backdrop: Int
        var look: SlideTheme
        var lines: [NoteLine]
        var prompt: Bool, canWrite: Bool, canEdit: Bool
        var ownNotes: Bool, hasWordNotes: Bool
        var theme: String
    }

    /// Reads the slide from the model, and reads it again whenever what it read changes.
    func refresh() {
        let next = withObservationTracking { read() } onChange: { [weak self] in
            DispatchQueue.main.async { self?.refresh() }
        }
        guard next.0 != content else { return }
        content = next.0
        build(next.0, next.1)
    }

    private func read() -> (Content, [NSImage?]) {
        let blocks = model.slides.fields(page)
        let backdrop = blocks.last(where: \.background)?.shape?.fill
        let layered = blocks.enumerated().filter { !$0.element.background }
            .sorted { ($0.element.layer, $0.offset) < ($1.element.layer, $1.offset) }.map(\.element)
        let images = layered.map { b in b.role == "image" && b.shape == nil ? b.imagePath.flatMap { model.media.image($0) } : nil }
        let look = model.slides.look
        return (Content(blocks: layered, rects: layered.map { model.drawnRect($0) }, images: images.map { $0.map(ObjectIdentifier.init) },
                        backdrop: backdrop ?? look.bg, look: look, lines: NoteLine.lines(model, page),
                        prompt: model.canWrite, canWrite: model.canWrite, canEdit: model.canEdit,
                        ownNotes: model.slides.ownNotes(page), hasWordNotes: model.slides.hasWordNotes(page),
                        theme: ThemeStore.shared.theme.id), images)
    }

    private func build(_ c: Content, _ images: [NSImage?]) {
        objects.forEach { $0.removeFromSuperview() }
        objects = []
        face.layer?.backgroundColor = slideColor(c.backdrop).cgColor
        for (k, b) in c.blocks.enumerated() {
            let view: NSView
            if b.shape != nil {
                view = ShapeView(b)
            } else if b.role == "image" {
                view = PictureView(images[k])
            } else if b.role == "table" {
                view = TableView(b)
            } else {
                view = WordsView(b, look: c.look)
            }
            face.addSubview(view)
            Self.quiet(view)
            objects.append(view)
        }
        notes.set(lines: c.lines, prompt: c.prompt, canWrite: c.canWrite, canEdit: c.canEdit, ownNotes: c.ownNotes, hasWordNotes: c.hasWordNotes)
        laidAt = nil
        needsLayout = true
        over.needsDisplay = true
        report()
    }

    // MARK: Layout

    /// The height of the card at `width`, without the room above it.
    func height(_ width: CGFloat) -> CGFloat {
        px(slideHeight(width)) + notes.height(width)
    }

    private func slideHeight(_ width: CGFloat) -> CGFloat { width * 9 / 16 }

    private var laidAt: CGFloat?
    private var lastReported: CGFloat?

    private func report() {
        guard bounds.width > 0 else { return }
        let h = height(bounds.width)
        guard h != lastReported else { return }
        lastReported = h
        reported(h)
    }

    override func setFrameSize(_ size: NSSize) {
        let wider = size.width != frame.width
        super.setFrameSize(size)
        if wider { needsLayout = true; report() }
    }

    /// Pixel-aligned, as SwiftUI places views.
    private func px(_ v: CGFloat) -> CGFloat {
        let s = window?.backingScaleFactor ?? 2
        return (v * s).rounded() / s
    }

    /// The words this card's text blocks show at a card `width` wide, to be made ahead.
    func wordsAhead(_ width: CGFloat) -> [WordsAhead.Job] {
        guard let c = content, width > 0 else { return [] }
        let scale = width / 960
        return zip(c.blocks, c.rects).compactMap { b, r in
            b.length > 0 && b.shape == nil && b.role != "image" && b.role != "table" ? WordsAhead.Job(block: b, look: c.look, scale: scale, boxPoints: r.width) : nil
        }
    }

    override func layout() {
        super.layout()
        let width = bounds.width
        guard width > 0, let c = content, laidAt != width else { return }
        laidAt = width
        let top = SlideColumn.room(width)
        // Drawn with its edges on the pixels, as SwiftUI draws it.
        let slide = CGRect(x: 0, y: top, width: width, height: px(top + slideHeight(width)) - top)
        face.frame = slide
        over.frame = slide.insetBy(dx: -2, dy: -2)
        let notesTop = slide.maxY
        let notesFrame = CGRect(x: 0, y: notesTop, width: width, height: notes.height(width))
        if notes.frame != notesFrame {
            notes.frame = notesFrame
            if window != nil { notes.bake() }
        }
        let scale = width / 960
        for (k, view) in objects.enumerated() where c.rects.indices.contains(k) {
            // Placed where SwiftUI places it: worked out exactly, then put on the pixels once.
            let r = CGRect(x: c.rects[k].minX * scale, y: c.rects[k].minY * scale, width: c.rects[k].width * scale, height: c.rects[k].height * scale)
            view.frame = CGRect(x: px(r.minX), y: px(r.minY), width: px(r.maxX) - px(r.minX), height: px(r.maxY) - px(r.minY))
            (view as? Scaled)?.lay(scale: scale, in: r, px: px)
        }
        over.needsDisplay = true
    }

    // MARK: Pictures dropped on the slide, as on the card that edits

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        guard model.canWrite, files(sender) != nil, face.frame.contains(convert(sender.draggingLocation, from: nil)) else { return [] }
        dropping = true
        return .copy
    }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        let inside = face.frame.contains(convert(sender.draggingLocation, from: nil))
        dropping = inside && model.canWrite && files(sender) != nil
        return dropping ? .copy : []
    }

    override func draggingExited(_ sender: NSDraggingInfo?) { dropping = false }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        dropping = false
        guard model.canWrite, let urls = files(sender), !model.slides.pages.isEmpty else { return false }
        let at = face.convert(sender.draggingLocation, from: nil)
        let k = 960 / max(1, face.bounds.width)
        model.dropImages(urls, page: page, at: CGPoint(x: at.x * k, y: at.y * k))
        return true
    }

    private func files(_ sender: NSDraggingInfo) -> [URL]? {
        let urls = sender.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL]
        return urls.flatMap { $0.isEmpty ? nil : $0 }
    }

    // MARK: Parts

    final class Face: NSView {
        override var isFlipped: Bool { true }
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
    }

    /// Above the slide: its number and, for the current slide or a drop, its outline.
    final class Over: Baked {
        weak var card: StillCard?
        override var isFlipped: Bool { true }
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
        override func draw(_ dirtyRect: NSRect) {
            guard let card else { return }
            let slide = bounds.insetBy(dx: 2, dy: 2)
            let number = NSAttributedString(string: String(format: "%02d", card.page + 1), attributes: [
                .font: NSFont.monospacedSystemFont(ofSize: 10, weight: .regular),
                .foregroundColor: ThemeStore.shared.palette.mutedNS,
            ])
            let size = number.size()
            let w = (size.width * 2).rounded(.up) / 2, h = (size.height * 2).rounded(.up) / 2
            number.draw(at: NSPoint(x: slide.maxX - 10 - w, y: slide.maxY - 10 - h))
            let accent = ThemeStore.shared.palette.accentNS
            if card.dropping || card.active {
                let line = card.dropping ? 2.0 : 1.0
                (card.dropping ? accent : accent.withAlphaComponent(0.55)).setStroke()
                let path = NSBezierPath(rect: slide)
                path.lineWidth = line
                path.stroke()
            }
        }
    }
}

/// A view on the still slide laid out by the slide's scale.
@MainActor protocol Scaled {
    /// `box`: where the object is on the slide, exactly; its own frame is that put on the pixels.
    func lay(scale: CGFloat, in box: CGRect, px: (CGFloat) -> CGFloat)
}

/// A rectangle given exactly on the slide, put on the pixels there and given in `box`'s view.
@MainActor private func local(_ r: CGRect, in box: CGRect, _ px: (CGFloat) -> CGFloat) -> CGRect {
    CGRect(x: px(r.minX) - px(box.minX), y: px(r.minY) - px(box.minY), width: px(r.maxX) - px(r.minX), height: px(r.maxY) - px(r.minY))
}

extension NoteLine {
    /// The notes of slide `page`, as both cards show them.
    @MainActor static func lines(_ model: DemoWorkspace, _ page: Int) -> [NoteLine] {
        let own = model.slides.ownNotes(page)
        var lines: [NoteLine] = []
        if !own {
            for b in model.slides.fields(page).filter(\.condensed) {
                let text = b.full.map(\.text).joined()
                guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
                let tag = b.rewritten ? "原文" : "其餘"
                lines.append(NoteLine(tag: tag, text: text, sentences: DemoWorkspace.splitSentences(text), line: b.line, help: "編輯這段（改的是論文原文，空行可拆段）"))
            }
        }
        for b in model.slides.notes(page) {
            if b.only {
                lines.append(NoteLine(tag: "提示", text: DemoWorkspace.commentText(b.text), sentences: nil, line: b.line, help: "編輯提示"))
            } else if !own {
                let text = b.runs.map(\.text).joined()
                lines.append(NoteLine(tag: "只在 Word", text: text, sentences: DemoWorkspace.splitSentences(text), line: b.line, help: "編輯這段（改的是論文原文，空行可拆段）"))
            }
        }
        return lines
    }
}

// MARK: The objects

/// A text object: its bullet or number, and its words, as `SlideCard.object` lays them out.
private final class WordsView: Baked, Scaled {
    let block: SlideBlock
    let look: SlideTheme
    private let words = SlideWords()
    private var mark: NSAttributedString?
    private var markRect = CGRect.zero
    private var placeholder: NSAttributedString?
    private var placeholderRect = CGRect.zero
    private var shownPoints: CGFloat?

    override var isFlipped: Bool { true }

    init(_ block: SlideBlock, look: SlideTheme) {
        self.block = block
        self.look = look
        super.init(frame: .zero)
        if block.length > 0 { addSubview(words) }
    }
    required init?(coder: NSCoder) { fatalError() }

    func lay(scale: CGFloat, in box: CGRect, px: (CGFloat) -> CGFloat) {
        let b = block
        let plan = WordsPlan(b, look: look, scale: scale, boxPoints: (box.width / max(0.01, scale) * 100).rounded() / 100)
        let font = plan.font
        let marked = plan.mark
        mark = marked?.text
        let x = plan.indent
        let top = 3 * scale
        let width = plan.width
        if b.length > 0 {
            let points = plan.points
            if shownPoints != points {
                shownPoints = points
                let key = WordsAhead.Key(spans: b.runs, points: points, heading: b.bold, look: look, align: b.align, wide: plan.wrap)
                if let ready = WordsAhead.shared.take(key) { words.take(ready) }
                else { words.text = slideWords(b.runs, points: points, heading: b.bold, look: look, align: b.align) }
            }
            words.scale = scale
            words.wrap = plan.wrap
            let h = words.height(width)
            // Lined up on the first baseline, as the card that edits lines them up.
            let own = words.firstBaseline(), its = marked.map { max(own, $0.baseline) } ?? own
            words.frame = local(CGRect(x: box.minX + x, y: box.minY + top + its - own, width: width, height: h), in: box, px)
            words.frame.size.height = h
            if let m = mark { markRect = local(CGRect(origin: CGPoint(x: box.minX, y: box.minY + top + its - (marked?.baseline ?? 0)), size: m.size()), in: box, px) }
            placeholder = nil
        } else {
            let p = NSAttributedString(string: b.bold ? "輸入標題" : "輸入正文", attributes: [.font: font, .foregroundColor: NSColor.textColor.withAlphaComponent(0.75)])
            placeholder = p
            placeholderRect = local(CGRect(x: box.minX + x, y: box.minY + top, width: width, height: p.size().height), in: box, px)
            if let m = mark { markRect = local(CGRect(origin: CGPoint(x: box.minX, y: box.minY + top), size: m.size()), in: box, px) }
        }
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        mark?.draw(at: markRect.origin)
        placeholder?.draw(with: placeholderRect, options: [.usesLineFragmentOrigin, .usesFontLeading])
    }
}

/// A coloured shape, drawn as `ShapeArt` draws it.
private final class ShapeView: Baked, Scaled {
    let shape: SlideShape
    let flatH: Bool, flatV: Bool
    private var scale: CGFloat = 1

    override var isFlipped: Bool { true }

    init(_ block: SlideBlock) {
        shape = block.shape ?? SlideShape(fill: 0xFFFFFF)
        flatH = block.height < 6
        flatV = block.width < 6
        super.init(frame: .zero)
        clipsToBounds = true
        alphaValue = CGFloat(min(100, max(1, shape.alpha))) / 100
    }
    required init?(coder: NSCoder) { fatalError() }

    func lay(scale: CGFloat, in box: CGRect, px: (CGFloat) -> CGFloat) {
        self.scale = scale
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        let size = bounds.size
        let fill = slideColor(shape.fill)
        if shape.line {
            var a = CGPoint(x: 0, y: shape.flip ? size.height : 0)
            var b = CGPoint(x: size.width, y: shape.flip ? 0 : size.height)
            if flatH { (a.y, b.y) = (size.height / 2, size.height / 2) }
            if flatV { (a.x, b.x) = (size.width / 2, size.width / 2) }
            let width = max(0.5, CGFloat(max(1, shape.weight)) * scale)
            fill.set()
            if shape.arrow {
                let (tip, from) = shape.back ? (a, b) : (b, a)
                let dx = tip.x - from.x, dy = tip.y - from.y, len = max(0.001, hypot(dx, dy))
                let ux = dx / len, uy = dy / len
                let head = min(len * 0.6, max(6 * scale, width * 3.2))
                let base = CGPoint(x: tip.x - ux * head, y: tip.y - uy * head)
                let shaft = NSBezierPath(); shaft.move(to: from); shaft.line(to: base)
                shaft.lineWidth = width
                shaft.stroke()
                let tri = NSBezierPath()
                tri.move(to: tip)
                tri.line(to: CGPoint(x: base.x - uy * head * 0.55, y: base.y + ux * head * 0.55))
                tri.line(to: CGPoint(x: base.x + uy * head * 0.55, y: base.y - ux * head * 0.55))
                tri.close()
                tri.fill()
            } else {
                let line = NSBezierPath(); line.move(to: a); line.line(to: b)
                line.lineWidth = width
                line.lineCapStyle = .round
                line.stroke()
            }
            return
        }
        let rect = CGRect(origin: .zero, size: size)
        let border = shape.stroke.map { _ in CGFloat(max(1, shape.weight)) * scale } ?? 0
        let inner = rect.insetBy(dx: border / 2, dy: border / 2)
        // SwiftUI's own paths, so the corners are the same curves.
        let path: Path = shape.ellipse ? Path(ellipseIn: inner)
            : shape.round ? Path(roundedRect: inner, cornerRadius: min(inner.width, inner.height) * 0.16)
            : Path(inner)
        guard let g = NSGraphicsContext.current?.cgContext else { return }
        g.addPath(path.cgPath)
        g.setFillColor(fill.cgColor)
        g.fillPath()
        if let stroke = shape.stroke {
            g.addPath(path.cgPath)
            g.setStrokeColor(slideColor(stroke).cgColor)
            g.setLineWidth(border)
            g.strokePath()
        }
    }
}

/// A picture stretched to its box, or the sign that it did not load.
private final class PictureView: Baked, Scaled {
    let image: NSImage?
    /// The box exactly, in this view (whose frame is on the pixels).
    private var exact = CGRect.zero
    override var isFlipped: Bool { true }

    init(_ image: NSImage?) {
        self.image = image
        super.init(frame: .zero)
    }
    required init?(coder: NSCoder) { fatalError() }

    func lay(scale: CGFloat, in box: CGRect, px: (CGFloat) -> CGFloat) {
        exact = CGRect(x: 0, y: 0, width: px(box.maxX) - px(box.minX), height: px(box.maxY) - px(box.minY))
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        if let image {
            NSGraphicsContext.current?.imageInterpolation = .medium
            image.draw(in: exact, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
            return
        }
        NSColor(ThemeStore.shared.palette.ground).setFill()
        bounds.fill()
        let label = NSAttributedString(string: "圖片未載入", attributes: [.font: NSFont.systemFont(ofSize: NSFont.systemFontSize), .foregroundColor: ThemeStore.shared.palette.mutedNS])
        let s = label.size()
        label.draw(at: NSPoint(x: (bounds.width - s.width) / 2, y: (bounds.height - s.height) / 2))
    }
}

/// A table, cell by cell as `SlideTable` lays it out.
private final class TableView: Baked, Scaled {
    let block: SlideBlock
    private var cells: [[SlideWords]] = []
    private var boxes: [(CGRect, Bool)] = []
    override var isFlipped: Bool { true }

    init(_ block: SlideBlock) {
        self.block = block
        super.init(frame: .zero)
        let cols = max(1, block.cells.map(\.count).max() ?? 1)
        for row in block.cells {
            var made: [SlideWords] = []
            for _ in 0..<cols {
                let w = SlideWords()
                made.append(w)
                addSubview(w)
            }
            cells.append(made)
        }
    }
    required init?(coder: NSCoder) { fatalError() }

    private var size: CGFloat = 0

    func lay(scale: CGFloat, in box: CGRect, px: (CGFloat) -> CGFloat) {
        let cols = max(1, block.cells.map(\.count).max() ?? 1)
        // In slide points, scaled: as `SlideTable` lays it out.
        let size = SlideTable.points(block)
        let boxPoints = box.width / max(0.01, scale)
        let wrap = SlideTable.wrap(block, boxPoints)
        let rows = SlideTable.rows(block, boxPoints)
        if size != self.size {
            self.size = size
            for (r, row) in block.cells.enumerated() {
                for c in 0..<cols {
                    let text = NSMutableAttributedString(attributedString: richSlideText(c < row.count ? row[c] : [], size: size, heading: false, look: .plain, scale: 1))
                    let paragraph = NSMutableParagraphStyle()
                    paragraph.alignment = slideAlignment(nil)
                    text.addAttribute(.paragraphStyle, value: paragraph, range: NSRange(location: 0, length: text.length))
                    cells[r][c].text = text
                }
            }
        }
        boxes = []
        let colWidth = box.width / CGFloat(cols)
        // Down the slide, in slide points.
        var y: CGFloat = 0
        for (r, row) in cells.enumerated() {
            for (c, words) in row.enumerated() {
                let x0 = CGFloat(c) * colWidth
                let inner = max(1, colWidth - 10 * scale)
                words.scale = scale
                words.wrap = wrap
                let h = words.height(inner)
                var f = local(CGRect(x: box.minX + x0 + 5 * scale, y: box.minY + (y + 3) * scale, width: inner, height: h), in: box, px)
                f.size.height = h
                words.frame = f
                let cell = h + 6 * scale
                boxes.append((local(CGRect(x: box.minX + x0, y: box.minY + y * scale, width: colWidth, height: cell), in: box, px), r == 0))
            }
            y += rows.indices.contains(r) ? rows[r] : 0
        }
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        for (box, head) in boxes {
            (head ? NSColor(srgbRed: 0.937, green: 0.937, blue: 0.937, alpha: 1) : NSColor.white).setFill()
            box.fill()
        }
        NSColor(srgbRed: 0.8, green: 0.8, blue: 0.8, alpha: 1).setStroke()
        for (box, _) in boxes {
            let path = NSBezierPath(rect: box)
            path.lineWidth = 0.5
            path.stroke()
        }
    }
}
