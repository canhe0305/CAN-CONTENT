import AppKit
import SwiftUI
import CanContentKit
import CanContentCore

/// One paragraph of a slide's speaker notes, as the notes show it.
struct NoteLine: Equatable {
    /// "全文", "提示" or "只在 Word".
    let tag: String
    let text: String
    /// The sentences, each of which can be put on the slide; nil: shown as one text (a prompt).
    let sentences: [String]?
    let line: Int
    let help: String
}

/// A slide's speaker notes, drawn by AppKit, where SwiftUI laid out a row and a button for every
/// sentence. Like the slide above them, they are one picture at every width, only larger or smaller
/// (the user's wish, 2026-12-14): laid out once at `reference`, drawn scaled, so letting go of the
/// W────S edge shows them as they were dragged, and nothing below them moves. Pointing
/// at a sentence offers to put it on the slide; the pencil edits the paragraph, the dots open its
/// menu, a double-click edits it too.
struct NotesArea: NSViewRepresentable {
    let lines: [NoteLine]
    /// "+ 講者提示" is offered.
    let prompt: Bool
    let canWrite: Bool
    let canEdit: Bool
    var ownNotes: Bool = false
    var hasWordNotes: Bool = false
    let actions: NotesView.Actions

    func makeNSView(context: Context) -> NotesView { NotesView() }

    func updateNSView(_ view: NotesView, context: Context) {
        view.actions = actions
        view.set(lines: lines, prompt: prompt, canWrite: canWrite, canEdit: canEdit, ownNotes: ownNotes, hasWordNotes: hasWordNotes)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView view: NotesView, context: Context) -> CGSize? {
        // Sync lines before measuring: SwiftUI may query sizeThatFits before updateNSView runs.
        view.set(lines: lines, prompt: prompt, canWrite: canWrite, canEdit: canEdit, ownNotes: ownNotes, hasWordNotes: hasWordNotes)
        let width = proposal.width.flatMap { $0.isFinite ? $0 : nil } ?? 400
        return CGSize(width: width, height: view.height(width))
    }
}

final class NotesView: Baked {
    struct Actions {
        var put: (String) -> Void = { _ in }
        var putFromLine: ((Int, String) -> Void)? = nil
        var edit: (Int) -> Void = { _ in }
        var menu: (Int) -> [(String, () -> Void)] = { _ in [] }
        var sentenceMenu: (Int, String) -> [(String, () -> Void)] = { _, _ in [] }
        var addPrompt: () -> Void = {}
        var toggleOwnNotes: () -> Void = {}
    }
    var actions = Actions()
    /// False on a card at rest: it is drawn only, and the card that edits answers the pointer.
    var interactive = true { didSet { updateTrackingAreas() } }

    /// The card width the notes are laid out at; at other widths they are scaled, words and all.
    static let reference: CGFloat = 560
    /// Shown points for each laid-out point.
    private var k: CGFloat { max(0.01, bounds.width / Self.reference) }

    private(set) var lines: [NoteLine] = []
    private var prompt = false, canWrite = false, canEdit = false
    private var ownNotes = false, hasWordNotes = false
    private var empty: Bool { lines.isEmpty }

    override var isFlipped: Bool { true }

    private var theme = ""

    func set(lines: [NoteLine], prompt: Bool, canWrite: Bool, canEdit: Bool, ownNotes: Bool = false, hasWordNotes: Bool = false) {
        let theme = ThemeStore.shared.theme.id
        guard lines != self.lines || prompt != self.prompt || canWrite != self.canWrite || canEdit != self.canEdit
                || ownNotes != self.ownNotes || hasWordNotes != self.hasWordNotes || theme != self.theme else { return }
        self.lines = lines
        self.prompt = prompt
        self.canWrite = canWrite
        self.canEdit = canEdit
        self.ownNotes = ownNotes
        self.hasWordNotes = hasWordNotes
        self.theme = theme
        // The words set once; a new width only wraps them again.
        let words = self.words
        paras = lines.map { line in (line.sentences ?? [line.text]).map { Para(NSAttributedString(string: $0, attributes: words)) } }
        heights = [:]
        laidFor = nil
        invalidateIntrinsicContentSize()
        needsDisplay = true
    }

    /// A paragraph's words, shaped once (CoreText keeps the shaping), wrapped at each width asked.
    final class Para {
        let setter: CTFramesetter
        private var wrapped: (width: CGFloat, height: CGFloat)?
        private var frame: (width: CGFloat, frame: CTFrame)?
        init(_ text: NSAttributedString) { setter = CTFramesetterCreateWithAttributedString(text) }

        /// Lines are broken once a width, for measuring and for drawing alike.
        private func made(_ width: CGFloat) -> CTFrame {
            if let frame, frame.width == width { return frame.frame }
            let made = CTFramesetterCreateFrame(setter, CFRange(), CGPath(rect: CGRect(x: 0, y: 0, width: max(1, width), height: Self.tall), transform: nil), nil)
            frame = (width, made)
            return made
        }
        private static let tall: CGFloat = 100_000

        func height(_ width: CGFloat) -> CGFloat {
            if let wrapped, wrapped.width == width { return wrapped.height }
            let h = ceil(Self.used(made(width)))
            wrapped = (width, h)
            return h
        }

        /// How far down the frame its last line reaches.
        private static func used(_ frame: CTFrame) -> CGFloat {
            let lines = CTFrameGetLines(frame) as! [CTLine]
            guard let last = lines.last else { return 0 }
            var origin = CGPoint.zero
            CTFrameGetLineOrigins(frame, CFRange(location: lines.count - 1, length: 1), &origin)
            var descent: CGFloat = 0, leading: CGFloat = 0
            _ = CTLineGetTypographicBounds(last, nil, &descent, &leading)
            return tall - origin.y + descent + leading
        }

        func draw(in rect: CGRect) {
            guard let g = NSGraphicsContext.current?.cgContext else { return }
            let made = made(rect.width)
            g.saveGState()
            g.textMatrix = .identity
            // CoreText draws upwards from the bottom of its 100 000 point tall frame.
            g.translateBy(x: rect.minX, y: rect.minY + Self.tall)
            g.scaleBy(x: 1, y: -1)
            CTFrameDraw(made, g)
            g.restoreGState()
        }
    }
    private var paras: [[Para]] = []

    // MARK: Fonts and colours, as the notes had them

    private static func mono(_ size: CGFloat, _ weight: NSFont.Weight) -> NSFont {
        ThemeStore.shared.palette.theme.mono ? .monospacedSystemFont(ofSize: size, weight: weight) : .systemFont(ofSize: size, weight: weight)
    }
    private var palette: Palette { ThemeStore.shared.palette }
    private var words: [NSAttributedString.Key: Any] {
        [.font: NSFont.systemFont(ofSize: 12), .foregroundColor: palette.inkNS.withAlphaComponent(0.75)]
    }
    private func tagWords(_ tag: String) -> NSAttributedString {
        NSAttributedString(string: tag, attributes: [.font: Self.mono(9, .medium), .foregroundColor: tag == "只在 Word" ? palette.mutedNS : palette.accentNS])
    }
    private var header: NSAttributedString {
        NSAttributedString(string: "講者備註", attributes: [.font: Self.mono(10, .medium), .kern: 0.6, .foregroundColor: palette.mutedNS])
    }
    private var link: NSAttributedString {
        NSAttributedString(string: "拆成文字框", attributes: [.font: Self.mono(10, .medium), .foregroundColor: palette.accentNS])
    }
    private var promptWords: NSAttributedString {
        NSAttributedString(string: "+ 講者提示", attributes: [.font: Self.mono(10.5, .regular), .foregroundColor: palette.mutedNS])
    }
    private var toggleOwnWords: NSAttributedString {
        let title = ownNotes ? "已隱藏論文備註 · 恢復" : "不用論文備註"
        return NSAttributedString(string: title, attributes: [.font: Self.mono(10, .medium), .foregroundColor: palette.mutedNS])
    }
    /// A symbol in a colour, drawn once into a bitmap: drawing a symbol draws its outlines again
    /// each time, and every note has two.
    @MainActor private static var symbols: [String: NSImage] = [:]
    private static func symbol(_ name: String, _ colour: NSColor) -> NSImage? {
        let key = "\(name) \(colour)"
        if let known = symbols[key] { return known }
        guard let vector = NSImage(systemSymbolName: name, accessibilityDescription: nil)?
            .withSymbolConfiguration(NSImage.SymbolConfiguration(pointSize: 13, weight: .regular)
                .applying(NSImage.SymbolConfiguration(paletteColors: [colour]))) else { return nil }
        let size = vector.size
        guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(ceil(size.width * 2)), pixelsHigh: Int(ceil(size.height * 2)),
                                         bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                         colorSpaceName: .calibratedRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return vector }
        rep.size = size
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
        vector.draw(in: CGRect(origin: .zero, size: size))
        NSGraphicsContext.restoreGraphicsState()
        let image = NSImage(size: size)
        image.addRepresentation(rep)
        if symbols.count > 64 { symbols = [:] }
        symbols[key] = image
        return image
    }

    // MARK: Layout

    private struct Placed {
        var tag: CGRect = .zero, tagText: CGRect = .zero
        var text: CGRect = .zero
        /// Each sentence's row, its words and its "put on the slide".
        var rows: [(row: CGRect, text: CGRect, link: CGRect)] = []
        var pencil: CGRect = .zero, dots: CGRect = .zero
        var whole: CGRect = .zero
    }
    private struct Layout {
        var header: CGRect?
        var lines: [Placed] = []
        var prompt: CGRect?
        var toggleOwn: CGRect?
        var height: CGFloat = 0
    }
    private var laid: Layout?
    private var laidFor: CGFloat?
    private var heights: [CGFloat: CGFloat] = [:]

    /// Sizes of the short labels (one line each), measured once.
    @MainActor private static var sizes: [NSAttributedString: CGSize] = [:]
    private static func size(_ s: NSAttributedString, _ width: CGFloat) -> CGSize {
        if width == .greatestFiniteMagnitude, let known = sizes[s] { return known }
        let measured = measure(s, width)
        if width == .greatestFiniteMagnitude { if sizes.count > 256 { sizes = [:] }; sizes[s] = measured }
        return measured
    }
    private static func measure(_ s: NSAttributedString, _ width: CGFloat) -> CGSize {
        let r = s.boundingRect(with: CGSize(width: max(1, width), height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading])
        return CGSize(width: ceil(r.width), height: ceil(r.height))
    }

    private func layout(_ width: CGFloat) -> Layout {
        var out = Layout()
        let pad: CGFloat = 14
        let vertical: CGFloat = empty ? 6 : 10
        var y = vertical
        var first = true
        func gap() { if !first { y += 8 }; first = false }
        let showToggle = canWrite && (ownNotes || hasWordNotes)
        if !empty {
            gap()
            let s = Self.size(header, .greatestFiniteMagnitude)
            out.header = CGRect(x: pad, y: y, width: s.width, height: s.height)
            if showToggle {
                let ts = Self.size(toggleOwnWords, .greatestFiniteMagnitude)
                out.toggleOwn = CGRect(x: width - pad - ts.width, y: y, width: ts.width, height: max(s.height, ts.height))
            }
            y += s.height
        }
        let pencil = Self.symbol("pencil", palette.mutedNS)?.size ?? CGSize(width: 13, height: 13)
        let linkSize = Self.size(link, .greatestFiniteMagnitude)
        for (index, line) in lines.enumerated() {
            gap()
            var p = Placed()
            let t = Self.size(tagWords(line.tag), .greatestFiniteMagnitude)
            p.tag = CGRect(x: pad, y: y + 2, width: t.width + 10, height: t.height + 2)
            p.tagText = CGRect(x: pad + 5, y: y + 3, width: t.width, height: t.height)
            p.dots = CGRect(x: width - pad - 16, y: y, width: 16, height: 16)
            p.pencil = CGRect(x: p.dots.minX - 8 - pencil.width, y: y, width: pencil.width, height: pencil.height)
            let x = p.tag.maxX + 8
            let w = max(20, p.pencil.minX - 8 - x)
            var h: CGFloat = 0
            let own = paras.indices.contains(index) ? paras[index] : []
            if let sentences = line.sentences {
                var sy = y
                for k in sentences.indices where own.indices.contains(k) {
                    if k > 0 { sy += 2 }
                    let wide = w - 8 - 6 - linkSize.width
                    let text = CGRect(x: x + 4, y: sy + 1, width: wide, height: own[k].height(wide))
                    let row = CGRect(x: x, y: sy, width: w, height: text.height + 2)
                    let first = NSFont.systemFont(ofSize: 12).ascender, linkAscent = Self.mono(10, .medium).ascender
                    let linkRect = CGRect(x: x + w - 4 - linkSize.width, y: text.minY + first - linkAscent, width: linkSize.width, height: linkSize.height)
                    p.rows.append((row, text, linkRect))
                    sy = row.maxY
                }
                h = sy - y
            } else {
                h = own.first?.height(w) ?? 0
                p.text = CGRect(x: x, y: y, width: w, height: h)
            }
            let tall = max(p.tag.maxY - y, h, max(pencil.height, 16))
            p.whole = CGRect(x: pad, y: y, width: width - pad * 2, height: tall)
            out.lines.append(p)
            y += tall
        }
        if prompt {
            gap()
            let s = Self.size(promptWords, .greatestFiniteMagnitude)
            out.prompt = CGRect(x: pad, y: y, width: s.width, height: s.height)
            if empty && showToggle {
                let ts = Self.size(toggleOwnWords, .greatestFiniteMagnitude)
                out.toggleOwn = CGRect(x: width - pad - ts.width, y: y, width: ts.width, height: max(s.height, ts.height))
            }
            y += s.height
        } else if empty && showToggle {
            gap()
            let ts = Self.size(toggleOwnWords, .greatestFiniteMagnitude)
            out.toggleOwn = CGRect(x: width - pad - ts.width, y: y, width: ts.width, height: ts.height)
            y += ts.height
        }
        out.height = ceil(y + vertical)
        return out
    }

    /// As tall as the notes are at `reference`, scaled to `width`: the same picture at every width.
    /// (On the pixel grid of a Retina screen, so the card below starts on a whole pixel.)
    func height(_ width: CGFloat) -> CGFloat { (current().height * width / Self.reference * 2).rounded() / 2 }

    /// Laid out at `reference`, once until the notes change.
    private func current() -> Layout {
        if let laid, laidFor == Self.reference { return laid }
        let l = layout(Self.reference)
        laid = l
        laidFor = Self.reference
        return l
    }

    /// A laid-out rectangle where it is shown, and a shown point where it is in the layout.
    private func shown(_ r: CGRect) -> CGRect { CGRect(x: r.minX * k, y: r.minY * k, width: r.width * k, height: r.height * k) }
    private func laidOut(_ event: NSEvent) -> NSPoint {
        let p = convert(event.locationInWindow, from: nil)
        return NSPoint(x: p.x / k, y: p.y / k)
    }

    override func setFrameSize(_ size: NSSize) {
        let wider = size.width != frame.width
        super.setFrameSize(size)
        // Only drawn larger or smaller: nothing is laid out again.
        if wider { needsDisplay = true; updateTrackingAreas() }
    }

    // MARK: Drawing

    /// The plane under the notes: the layer's colour, laid over by the screen, not painted pixel by
    /// pixel into the picture (two thirds of what drawing tall notes cost).
    override var ground: NSColor? { palette.planeNS.withAlphaComponent(empty ? 0.6 : 0.92) }

    override func draw(_ dirtyRect: NSRect) {
        let l = current()
        NSGraphicsContext.current?.cgContext.scaleBy(x: k, y: k)
        if let h = l.header { header.draw(with: h, options: [.usesLineFragmentOrigin, .usesFontLeading]) }
        let pencil = Self.symbol("pencil", palette.mutedNS.withAlphaComponent(canEdit ? 1 : 0.4))
        let dots = Self.symbol("ellipsis", palette.inkNS)
        for (k, p) in l.lines.enumerated() where lines.indices.contains(k) && paras.indices.contains(k) {
            let line = lines[k]
            let tag = tagWords(line.tag)
            (line.tag == "只在 Word" ? palette.mutedNS.withAlphaComponent(0.5) : palette.accentNS.withAlphaComponent(0.6)).setStroke()
            let box = NSBezierPath(rect: p.tag)
            box.lineWidth = 0.8
            box.stroke()
            tag.draw(with: p.tagText, options: [.usesLineFragmentOrigin, .usesFontLeading])
            if let sentences = line.sentences {
                for (j, r) in p.rows.enumerated() where sentences.indices.contains(j) {
                    if let h = hovered, h == (k, j) {
                        palette.accentNS.withAlphaComponent(0.07).setFill()
                        NSBezierPath(roundedRect: r.row, xRadius: 4, yRadius: 4).fill()
                        if canWrite { link.draw(with: r.link, options: [.usesLineFragmentOrigin, .usesFontLeading]) }
                    }
                    if paras[k].indices.contains(j) { paras[k][j].draw(in: r.text) }
                }
            } else {
                paras[k].first?.draw(in: p.text)
            }
            pencil?.draw(in: p.pencil)
            if let dots {
                let s = dots.size
                dots.draw(in: CGRect(x: p.dots.midX - s.width / 2, y: p.dots.midY - s.height / 2, width: s.width, height: s.height))
            }
        }
        if let r = l.prompt { promptWords.draw(with: r, options: [.usesLineFragmentOrigin, .usesFontLeading]) }
        if let r = l.toggleOwn { toggleOwnWords.draw(with: r, options: [.usesLineFragmentOrigin, .usesFontLeading]) }
    }

    // MARK: Pointing and clicking

    private var hovered: (Int, Int)? {
        didSet { if hovered?.0 != oldValue?.0 || hovered?.1 != oldValue?.1 { needsDisplay = true } }
    }
    private var tracking: NSTrackingArea?
    /// Owned by `self` via `NSViewToolTipOwner`: AppKit does not retain tooltip owners.
    private var tips: [NSView.ToolTipTag: String] = [:]

    @objc func view(_ view: NSView, stringForToolTip tag: NSView.ToolTipTag, point: NSPoint, userData: UnsafeMutableRawPointer?) -> String {
        tips[tag] ?? ""
    }

    private func addTip(_ rect: CGRect, _ text: String) {
        guard !text.isEmpty else { return }
        tips[addToolTip(rect, owner: self, userData: nil)] = text
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        tracking = nil
        removeAllToolTips()
        tips = [:]
        guard interactive else { return }
        let area = NSTrackingArea(rect: bounds, options: [.mouseMoved, .mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect], owner: self)
        addTrackingArea(area)
        tracking = area
        let l = current()
        for (k, p) in l.lines.enumerated() where lines.indices.contains(k) {
            addTip(shown(p.pencil), lines[k].help)
            for r in p.rows { addTip(shown(r.link), "把這句從這段拆出來成為獨立文字框（右鍵有更多拆分選項）") }
        }
        if let r = l.prompt { addTip(shown(r), "寫一句只給自己看的提示，匯出時放進 PowerPoint／Keynote 的講者備註") }
        if let r = l.toggleOwn {
            addTip(shown(r), ownNotes
                   ? "重新顯示這張投影片從論文帶來的備註"
                   : "隱藏這張投影片所有從論文帶來的備註（不刪 Word 原文），只留自己寫的講者提示")
        }
    }

    private func sentence(at point: NSPoint) -> (Int, Int)? {
        for (k, p) in current().lines.enumerated() {
            for (j, r) in p.rows.enumerated() where r.row.contains(point) { return (k, j) }
        }
        return nil
    }

    override func mouseMoved(with event: NSEvent) { hovered = sentence(at: laidOut(event)) }
    override func mouseExited(with event: NSEvent) { hovered = nil }

    override func mouseDown(with event: NSEvent) {
        let at = laidOut(event)
        let l = current()
        if let r = l.toggleOwn, r.insetBy(dx: -4, dy: -4).contains(at) { actions.toggleOwnNotes(); return }
        if let r = l.prompt, r.insetBy(dx: -4, dy: -4).contains(at) { actions.addPrompt(); return }
        for (k, p) in l.lines.enumerated() where lines.indices.contains(k) {
            let line = lines[k]
            if p.dots.insetBy(dx: -4, dy: -4).contains(at) {
                NoteMenu.show(actions.menu(line.line))
                return
            }
            if p.pencil.insetBy(dx: -4, dy: -4).contains(at) {
                if canEdit { actions.edit(line.line) }
                return
            }
            if let sentences = line.sentences {
                for (j, r) in p.rows.enumerated() where r.link.insetBy(dx: -4, dy: -2).contains(at) && sentences.indices.contains(j) {
                    if canWrite {
                        if let putFromLine = actions.putFromLine { putFromLine(line.line, sentences[j]) }
                        else { actions.put(sentences[j]) }
                    }
                    return
                }
            }
            if p.whole.contains(at), event.clickCount == 2, canWrite {
                actions.edit(line.line)
                return
            }
        }
    }

    override func rightMouseDown(with event: NSEvent) {
        let at = laidOut(event)
        let l = current()
        for (k, p) in l.lines.enumerated() where lines.indices.contains(k) {
            let line = lines[k]
            if let sentences = line.sentences {
                for (j, r) in p.rows.enumerated() where r.row.contains(at) && sentences.indices.contains(j) {
                    let items = actions.sentenceMenu(line.line, sentences[j])
                    if !items.isEmpty { NoteMenu.show(items); return }
                }
            }
            if p.whole.contains(at) {
                let items = actions.menu(line.line)
                if !items.isEmpty { NoteMenu.show(items); return }
            }
        }
        super.rightMouseDown(with: event)
    }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? { interactive ? super.hitTest(point) : nil }
}
