import AppKit
import SwiftUI
import CanContentKit
import CanContentCore

/// NSTextView owns selection and IME composition. Undo belongs to the workspace, so the format
/// bar, slide edits and typing share one history in every view.
package struct ContentEditor: NSViewRepresentable {
    @Binding var text: String
    @Binding var selection: NSRange
    let document: UUID
    let editable: Bool
    let model: DemoWorkspace
    /// The standalone Word view lays the text out on A4 pages, as CAN WORD does.
    var paged = false
    package init(text: Binding<String>, selection: Binding<NSRange>, document: UUID, editable: Bool, model: DemoWorkspace, paged: Bool = false) {
        (_text, _selection) = (text, selection)
        (self.document, self.editable, self.model, self.paged) = (document, editable, model, paged)
    }
    /// Behind the Slides view: the editor waits, and catches up with text and selection when shown
    /// (`PageScroll.catchUp`). Read, not watched: watched, every change of the view would compare
    /// the whole text again in the frame the slider is let go.
    private var behindSlides: Bool {
        PaneChoice.shared.layoutNow == .slides
    }

    package func makeCoordinator() -> Coordinator { Coordinator(self) }

    package func makeNSView(context: Context) -> NSScrollView {
        let scroll = PageScroll()
        scroll.hasVerticalScroller = true
        // Pages shrink to fit a narrow pane, as Word's page width; a pinch zooms too.
        scroll.allowsMagnification = true
        scroll.minMagnification = 0.3
        scroll.maxMagnification = 3
        // TextKit 1, so pages can be laid out line by line.
        let view = DropEditor(usingTextLayoutManager: false)
        view.frame = NSRect(x:0,y:0,width:480,height:400)
        view.isVerticallyResizable = true
        view.isHorizontallyResizable = false
        view.minSize = .zero
        view.maxSize = NSSize(width:CGFloat.greatestFiniteMagnitude,height:CGFloat.greatestFiniteMagnitude)
        view.autoresizingMask = [.width]
        view.textContainer?.containerSize = NSSize(width:480,height:CGFloat.greatestFiniteMagnitude)
        view.textContainer?.widthTracksTextView = true
        scroll.documentView = view
        view.workspace = model
        // A jump made before this editor existed is not replayed.
        context.coordinator.jumped = model.outlineJump?.count ?? 0
        scroll.borderType = .noBorder
        // The page stays a light page inside the dark field: its selection, caret and find bar too.
        scroll.appearance = NSAppearance(named: .aqua)
        scroll.drawsBackground = false
        scroll.autohidesScrollers = true
        scroll.scrollerStyle = .overlay
        view.delegate = context.coordinator
        view.drawsBackground = false
        view.isRichText = false
        view.allowsUndo = false
        view.usesFindBar = true
        view.isIncrementalSearchingEnabled = true
        view.isAutomaticQuoteSubstitutionEnabled = false
        view.isAutomaticDashSubstitutionEnabled = false
        view.isAutomaticTextReplacementEnabled = false
        // No line padding in either view: changing it would make the layout manager regenerate
        // every glyph of the document on each switch between Word and 兩者.
        view.textContainer?.lineFragmentPadding = 0
        view.textContainerInset = NSSize(width: 35, height: 22)
        view.registerForDraggedTypes(view.registeredDraggedTypes + [.fileURL])
        view.setAccessibilityLabel("正文編輯器")
        view.prepare()
        view.paged = paged
        return scroll
    }

    package func updateNSView(_ scroll: NSScrollView, context: Context) {
        guard let view = scroll.documentView as? DropEditor else { return }
        let coordinator = context.coordinator
        coordinator.parent = self
        view.isEditable = editable
        if let scroll = scroll as? PageScroll, scroll.catchUp == nil {
            scroll.catchUp = { [weak scroll, weak coordinator] in
                guard let scroll, let coordinator else { return }
                coordinator.parent.sync(scroll, coordinator)
            }
        }
        if behindSlides { return }
        sync(scroll, coordinator)
    }

    package func sizeThatFits(_ proposal: ProposedViewSize, nsView: NSScrollView, context: Context) -> CGSize? {
        CGSize(width: proposal.width ?? 400, height: proposal.height ?? 400)
    }

    /// The editor brought up to the text, the page and the selection.
    func sync(_ scroll: NSScrollView, _ coordinator: Coordinator) {
        guard let view = scroll.documentView as? DropEditor else { return }
        if view.paged != paged { view.paged = paged }
        let changedPage = coordinator.document != document
        // Updating a SwiftUI binding must not reset an active IME composition.
        if !changedPage && view.hasMarkedText() { return }
        let contentChanged = changedPage || !view.string.utf8.elementsEqual(text.utf8)
        if let jump = model.outlineJump, jump.count != coordinator.jumped, jump.location <= view.string.utf16.count, !contentChanged {
            coordinator.jumped = jump.count
            // After the selection below: bring the heading to the top, not just into view.
            DispatchQueue.main.async { [weak view] in view?.scrollToTop(jump.location) }
        }
        if !contentChanged {
            _ = model.media.projection
            if !view.figures.isEmpty { view.setNeedsDisplay(view.visibleRect) }
            if view.selectedRange() != selection && NSMaxRange(selection) <= text.utf16.count {
                coordinator.updating = true
                view.setSelectedRange(selection)
                view.scrollRangeToVisible(selection)
                coordinator.updating = false
            }
            return
        }
        coordinator.updating = true
        defer { coordinator.updating = false }
        if changedPage {
            coordinator.document = document
            view.string = text
            scroll.contentView.scroll(to: .zero)
            scroll.reflectScrolledClipView(scroll.contentView)
        } else {
            // Replace only what changed, so the rest keeps its layout and the view does not jump.
            view.replace(with: text)
        }
        view.style(model.slidePlan)
        view.insertionPointColor = signalNS
        if NSMaxRange(selection) <= text.utf16.count {
            view.setSelectedRange(selection)
            view.scrollRangeToVisible(selection)
        }
    }

    package final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: ContentEditor
        var document: UUID?
        var updating = false
        /// The last outline jump carried out.
        var jumped = 0
        /// The lines a keystroke touched, restyled at once; the whole text follows after a pause.
        private var touched: NSRange?
        private var restyle: Task<Void, Never>?

        init(_ parent: ContentEditor) { self.parent = parent }

        package func textView(_ view: NSTextView, shouldChangeTextIn range: NSRange, replacementString text: String?) -> Bool {
            let after = NSRange(location: range.location, length: (text ?? "").utf16.count)
            touched = touched.map { NSUnionRange($0, after) } ?? after
            return true
        }

        package func textDidChange(_ notification: Notification) {
            guard !updating, let view = notification.object as? DropEditor, !view.hasMarkedText() else { return }
            updating = true
            defer { updating = false }
            let model = parent.model
            model.typing = true
            parent.text = view.string
            model.typing = false
            // The key shows at once; its paragraph is styled when the plan, made on another
            // thread, is ready (keys typed meanwhile are styled together).
            model.planned = { [weak self, weak view] in
                guard let self, let view, !view.hasMarkedText(), view.string.utf16.count == model.draft.utf16.count else { return }
                view.style(model.slidePlan, near: self.touched)
                self.touched = nil
            }
            if model.planReady { model.planned?() }
            parent.selection = view.selectedRange()
            restyle?.cancel()
            restyle = Task { [weak view] in
                try? await Task.sleep(for: .milliseconds(400))
                guard !Task.isCancelled, let view, !view.hasMarkedText() else { return }
                view.style(model.slidePlan)
            }
        }

        /// Tab and ⇧Tab move between table cells, as in Word.
        package func textView(_ view: NSTextView, doCommandBy selector: Selector) -> Bool {
            let forward = selector == #selector(NSResponder.insertTab(_:))
            guard forward || selector == #selector(NSResponder.insertBacktab(_:)), !view.hasMarkedText() else { return false }
            let model = parent.model
            guard model.draft.utf8.elementsEqual(view.string.utf8) else { return false }
            model.selection = view.selectedRange()
            guard model.moveCell(forward: forward) else { return false }
            if model.draft.utf8.elementsEqual(view.string.utf8) { view.setSelectedRange(model.selection) }
            return true
        }

        package func textViewDidChangeSelection(_ notification: Notification) {
            guard let view = notification.object as? DropEditor, !view.hasMarkedText() else { return }
            view.reveal(view.selectedRange())
            guard !updating else { return }
            parent.model.selectionFromSlides = false
            // Writing in Word: format commands act here, not on objects picked on a slide.
            if !parent.model.pickedLines.isEmpty { parent.model.pickedLines = [] }
            parent.selection = view.selectedRange()
        }
    }
}

/// A4 at 130 %, so 16-point writing sits on the page as 12-point text does in Word at 100 %.
/// The paper and margins follow the document's layout line (A4, 25 mm, as Word's export).
/// The editor's scroll view: in the page view the pages are scaled to fit the pane's width, so
/// the paper and margins always show; the continuous view is at full size.
package final class PageScroll: NSScrollView {
    /// Brings the editor up to date after it waited behind the Slides view.
    package var catchUp: (() -> Void)?

    package override var intrinsicContentSize: NSSize { NSSize(width: NSView.noIntrinsicMetric, height: NSView.noIntrinsicMetric) }
    package override var fittingSize: NSSize { .zero }

    package override func setFrameSize(_ size: NSSize) {
        // The preview scales from the top. AppKit normally zooms about the centre.
        let top = documentVisibleRect.minY
        let previous = magnification
        super.setFrameSize(size)
        fitPage()
        if previous != magnification, let view = documentView as? DropEditor, view.paged {
            var origin = contentView.bounds.origin
            origin.x = 0
            origin.y = top
            contentView.scroll(to: origin)
            reflectScrolledClipView(contentView)
        }
    }

    package override func magnify(with event: NSEvent) {
        super.magnify(with: event)
        if let view = documentView as? DropEditor { syncDocumentWidth(view) }
    }

    func fitPage() {
        guard let view = documentView as? DropEditor else { return }
        let fit: CGFloat = view.paged ? Self.fit(width: frame.width) : 1
        if abs(magnification - fit) > 0.004 { magnification = fit }
        syncDocumentWidth(view)
    }

    /// Keep the document view as wide as the zoomed viewport (and at least the sheet width) so the
    /// A4 sheet stays centred and the full width remains hittable and horizontally scrollable when zoomed.
    fileprivate func syncDocumentWidth(_ view: DropEditor) {
        let clipWidth = contentView.bounds.width
        guard clipWidth > 1 else { return }
        let target = view.paged ? max(clipWidth, A4.width + 24) : clipWidth
        if abs(view.frame.width - target) > 0.5 {
            view.setFrameSize(NSSize(width: target, height: view.frame.height))
        } else if view.paged {
            view.placePages()
        }
        let horizontal = view.paged && target > clipWidth + 1
        if hasHorizontalScroller != horizontal { hasHorizontalScroller = horizontal }
    }

    /// The pages' scale in a pane of `width`.
    package static func fit(width: CGFloat) -> CGFloat { min(1, max(0.35, (width - 16) / (A4.width + 56))) }
}

private enum A4 {
    static let scale: CGFloat = 1.3
    static let mm: CGFloat = 72 / 25.4
    /// Points at 100 %: the sheet, and the margins top, right, bottom, left.
    nonisolated(unsafe) static var paper = CGSize(width: 210 * mm, height: 297 * mm)
    nonisolated(unsafe) static var margins: [CGFloat] = Array(repeating: 25 * mm, count: 4)
    nonisolated(unsafe) static var numbers = false
    /// Header and footer words, and how the page numbers read.
    nonisolated(unsafe) static var words = PageWords()
    static var width: CGFloat { paper.width * scale }
    static var height: CGFloat { paper.height * scale }
    static var marginTop: CGFloat { margins[0] * scale }
    static var marginRight: CGFloat { margins[1] * scale }
    static var marginBottom: CGFloat { margins[2] * scale }
    static var marginLeft: CGFloat { margins[3] * scale }
    static let gap: CGFloat = 28
    static let top: CGFloat = 28
    static var contentWidth: CGFloat { width - marginLeft - marginRight }
    static var contentHeight: CGFloat { height - marginTop - marginBottom }
    static var pitch: CGFloat { height + gap }

    /// Paper, margins and page numbers from a layout line's settings (as can-format reads them).
    static func read(_ pairs: [(String, String)]) -> (CGSize, [CGFloat], Bool) {
        var size = CGSize(width: 210 * mm, height: 297 * mm)
        var margins: [CGFloat] = Array(repeating: 25 * mm, count: 4)
        var landscape = false, numbers = false
        for (key, value) in pairs {
            switch key {
            case "paper":
                switch value.lowercased() {
                case "a5": size = CGSize(width: 148 * mm, height: 210 * mm)
                case "b5": size = CGSize(width: 176 * mm, height: 250 * mm)
                case "letter": size = CGSize(width: 215.9 * mm, height: 279.4 * mm)
                default: size = CGSize(width: 210 * mm, height: 297 * mm)
                }
            case "orient": landscape = value == "landscape"
            case "margin":
                let v = value.split(separator: ",").compactMap { Double($0) }.filter { (0...80).contains($0) }.map { CGFloat($0) * mm }
                switch v.count {
                case 1: margins = Array(repeating: v[0], count: 4)
                case 2: margins = [v[0], v[1], v[0], v[1]]
                case 4: margins = v
                default: break
                }
            case "numbers": numbers = ["on", "true", "1", "left", "center", "right"].contains(value)
            default: break
            }
        }
        if landscape { size = CGSize(width: size.height, height: size.width) }
        return (size, margins, numbers)
    }
}

/// What a page carries besides the text: header and footer words, and its number.
struct PageWords: Equatable {
    var header: String?
    var footer: String?
    /// Where the footer line (its words and the number) sits: left, center or right.
    var align = "center"
    /// Where the header words sit.
    var headerAlign = "center"
    /// plain, dash, page or total.
    var style = "plain"
    var start = 1
    /// The first page (a cover) shows none of it.
    var cover = false

    init() {}
    init(_ pairs: [(String, String)], header: String?, footer: String?) {
        self.header = header
        self.footer = footer
        var footerAlign: String?
        for (key, value) in pairs {
            switch key {
            case "numbers" where ["left", "center", "right"].contains(value): align = value
            case "falign" where ["left", "center", "right"].contains(value): footerAlign = value
            case "halign" where ["left", "center", "right"].contains(value): headerAlign = value
            case "numstyle" where ["plain", "dash", "page", "total"].contains(value): style = value
            case "numstart": start = Int(value).map { min(max($0, 0), 9999) } ?? 1
            case "cover": cover = ["on", "true", "1"].contains(value)
            default: break
            }
        }
        if let footerAlign { align = footerAlign }
    }

    /// The number as it reads on page `k` (from 0) of `count`.
    func number(_ k: Int, of count: Int) -> String {
        let n = start + k
        switch style {
        case "dash": return "- \(n) -"
        case "page": return "第 \(n) 頁"
        case "total": return "\(n) / \(start + count - 1)"
        default: return "\(n)"
        }
    }
}

private extension NSAttributedString.Key {
    /// Markdown syntax: laid out as nothing unless the caret is in its paragraph.
    static let canHide = NSAttributedString.Key("CANHide")
    /// A `::pagebreak` line: the text after it starts on the next page.
    static let canPageBreak = NSAttributedString.Key("CANPageBreak")
    /// A list's `-` or `*`, drawn as a bullet unless the caret is in its paragraph.
    static let canBullet = NSAttributedString.Key("CANBullet")
    /// Table syntax: hidden even with the caret in the table, which stays a grid while edited.
    static let canGrid = NSAttributedString.Key("CANGrid")
    /// A border between two cells: laid out as a tab to the next column.
    static let canCell = NSAttributedString.Key("CANCell")
}

/// Format the original characters so references, undo and native input keep UTF-16 positions.
/// The Word view reads like Word: syntax is hidden, and shown again only in the paragraph
/// with the caret, where it can be edited (the text itself never changes).
private final class DropEditor: NSTextView, NSLayoutManagerDelegate {
    weak var workspace: DemoWorkspace?
    private var pages = 1
    nonisolated(unsafe) private var isPaged = false
    /// A copy laid out for a PDF or the printer: only what goes on paper.
    var forPaper = false
    /// The paragraph with the caret, whose syntax is shown.
    nonisolated(unsafe) private var revealed = NSRange(location: NSNotFound, length: 0)

    func prepare() {
        // A new theme: the caret, the marks drawn in its accent and the restyled text follow it.
        NotificationCenter.default.addObserver(forName: ThemeStore.changed, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.insertionPointColor = signalNS
                if let plan = self.workspace?.slidePlan { self.style(plan) }
                self.needsDisplay = true
            }
        }
        // Pages need every line placed in order; the 兩者 column lays out only what is shown.
        layoutManager?.allowsNonContiguousLayout = !isPaged
        layoutManager?.delegate = self
    }

    /// Show the syntax of the paragraph (up to the blank lines around it) holding the selection.
    func reveal(_ selection: NSRange) {
        let text = string as NSString
        guard NSMaxRange(selection) <= text.length else { return }
        func blank(_ r: NSRange) -> Bool { text.substring(with: r).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        var range = text.paragraphRange(for: selection)
        while range.location > 0 {
            let previous = text.paragraphRange(for: NSRange(location: range.location - 1, length: 0))
            if blank(previous) { break }
            range = NSUnionRange(range, previous)
        }
        while NSMaxRange(range) < text.length {
            let next = text.paragraphRange(for: NSRange(location: NSMaxRange(range), length: 0))
            if blank(next) { break }
            range = NSUnionRange(range, next)
        }
        guard range != revealed else { return }
        let old = revealed
        revealed = range
        relayout(old)
        relayout(range)
    }

    private func relayout(_ range: NSRange) {
        guard range.location != NSNotFound, let layoutManager, let length = textStorage?.length else { return }
        let r = NSIntersectionRange(range, NSRange(location: 0, length: length))
        guard r.length > 0 else { return }
        layoutManager.invalidateGlyphs(forCharacterRange: r, changeInLength: 0, actualCharacterRange: nil)
        layoutManager.invalidateLayout(forCharacterRange: r, actualCharacterRange: nil)
    }

    nonisolated func layoutManager(_ layoutManager: NSLayoutManager,
                                   shouldUse action: NSLayoutManager.ControlCharacterAction,
                                   forControlCharacterAt index: Int) -> NSLayoutManager.ControlCharacterAction {
        guard let storage = layoutManager.textStorage, index < storage.length,
              storage.attribute(.canCell, at: index, effectiveRange: nil) != nil else { return action }
        return .horizontalTab
    }

    nonisolated func layoutManager(_ layoutManager: NSLayoutManager,
                                   shouldGenerateGlyphs glyphs: UnsafePointer<CGGlyph>,
                                   properties: UnsafePointer<NSLayoutManager.GlyphProperty>,
                                   characterIndexes: UnsafePointer<Int>,
                                   font: NSFont,
                                   forGlyphRange range: NSRange) -> Int {
        guard let storage = layoutManager.textStorage, range.length > 0 else { return 0 }
        let shown = revealed
        var props = Array(UnsafeBufferPointer(start: properties, count: range.length))
        var codes = Array(UnsafeBufferPointer(start: glyphs, count: range.length))
        var changed = false
        var bullet: CGGlyph?
        var run = NSRange(location: NSNotFound, length: 0)
        var hide = false, dot = false, grid = false, border = false
        for i in 0..<range.length {
            let c = characterIndexes[i]
            guard c < storage.length else { continue }
            if !NSLocationInRange(c, run) {
                // Core Foundation, not a Swift dictionary: bridging one per run cost more than the layout.
                var cf = CFRange()
                let attributes = CFAttributedStringGetAttributes(storage as CFAttributedString, c, &cf) as NSDictionary
                run = NSRange(location: cf.location, length: cf.length)
                hide = attributes[NSAttributedString.Key.canHide.rawValue] != nil
                dot = attributes[NSAttributedString.Key.canBullet.rawValue] != nil
                grid = attributes[NSAttributedString.Key.canGrid.rawValue] != nil
                border = attributes[NSAttributedString.Key.canCell.rawValue] != nil
            }
            if border {
                props[i] = .controlCharacter
                changed = true
                continue
            }
            if grid {
                props[i] = .null
                changed = true
                continue
            }
            guard !(shown.location != NSNotFound && NSLocationInRange(c, shown)) else { continue }
            if hide {
                props[i] = .null
                changed = true
            } else if dot {
                if bullet == nil {
                    var unit: UniChar = 0x2022
                    var glyph: CGGlyph = 0
                    CTFontGetGlyphsForCharacters(font as CTFont, &unit, &glyph, 1)
                    bullet = glyph
                }
                if let bullet, bullet != 0 { codes[i] = bullet; changed = true }
            }
        }
        guard changed else { return 0 }
        layoutManager.setGlyphs(codes, properties: props, characterIndexes: characterIndexes, font: font, forGlyphRange: range)
        return range.length
    }

    /// Pages: one text container with a gap between page bodies. A line that would cross the
    /// bottom margin moves to the top of the next page, so one editor keeps selection, input
    /// methods, undo and dragging across pages.
    var paged = false {
        didSet {
            guard paged != oldValue, let layoutManager, let textContainer else { return }
            // Keep the line at the top of the view where it is, as the layout changes under it.
            // SwiftUI resizes the view after this, so put the line back once the new width is laid out.
            if let anchor = topCharacter() {
                DispatchQueue.main.async { [weak self] in self?.scrollToTop(anchor, margin: 0) }
            }
            // Lay the document out once, at the new width, not on every step of the change.
            switching = true
            defer { switching = false }
            isPaged = paged
            layoutManager.allowsNonContiguousLayout = !paged
            if paged {
                textContainer.widthTracksTextView = false
                textContainer.containerSize = NSSize(width: A4.contentWidth, height: .greatestFiniteMagnitude)
                placePages()
            } else {
                textContainer.widthTracksTextView = true
                textContainerInset = NSSize(width: 35, height: 22)
                minSize = .zero
            }
            layoutManager.invalidateLayout(forCharacterRange: NSRange(location: 0, length: textStorage?.length ?? 0), actualCharacterRange: nil)
            setNeedsDisplay(visibleRect, avoidAdditionalLayout: true)
            (enclosingScrollView as? PageScroll)?.fitPage()
        }
    }
    /// Set while the page mode changes, so redraw requests do not lay out the whole text early.
    private var switching = false

    override func setNeedsDisplay(_ rect: NSRect, avoidAdditionalLayout flag: Bool) {
        super.setNeedsDisplay(rect, avoidAdditionalLayout: flag || switching)
    }

    override func setFrameSize(_ size: NSSize) {
        super.setFrameSize(size)
        if paged { placePages() }
    }

    /// The first character shown at the top of the view.
    func topCharacter() -> Int? {
        guard let layoutManager, let textContainer, let length = textStorage?.length, length > 0,
              enclosingScrollView != nil else { return nil }
        let origin = textContainerOrigin
        let point = NSPoint(x: visibleRect.minX + 4 - origin.x, y: visibleRect.minY + 4 - origin.y)
        let glyph = layoutManager.glyphIndex(for: point, in: textContainer)
        let line = (string as NSString).lineRange(for: NSRange(location: min(layoutManager.characterIndexForGlyph(at: glyph), length - 1), length: 0))
        return visibleRect.minY < 8 ? nil : line.location
    }

    /// Scroll so the line at `location` sits near the top of the view.
    func scrollToTop(_ location: Int, margin: CGFloat = 24) {
        guard let layoutManager, let textContainer, let scroll = enclosingScrollView, location <= (textStorage?.length ?? 0) else { return }
        let glyph = layoutManager.glyphIndexForCharacter(at: min(location, max(0, (textStorage?.length ?? 1) - 1)))
        layoutManager.ensureLayout(forGlyphRange: NSRange(location: 0, length: glyph + 1))
        let line = layoutManager.lineFragmentRect(forGlyphAt: glyph, effectiveRange: nil)
        let y = max(0, line.minY + textContainerOrigin.y - margin)
        let limit = max(0, frame.height - scroll.contentView.bounds.height)
        scroll.contentView.scroll(to: NSPoint(x: scroll.contentView.bounds.minX, y: min(y, limit)))
        scroll.reflectScrolledClipView(scroll.contentView)
    }

    /// Take a new paper size or margins: the page body changes width and the pages are redrawn.
    func usePaper(_ setting: (CGSize, [CGFloat], Bool), _ words: PageWords = PageWords()) {
        if words != A4.words { A4.words = words; needsDisplay = true }
        guard setting.0 != A4.paper || setting.1 != A4.margins || setting.2 != A4.numbers else { return }
        (A4.paper, A4.margins, A4.numbers) = setting
        guard paged, let layoutManager, let textContainer else { return }
        textContainer.containerSize = NSSize(width: A4.contentWidth, height: .greatestFiniteMagnitude)
        placePages()
        layoutManager.invalidateLayout(forCharacterRange: NSRange(location: 0, length: textStorage?.length ?? 0), actualCharacterRange: nil)
        pages = 0
        needsDisplay = true
        (enclosingScrollView as? PageScroll)?.fitPage()
    }

    func placePages() {
        let inset = NSSize(width: max(A4.marginLeft + 12, (bounds.width - A4.width) / 2 + A4.marginLeft), height: A4.top + A4.marginTop)
        if textContainerInset != inset { textContainerInset = inset }
    }

    nonisolated func layoutManager(_ layoutManager: NSLayoutManager,
                                   shouldSetLineFragmentRect rect: UnsafeMutablePointer<NSRect>,
                                   lineFragmentUsedRect used: UnsafeMutablePointer<NSRect>,
                                   baselineOffset: UnsafeMutablePointer<CGFloat>,
                                   in textContainer: NSTextContainer,
                                   forGlyphRange glyphRange: NSRange) -> Bool {
        guard isPaged else { return false }
        var changed = false
        let y = rect.pointee.minY
        let top = (y / A4.pitch).rounded(.down) * A4.pitch
        let inGap = y - top >= A4.contentHeight
        let crosses = rect.pointee.maxY - top > A4.contentHeight && rect.pointee.height <= A4.contentHeight
        if inGap || crosses {
            let shift = top + A4.pitch - y
            rect.pointee.origin.y += shift
            used.pointee.origin.y += shift
            changed = true
        }
        // A page break fills the rest of its page, so the next line starts the next one.
        if let storage = layoutManager.textStorage, glyphRange.length > 0 {
            let at = layoutManager.characterIndexForGlyph(at: glyphRange.location)
            if at < storage.length, storage.attribute(.canPageBreak, at: at, effectiveRange: nil) != nil {
                let end = (rect.pointee.minY / A4.pitch).rounded(.down) * A4.pitch + A4.contentHeight
                if end > rect.pointee.maxY {
                    rect.pointee.size.height = end - rect.pointee.minY
                    changed = true
                }
            }
        }
        return changed
    }

    nonisolated func layoutManager(_ layoutManager: NSLayoutManager, didCompleteLayoutFor container: NSTextContainer?, atEnd: Bool) {
        guard atEnd, let container else { return }
        let bottom = layoutManager.usedRect(for: container).maxY
        MainActor.assumeIsolated {
            let count = max(1, Int((bottom / A4.pitch).rounded(.up)))
            guard paged, count != pages || minSize.height < A4.top + CGFloat(count) * A4.pitch else { return }
            pages = count
            minSize = NSSize(width: 0, height: A4.top + CGFloat(count) * A4.pitch)
            if frame.height < minSize.height { setFrameSize(NSSize(width: frame.width, height: minSize.height)) }
            setNeedsDisplay(visibleRect)
        }
    }

    override func drawBackground(in rect: NSRect) {
        guard paged else {
            super.drawBackground(in: rect)
            drawKeptInWord(rect)
            return
        }
        defer { if !forPaper { drawKeptInWord(rect) } }
        let left = textContainerInset.width - A4.marginLeft
        let number: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 10), .foregroundColor: NSColor.tertiaryLabelColor]
        // The page is a format the text is poured into, so it says which: no shadow pretending to be
        // paper on a desk and no lines, but a flat sheet and a printed tag of its number and measure.
        let tag: [NSAttributedString.Key: Any] = [.font: NSFont.monospacedSystemFont(ofSize: 9, weight: .bold),
                                                  .foregroundColor: NSColor.white]
        let caption: [NSAttributedString.Key: Any] = [.font: NSFont.monospacedSystemFont(ofSize: 9, weight: .regular),
                                                      .foregroundColor: NSColor.black.withAlphaComponent(0.5)]
        let colour = ThemeStore.shared.palette.wordNS
        let size = "\(Int((A4.paper.width / A4.mm).rounded())) × \(Int((A4.paper.height / A4.mm).rounded())) MM"
        for k in 0..<pages {
            let sheet = NSRect(x: left, y: A4.top + CGFloat(k) * A4.pitch, width: A4.width, height: A4.height)
            guard sheet.intersects(rect.insetBy(dx: -24, dy: -24)) else { continue }
            NSColor.white.setFill()
            sheet.fill()
            drawPageWords(k, sheet: sheet)
            if forPaper { continue }
            // The number as a tag in Word's colour, sitting on the sheet's top edge; the measure beside it.
            // Set once and kept, as the other small words (`label`).
            let label = self.label(String(format: "%02d / %02d", k + 1, pages), tag)
            let box = NSRect(x: sheet.minX, y: sheet.minY - 15, width: label.size.width + 10, height: 15)
            colour.setFill()
            box.fill()
            drawLabel(label, at: NSPoint(x: box.minX + 5, y: box.minY + (15 - label.size.height) / 2))
            let measure = self.label(size, caption)
            drawLabel(measure, at: NSPoint(x: sheet.maxX - measure.size.width, y: sheet.minY - 13))
        }
        _ = number
    }

    /// The header at the top of a page, the footer words and number at its foot, as Word prints them.
    private func drawPageWords(_ k: Int, sheet: NSRect) {
        let words = A4.words
        if words.cover && k == 0 { return }
        let style: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 9 * A4.scale),
                                                    .foregroundColor: NSColor(white: 0.25, alpha: 1)]
        // As Word places a header or footer paragraph: from the left margin, in the middle, or to the right margin.
        func x(_ align: String, _ width: CGFloat) -> CGFloat {
            align == "left" ? sheet.minX + A4.marginLeft : align == "right" ? sheet.maxX - A4.marginRight - width : sheet.midX - width / 2
        }
        if let header = words.header {
            let text = label(header, style)
            drawLabel(text, at: NSPoint(x: x(words.headerAlign, text.size.width), y: sheet.minY + A4.marginTop / 2 - text.size.height / 2))
        }
        var foot = words.footer ?? ""
        if A4.numbers { foot += (foot.isEmpty ? "" : "  ·  ") + words.number(k, of: pages) }
        guard !foot.isEmpty else { return }
        let text = label(foot, style)
        drawLabel(text, at: NSPoint(x: x(words.align, text.size.width), y: sheet.maxY - A4.marginBottom / 2 - text.size.height / 2))
    }

    var figures: [(NSRange, String)] = []
    /// The height of a picture's line in the Word view: the picture (140) and some air.
    static let figureLine: CGFloat = 156
    /// Paragraphs kept in Word only (the slide's speaker notes), marked in the left margin.
    var keptInWord: [NSRange] = []
    /// Lines only on the slides (text boxes, presenter's notes), labelled in the margin.
    var slideOnly: [(range: NSRange, label: String)] = []
    private var quotes: [NSRange] = []
    private var contents: [(NSRange, [(level: Int, text: String)])] = []
    /// Each table's rows (the border row second) and its column edges, for the grid.
    private var tables: [(rows: [NSRange], edges: [CGFloat])] = []
    /// Where each caption's number goes (the colon after its label), the number, and its font.
    private var captions: [(Int, String, NSFont)] = []

    /// Where each cross-reference's label ends, its number, its font, and whether no caption matches.
    private var refs: [(Int, String, NSFont, Bool)] = []
    static let refPattern = try! NSRegularExpression(pattern: #"\[\[([^\[\]\n]{2,200})\]\]"#)
    static let refColor = NSColor(srgbRed: 0.18, green: 0.36, blue: 0.92, alpha: 1)
    /// Small words drawn over the text (reference and caption numbers, the contents), each set once
    /// and kept: setting a line of type is most of what a redraw of the page costs.
    private var labels: [String: (line: CTLine, size: CGSize, ascent: CGFloat)] = [:]
    private var labelsLook: NSAppearance.Name?

    private func label(_ text: String, _ attributes: [NSAttributedString.Key: Any]) -> (line: CTLine, size: CGSize, ascent: CGFloat) {
        label(text, attributes[.font] as? NSFont ?? .systemFont(ofSize: 12), attributes[.foregroundColor] as? NSColor ?? .textColor)
    }

    private func label(_ text: String, _ font: NSFont, _ color: NSColor) -> (line: CTLine, size: CGSize, ascent: CGFloat) {
        let look = effectiveAppearance.name
        if labelsLook != look || labels.count > 4000 { labels = [:]; labelsLook = look }
        var cg = color.cgColor
        effectiveAppearance.performAsCurrentDrawingAppearance { cg = color.cgColor }
        let key = "\(text)\u{1}\(font.fontName)\u{1}\(font.pointSize)\u{1}\(cg.components ?? [])"
        if let made = labels[key] { return made }
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [
            .font: font, NSAttributedString.Key(kCTForegroundColorAttributeName as String): cg]))
        var ascent: CGFloat = 0, descent: CGFloat = 0, leading: CGFloat = 0
        let width = CTLineGetTypographicBounds(line, &ascent, &descent, &leading)
        // As NSAttributedString measures and places it: the line is as tall as the font's line.
        let made = (line, CGSize(width: width, height: ceil(font.ascender - font.descender + font.leading)), font.ascender)
        labels[key] = made
        return made
    }

    /// Draws a label with its top left at `point`, as `NSAttributedString.draw(at:)` does in this view.
    private func drawLabel(_ made: (line: CTLine, size: CGSize, ascent: CGFloat), at point: NSPoint) {
        guard let context = NSGraphicsContext.current?.cgContext else { return }
        context.saveGState()
        context.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
        context.textPosition = CGPoint(x: point.x, y: point.y + made.ascent)
        CTLineDraw(made.line, context)
        context.restoreGState()
    }

    /// A caption's words as the cross-references name them: without formatting marks.
    static func plainCaption(_ words: String) -> String { DemoWorkspace.plainWords(words) }

    /// The label of a caption line: `圖：`, `表：`, `Figure:` or `Table:` at its start.
    static func captionLabel(_ line: String) -> String? {
        ["圖", "表", "Figure", "Table"].first { label in
            line.hasPrefix(label + "：") || line.hasPrefix(label + ":")
        }
    }

    /// Replace the differing middle of the text, keeping the rest of the layout.
    func replace(with text: String) {
        guard let storage = textStorage else { return }
        let old = Array(storage.string.utf16), new = Array(text.utf16)
        let limit = min(old.count, new.count)
        var head = 0
        while head < limit, old[head] == new[head] { head += 1 }
        var tail = 0
        while tail < limit - head, old[old.count - 1 - tail] == new[new.count - 1 - tail] { tail += 1 }
        let range = NSRange(location: head, length: old.count - head - tail)
        let middle = String(utf16CodeUnits: Array(new[head..<(new.count - tail)]), count: new.count - head - tail)
        storage.replaceCharacters(in: range, with: middle)
    }

    /// Style the whole text, or only the blocks around a just-typed range.
    func style(_ plan: SlidePlan, near touched: NSRange? = nil) {
        guard let real = textStorage else { return }
        // Styled on a copy, then only the runs that differ go to the view's text: every attribute
        // set on it invalidates its layout, and pages are laid out from the top.
        let storage = NSTextStorage(attributedString: real)
        let text = storage.string as NSString
        var limit = NSRange(location: 0, length: storage.length)
        if let touched, NSMaxRange(touched) <= storage.length {
            limit = text.lineRange(for: touched)
            for b in plan.pages.joined() where b.source <= NSMaxRange(limit) && NSMaxRange(text.lineRange(for: NSRange(location: min(b.end, text.length), length: 0))) >= limit.location {
                limit = NSUnionRange(limit, text.lineRange(for: NSRange(location: b.source, length: max(0, min(b.end, text.length) - b.source))))
            }
        }
        func inside(_ r: NSRange) -> Bool { NSIntersectionRange(r, limit).length > 0 || (r.length == 0 && NSLocationInRange(r.location, limit)) }
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = 7
        // Word sizes follow the shared style, scaled from slide points to a comfortable writing size.
        let style = plan.style
        let bodySize = max(11, style[2] * 16 / 19)
        let attributes: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: bodySize),
            .foregroundColor: NSColor(srgbRed: 0.15, green: 0.17, blue: 0.16, alpha: 1),
            .paragraphStyle: paragraph
        ]
        figures.removeAll(keepingCapacity: true)
        quotes.removeAll(keepingCapacity: true)
        contents.removeAll(keepingCapacity: true)
        let keptBefore = keptInWord, onlyBefore = slideOnly.map(\.range)
        defer { if keptInWord != keptBefore || slideOnly.map(\.range) != onlyBefore { setNeedsDisplay(visibleRect) } }
        // A partial restyle replaces only the marks inside it; the full one after a pause redoes all.
        if touched == nil { keptInWord.removeAll(keepingCapacity: true); slideOnly.removeAll(keepingCapacity: true) }
        else {
            keptInWord.removeAll { NSIntersectionRange($0, limit).length > 0 || NSMaxRange($0) > storage.length }
            slideOnly.removeAll { NSIntersectionRange($0.range, limit).length > 0 || NSMaxRange($0.range) > storage.length }
        }
        let headings = plan.pages.joined().filter { $0.length > 0 && ($0.heading || ($0.role == "h3" && $0.level <= 3)) }
            .map { (level: $0.role == "h1" ? 1 : $0.role == "h2" ? 2 : 3, text: $0.runs.map(\.text).joined()) }
        storage.beginEditing()
        storage.setAttributes(attributes, range: limit)
        // Tables with formatted cells, by where they start: styled once laid out as a grid.
        var tableMarks: [Int: SlideBlock] = [:]
        for page in plan.pages {
            for b in page where b.end <= storage.length {
                if b.role == "image", let path = b.imagePath { figures.append((NSRange(location: b.start, length: b.length), path)) }
                guard inside(NSRange(location: b.source, length: b.end - b.source)) else { continue }
                if b.shape != nil {
                    // A shape on a slide: nothing to read in the paper, only its label in the margin.
                    slideOnly.append((NSRange(location: b.source, length: b.end - b.source), "形狀"))
                    storage.addAttributes([.foregroundColor: NSColor.tertiaryLabelColor, .font: NSFont.systemFont(ofSize: 2), .canHide: true],
                                          range: NSRange(location: b.source, length: b.end - b.source))
                } else if b.only && forPaper {
                    storage.addAttributes([.font: NSFont.systemFont(ofSize: 2), .canHide: true],
                                          range: NSRange(location: b.source, length: b.end - b.source))
                } else if b.only {
                    // Only on the slides: the comment around it hidden, the words quiet, labelled.
                    slideOnly.append((NSRange(location: b.source, length: b.end - b.source), b.notes ? "提示" : "投影片"))
                    storage.addAttributes([.foregroundColor: NSColor.tertiaryLabelColor, .font: NSFont.systemFont(ofSize: 2), .canHide: true],
                                          range: NSRange(location: b.source, length: b.start - b.source))
                    storage.addAttributes([.foregroundColor: NSColor.secondaryLabelColor, .font: NSFont.systemFont(ofSize: 11)],
                                          range: NSRange(location: b.start, length: b.length))
                } else if b.notes { keptInWord.append(NSRange(location: b.start, length: b.length)) }
                if b.role != "image" {
                    // The slide position (or notes) comment stays in the text but out of the way.
                    var end = NSMaxRange((storage.string as NSString).lineRange(for: NSRange(location: b.end, length: 0)))
                    while end > b.end, let c = Unicode.Scalar((storage.string as NSString).character(at: end - 1)),
                          c == "\n" || c == "\r" { end -= 1 }
                    storage.addAttributes([.foregroundColor: NSColor.tertiaryLabelColor, .font: NSFont.systemFont(ofSize: 9), .canHide: true],
                                          range: NSRange(location: b.end, length: end - b.end))
                }
                if b.bold || b.role == "list" || b.role == "number" {
                    let prefix = b.start - b.source
                    let marker = NSRange(location: b.start - prefix, length: prefix)
                    // List markers read as part of the text, at its size; `#` recedes until hidden.
                    storage.addAttributes(b.bold ? [.foregroundColor: NSColor.secondaryLabelColor, .font: NSFont.systemFont(ofSize: 12)]
                                                 : [.foregroundColor: NSColor.labelColor, .font: NSFont.systemFont(ofSize: bodySize)], range: marker)
                    // Headings show no `#`; a list shows a bullet; numbers stay as written.
                    if b.bold {
                        storage.addAttribute(.canHide, value: true, range: marker)
                    } else if b.role == "list", let dash = (storage.string as NSString).substring(with: marker).firstIndex(where: { $0 == "-" || $0 == "*" || $0 == "+" }) {
                        let at = marker.location + (storage.string as NSString).substring(with: marker)[..<dash].utf16.count
                        storage.addAttributes([.canBullet: true, .foregroundColor: NSColor.labelColor], range: NSRange(location: at, length: 1))
                    }
                    if b.bold && b.length > 0 {
                        let size = b.role == "h1" ? style[0] * 0.7 : b.role == "h2" ? style[1] * 0.72 : (style[1] + style[2]) * 0.38
                        storage.addAttribute(.font, value: NSFont.systemFont(ofSize: size, weight: .semibold),
                                             range: NSRange(location: b.start, length: b.length))
                    }
                } else if b.role == "quote" {
                    // A quotation: indented, quieter, its `>` hidden; a rule is drawn at its left.
                    let line = text.lineRange(for: NSRange(location: b.source, length: 0))
                    let indent = NSMutableParagraphStyle()
                    indent.lineSpacing = 7
                    indent.firstLineHeadIndent = 28
                    indent.headIndent = 28
                    storage.addAttributes([.paragraphStyle: indent, .foregroundColor: NSColor.secondaryLabelColor], range: line)
                    storage.addAttribute(.canHide, value: true, range: NSRange(location: b.source, length: b.start - b.source))
                    quotes.append(line)
                } else if b.role == "image", b.imagePath != nil {
                    let span = NSRange(location: b.start, length: b.length)
                    // The picture is drawn inside its own tall line. Room kept after the paragraph
                    // would be lost when the next line starts with hidden marks (a heading's `#`),
                    // which join this line.
                    let style = NSMutableParagraphStyle()
                    style.minimumLineHeight = Self.figureLine
                    storage.addAttributes([.font: NSFont.systemFont(ofSize: 10), .canHide: true,
                                           .foregroundColor: NSColor.secondaryLabelColor, .paragraphStyle: style], range: span)
                    // One character stays (invisible): a line of hidden glyphs only would join the line before.
                    if span.length > 0 {
                        storage.removeAttribute(.canHide, range: NSRange(location: span.location, length: 1))
                        storage.addAttribute(.foregroundColor, value: NSColor.clear, range: NSRange(location: span.location, length: 1))
                    }
                }
                // After the heading font, so formatting inside a heading keeps its size.
                if !b.marks.isEmpty {
                    if b.role == "table" { tableMarks[b.start] = b } else { format(storage, b, size: b.bold ? nil : bodySize) }
                }
            }
        }
        // The style line is settings, not prose.
        // Quotations and contents outside the restyled range still need drawing.
        // Captions are numbered from the start of the document, per label, as Word's SEQ field does.
        var scan = 0
        var counts: [String: Int] = [:]
        // Each caption's number by its label and words, for the cross-references to it.
        var numbers: [String: Int] = [:]
        captions.removeAll(keepingCapacity: true)
        tables.removeAll(keepingCapacity: true)
        var paper: [(String, String)] = []
        var pageWords = PageWords()
        while scan < text.length {
            let line = text.lineRange(for: NSRange(location: scan, length: 0))
            let value = text.substring(with: line)
            if let words = DemoWorkspace.pageText(value, "header") ?? DemoWorkspace.pageText(value, "footer") {
                // Header and footer words: drawn on every page, the line itself hidden.
                if value.hasPrefix(DemoWorkspace.headerPrefix) { pageWords.header = words } else { pageWords.footer = words }
                hideSettings(line, in: storage)
                scan = NSMaxRange(line)
                continue
            }
            if let pairs = DemoWorkspace.settings(value, prefix: DemoWorkspace.layoutPrefix, separator: " ") {
                paper = pairs
                hideSettings(line, in: storage)
                scan = NSMaxRange(line)
                continue
            }
            if let pairs = DemoWorkspace.settings(value, prefix: DemoWorkspace.paragraphPrefix, separator: ";") {
                hideSettings(line, in: storage)
                // The paragraph under the line, up to the next blank line.
                var next = NSMaxRange(line)
                while next < text.length {
                    let target = text.lineRange(for: NSRange(location: next, length: 0))
                    if text.substring(with: target).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { break }
                    applyParagraph(pairs, to: target, in: storage)
                    next = NSMaxRange(target)
                }
                scan = NSMaxRange(line)
                continue
            }
            if value.hasPrefix("|"), NSMaxRange(line) < text.length,
               DemoWorkspace.isDelimiterRow(text.substring(with: text.lineRange(for: NSRange(location: NSMaxRange(line), length: 0)))) {
                var rows = [line]
                while NSMaxRange(rows.last!) < text.length {
                    let next = text.lineRange(for: NSRange(location: NSMaxRange(rows.last!), length: 0))
                    guard text.substring(with: next).hasPrefix("|") else { break }
                    rows.append(next)
                }
                layoutTable(rows, in: storage, size: bodySize, marks: tableMarks[line.location])
                scan = NSMaxRange(rows.last!)
                continue
            }
            if value.trimmingCharacters(in: .whitespacesAndNewlines) == "::toc" { contents.append((line, headings)) }
            if let label = Self.captionLabel(value), line.location == 0 || text.substring(with: NSRange(location: max(0, line.location - 2), length: min(2, line.location))).hasSuffix("\n\n") {
                counts[label, default: 0] += 1
                let number = "\(counts[label]!)"
                let size = max(11, bodySize * 0.86)
                let font = NSFont.systemFont(ofSize: size)
                let centred = NSMutableParagraphStyle()
                centred.alignment = .center
                centred.lineSpacing = 4
                centred.paragraphSpacingBefore = 2
                let body = NSRange(location: line.location, length: value.trimmingCharacters(in: .newlines).utf16.count)
                storage.addAttributes([.font: font, .paragraphStyle: centred, .foregroundColor: NSColor.secondaryLabelColor], range: body)
                // Room after the label for its number, which draw() writes there.
                let last = NSRange(location: line.location + label.utf16.count - 1, length: 1)
                storage.addAttribute(.kern, value: (" \(number) " as NSString).size(withAttributes: [.font: font]).width, range: last)
                captions.append((NSMaxRange(last), number, font))
                let words = Self.plainCaption(String(value.trimmingCharacters(in: .newlines).dropFirst(label.count + 1)))
                if numbers[label + "\u{1F}" + words] == nil { numbers[label + "\u{1F}" + words] = counts[label]! }
            }
            scan = NSMaxRange(line)
        }
        // A cross-reference, `[[圖：研究流程]]`, reads as its caption's label and number: the label
        // stays, the rest is hidden, and draw() writes the number after the label.
        refs.removeAll(keepingCapacity: true)
        if text.range(of: "[[").location != NSNotFound {
            for m in Self.refPattern.matches(in: storage.string, range: NSRange(location: 0, length: text.length)) {
                let inner = text.substring(with: m.range(at: 1))
                guard let label = Self.captionLabel(inner) else { continue }
                let words = Self.plainCaption(String(inner.dropFirst(label.count + 1)))
                let number = numbers[label + "\u{1F}" + words].map { " \($0)" } ?? " ?"
                let labelEnd = m.range.location + 2 + label.utf16.count
                let font = storage.attribute(.font, at: labelEnd - 1, effectiveRange: nil) as? NSFont ?? NSFont.systemFont(ofSize: bodySize)
                storage.addAttribute(.canHide, value: true, range: NSRange(location: m.range.location, length: 2))
                storage.addAttribute(.canHide, value: true, range: NSRange(location: labelEnd, length: NSMaxRange(m.range) - labelEnd))
                storage.addAttribute(.foregroundColor, value: forPaper ? NSColor.black : Self.refColor,
                                     range: NSRange(location: m.range.location + 2, length: label.utf16.count))
                storage.addAttribute(.kern, value: (number as NSString).size(withAttributes: [.font: font]).width,
                                     range: NSRange(location: labelEnd - 1, length: 1))
                refs.append((labelEnd - 1, number, font, number == " ?"))
            }
        }
        var at = limit.location
        while at < NSMaxRange(limit) {
            let line = text.lineRange(for: NSRange(location: at, length: 0))
            let value = text.substring(with: line)
            let body = value.trimmingCharacters(in: .newlines).utf16.count
            if value.trimmingCharacters(in: .whitespacesAndNewlines) == "::toc" {
                // The contents are drawn under this line; the directive itself recedes.
                let room = NSMutableParagraphStyle()
                room.paragraphSpacing = CGFloat(max(1, headings.count)) * 24 + 34
                storage.addAttributes([.foregroundColor: NSColor.tertiaryLabelColor, .font: NSFont.systemFont(ofSize: 10),
                                       .paragraphStyle: room, .canHide: true], range: NSRange(location: line.location, length: body))
            } else if value.hasPrefix("[^"), let close = value.range(of: "]:") {
                // A footnote's text: small, its label raised, the brackets hidden.
                let label = value.utf16.distance(from: value.utf16.startIndex, to: close.lowerBound.samePosition(in: value.utf16)!)
                let note = NSMutableParagraphStyle()
                note.lineSpacing = 3
                storage.addAttributes([.font: NSFont.systemFont(ofSize: max(10, bodySize * 0.78)), .foregroundColor: NSColor.secondaryLabelColor,
                                       .paragraphStyle: note], range: NSRange(location: line.location, length: body))
                storage.addAttribute(.canHide, value: true, range: NSRange(location: line.location, length: 2))
                storage.addAttributes([.baselineOffset: 4, .font: NSFont.systemFont(ofSize: 9)], range: NSRange(location: line.location + 2, length: max(0, label - 2)))
                storage.addAttribute(.canHide, value: true, range: NSRange(location: line.location + label, length: 2))
            }
            if value.trimmingCharacters(in: .whitespacesAndNewlines) == "::pagebreak" {
                // A page break: a quiet mark here, a new page in the page view and in Word.
                storage.addAttributes([.font: NSFont.monospacedSystemFont(ofSize: 10, weight: .medium),
                                       .foregroundColor: signalNS.withAlphaComponent(0.8), .canPageBreak: true], range: line)
                if forPaper {
                    // On paper the break is only a new page: its words are not printed.
                    storage.addAttribute(.canHide, value: true, range: NSRange(location: line.location, length: value.trimmingCharacters(in: .newlines).utf16.count))
                }
            }
            let trimmedLine = value.trimmingCharacters(in: .whitespacesAndNewlines)
            if value.hasPrefix("<!-- can:style ") || value.hasPrefix("<!-- can:theme ") || trimmedLine == "<!-- can:page -->" || trimmedLine == "<!-- can:notes=own -->" {
                // Settings and slide breaks: hidden, and the line itself nearly closed.
                storage.addAttributes([.foregroundColor: NSColor.tertiaryLabelColor, .font: NSFont.systemFont(ofSize: 2)], range: line)
                let body = value.trimmingCharacters(in: .newlines).utf16.count
                storage.addAttribute(.canHide, value: true, range: NSRange(location: line.location, length: body))
            }
            at = NSMaxRange(line)
        }
        storage.endEditing()
        Self.applyChanges(from: storage, to: real)
        usePaper(A4.read(paper), PageWords(paper, header: pageWords.header, footer: pageWords.footer))
        typingAttributes = attributes
        // Only what is on screen: marking the whole view would lay out the whole document.
        setNeedsDisplay(visibleRect)
    }

    /// Set on `real` the attributes of `scratch` (the same text) where they differ.
    static func applyChanges(from scratch: NSAttributedString, to real: NSTextStorage) {
        let n = min(scratch.length, real.length)
        let a = scratch as CFAttributedString, b = real as CFAttributedString
        var i = 0
        var began = false
        while i < n {
            var ra = CFRange(), rb = CFRange()
            let da = CFAttributedStringGetAttributes(a, i, &ra)
            let db = CFAttributedStringGetAttributes(b, i, &rb)
            let end = min(ra.location + ra.length, rb.location + rb.length, n)
            if let da, !(db.map { CFEqual(da, $0) } ?? false) {
                if !began { real.beginEditing(); began = true }
                real.setAttributes((da as NSDictionary) as? [NSAttributedString.Key: Any], range: NSRange(location: i, length: end - i))
            }
            i = max(end, i + 1)
        }
        if began { real.endEditing() }
    }

    /// Every Word mark on the Markdown it comes from, where the conversion module found it, so
    /// the Word view, the slides and DOCX agree. The syntax around the text stays but recedes.
    /// `within`: only there does the syntax recede (a table's formatted cells).
    func format(_ storage: NSTextStorage, _ block: SlideBlock, size: CGFloat?, within: [NSRange]? = nil) {
        let fonts = NSFontManager.shared
        var covered = IndexSet()
        for mark in block.marks {
            let span = NSRange(location: block.start + mark.at, length: mark.len)
            guard mark.len > 0, NSMaxRange(span) <= storage.length else { continue }
            covered.insert(integersIn: mark.at..<(mark.at + mark.len))
            let m = mark.style
            var font = (storage.attribute(.font, at: span.location, effectiveRange: nil) as? NSFont) ?? NSFont.systemFont(ofSize: size ?? 16)
            // Words in their own point size, as on paper (a point is 4/3 of a screen point here).
            if let pt = m.size { font = fonts.convert(font, toSize: CGFloat(pt) * 4 / 3) }
            if let family = m.font, let own = typeface(family, size: font.pointSize, bold: fonts.traits(of: font).contains(.boldFontMask)) { font = own }
            if m.bold { font = fonts.convert(font, toHaveTrait: .boldFontMask) }
            if m.italic { font = fonts.convert(font, toHaveTrait: .italicFontMask) }
            if m.sup || m.sub { font = fonts.convert(font, toSize: font.pointSize * 0.7) }
            var attributes: [NSAttributedString.Key: Any] = [.font: font]
            // Chinese fonts have no italic face; slant the glyphs instead.
            if m.italic { attributes[.obliqueness] = 0.2 }
            if m.strike { attributes[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
            if m.underline || m.link != nil { attributes[.underlineStyle] = NSUnderlineStyle.single.rawValue }
            if m.sup { attributes[.baselineOffset] = font.pointSize * 0.5 }
            if m.sub { attributes[.baselineOffset] = -font.pointSize * 0.2 }
            if let rgb = m.color {
                attributes[.foregroundColor] = NSColor(srgbRed: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                                                       blue: CGFloat(rgb & 255) / 255, alpha: 1)
            }
            if m.link != nil { attributes[.foregroundColor] = NSColor(srgbRed: 0.09, green: 0.28, blue: 0.57, alpha: 1) }
            if let rgb = m.highlight {
                attributes[.backgroundColor] = NSColor(srgbRed: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                                                       blue: CGFloat(rgb & 255) / 255, alpha: rgb == 0xFFFF00 ? 0.55 : 1)
            }
            storage.addAttributes(attributes, range: span)
        }
        // The Markdown around the text stays (it is the document) but small and faint; long
        // syntax such as colour tags and link addresses recedes further than `**` or `~~`.
        let units = Array(block.text.utf16)
        var i = 0
        while i < units.count {
            func inside(_ k: Int) -> Bool { within.map { $0.contains { NSLocationInRange(block.start + k, $0) } } ?? true }
            guard !covered.contains(i), units[i] != 10, units[i] != 13, inside(i) else { i += 1; continue }
            var j = i
            while j < units.count, !covered.contains(j), units[j] != 10, units[j] != 13, inside(j) { j += 1 }
            let span = NSRange(location: block.start + i, length: j - i)
            if NSMaxRange(span) <= storage.length {
                let long = j - i > 3
                storage.addAttributes([.foregroundColor: long ? NSColor.quaternaryLabelColor : NSColor.tertiaryLabelColor,
                                       .font: NSFont.systemFont(ofSize: long ? 8 : 9), .canHide: true], range: span)
            }
            i = j
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)
        drawQuotesAndContents(dirtyRect)
        guard !figures.isEmpty, !hasMarkedText(), let layoutManager, let textContainer else { return }
        let shown = shownCharacters(dirtyRect.insetBy(dx: 0, dy: -160))
        for (span,path) in figures where NSMaxRange(span) <= (textStorage?.length ?? 0) && NSLocationInRange(span.location, shown) {
            // The top of the picture's own line (its first character is kept for this).
            let line = layoutManager.lineFragmentRect(forGlyphAt: layoutManager.glyphIndexForCharacter(at: span.location), effectiveRange: nil)
            let top = textContainerOrigin.y + line.minY + 8
            guard top < dirtyRect.maxY, top + 140 > dirtyRect.minY, let image = workspace?.media.image(path) else { continue }
            let scale = min(140 / image.size.height, max(1, bounds.width - 70) / image.size.width)
            let rect = NSRect(x: textContainerOrigin.x + 5, y: top, width: image.size.width * scale, height: image.size.height * scale)
            image.draw(in: rect, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
        }
    }

    private func files(_ board:NSPasteboard) -> [URL] {
        (board.readObjects(forClasses:[NSURL.self], options:[.urlReadingFileURLsOnly:true]) as? [URL]) ?? []
    }

    override func draggingEntered(_ sender:NSDraggingInfo) -> NSDragOperation {
        if !files(sender.draggingPasteboard).isEmpty { return isEditable ? .copy : [] }
        return super.draggingEntered(sender)
    }
    override func draggingUpdated(_ sender:NSDraggingInfo) -> NSDragOperation {
        if sender.draggingPasteboard.types?.contains(.fileURL) == true { return isEditable ? .copy : [] }
        return super.draggingUpdated(sender)
    }
    override func performDragOperation(_ sender:NSDraggingInfo) -> Bool {
        let urls=files(sender.draggingPasteboard)
        guard !urls.isEmpty else { return super.performDragOperation(sender) }
        let point=convert(sender.draggingLocation,from:nil)
        return receive(urls,at:characterIndexForInsertion(at:point))
    }
    override func paste(_ sender:Any?) {
        let board=NSPasteboard.general
        let urls=files(board)
        if !urls.isEmpty { _ = receive(urls,at:selectedRange().location);return }
        // Text copied from Word, Pages or a browser often carries a picture of itself; paste the text.
        if isEditable, let model=workspace, model.canWrite, board.string(forType:.string) == nil,
           let data=board.data(forType:.png) ?? board.data(forType:.tiff) {
            do { insertTags([try model.media.stage(data,name:"剪貼簿")], at:selectedRange().location) }
            catch { model.error=error.localizedDescription }
            return
        }
        super.paste(sender)
    }
    private func receive(_ urls:[URL],at offset:Int) -> Bool {
        guard let model=workspace, isEditable, model.canWrite, !hasMarkedText() else {return false}
        if urls.count == 1, let url=urls.first, ["pptx","docx","md","txt","markdown"].contains(url.pathExtension.lowercased()){
            Task { await model.importFile(url) }
            return true
        }
        do {
            guard urls.count <= 12 else { throw DemoError.engine(code:"drop", message:"每次最多插入 12 張圖片。") }
            insertTags(try urls.map {try model.media.stage($0)}, at:offset)
            return true
        } catch { model.error=error.localizedDescription; return false }
    }
    private func insertTags(_ tags:[String],at offset:Int) {
        let range=NSRange(location:offset,length:0)
        guard let pos=Range(range,in:string)?.lowerBound else {return}
        let block=DemoWorkspace.imageBlock(tags,before:String(string[..<pos].suffix(1)),after:String(string[pos...].prefix(1)))
        insertText(block,replacementRange:range)
        workspace?.message="已插入圖片 · ⌘S 儲存至文稿"
    }
}

private extension DropEditor {
    /// Lay the whole text out on its sheets; the rectangle of each sheet in the view.
    func sheetsForPaper() -> [NSRect] {
        guard let layoutManager, let textContainer else { return [] }
        setFrameSize(NSSize(width: A4.width + 24, height: frame.height))
        placePages()
        textContainer.containerSize = NSSize(width: A4.contentWidth, height: .greatestFiniteMagnitude)
        layoutManager.ensureLayout(for: textContainer)
        let bottom = layoutManager.usedRect(for: textContainer).maxY + textContainerInset.height
        let count = max(1, Int(((bottom - A4.top) / A4.pitch).rounded(.up)))
        pages = count
        setFrameSize(NSSize(width: A4.width + 24, height: A4.top + CGFloat(count) * A4.pitch))
        let left = textContainerInset.width - A4.marginLeft
        return (0..<count).map { NSRect(x: left, y: A4.top + CGFloat($0) * A4.pitch, width: A4.width, height: A4.height) }
    }
}

/// The paper as Word would print it: a fresh page view of the draft, without the caret's
/// syntax, the slide-only lines or the marks of the editor, one sheet per PDF page.
@MainActor enum PaperPrint {
    /// A PDF of the paper, or nil when there is nothing to lay out.
    static func pdf(_ model: DemoWorkspace) -> Data? {
        let view = DropEditor(usingTextLayoutManager: false)
        view.frame = NSRect(x: 0, y: 0, width: 800, height: 400)
        view.isVerticallyResizable = true
        view.isHorizontallyResizable = false
        view.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        view.textContainer?.widthTracksTextView = false
        view.textContainer?.lineFragmentPadding = 0
        view.drawsBackground = false
        view.isRichText = false
        view.isEditable = false
        view.appearance = NSAppearance(named: .aqua)
        view.workspace = model
        view.forPaper = true
        view.prepare()
        view.paged = true
        view.string = model.draft
        view.style(model.slidePlan)
        let sheets = view.sheetsForPaper()
        guard !sheets.isEmpty else { return nil }
        // Each sheet is drawn at the paper's own size, in points, as vectors.
        let data = NSMutableData()
        var box = CGRect(origin: .zero, size: A4.paper)
        guard let consumer = CGDataConsumer(data: data as CFMutableData),
              let pdf = CGContext(consumer: consumer, mediaBox: &box, nil) else { return nil }
        let context = NSGraphicsContext(cgContext: pdf, flipped: true)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = context
        // System colours (captions, quiet text) resolve as on a light page, whatever the app's look.
        NSAppearance(named: .aqua)!.performAsCurrentDrawingAppearance {
        for sheet in sheets {
            pdf.beginPDFPage(nil)
            pdf.saveGState()
            // Flip to the view's top-down coordinates, at the paper's scale, the sheet at the origin.
            pdf.translateBy(x: 0, y: box.height)
            pdf.scaleBy(x: 1 / A4.scale, y: -1 / A4.scale)
            pdf.translateBy(x: -sheet.minX, y: -sheet.minY)
            pdf.clip(to: sheet)
            view.draw(sheet)
            pdf.restoreGState()
            pdf.endPDFPage()
        }
        }
        NSGraphicsContext.restoreGraphicsState()
        pdf.closePDF()
        return data as Data
    }
}

private extension DropEditor {
    /// The rule at a quotation's left, and the table of contents under each `::toc`.
    /// Paragraphs kept in Word only: a dotted line in the margin. Drawn with the background, as the
    /// text itself is clipped to its column.
    private func drawKeptInWord(_ dirty: NSRect) {
        guard let layoutManager, let textContainer, let length = textStorage?.length else { return }
        let origin = textContainerOrigin
        let tag: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 9, weight: .medium),
                                                  .foregroundColor: signalNS.withAlphaComponent(0.9)]
        let shown = shownCharacters(dirty)
        for (range, label) in slideOnly where NSMaxRange(range) <= length && NSIntersectionRange(range, shown).length > 0 {
            let glyphs = layoutManager.glyphRange(forCharacterRange: range, actualCharacterRange: nil)
            let box = layoutManager.boundingRect(forGlyphRange: glyphs, in: textContainer)
            let text = NSAttributedString(string: label, attributes: tag)
            let size = text.size()
            let at = NSPoint(x: max(2, origin.x - 6 - size.width), y: origin.y + box.minY + max(0, (min(box.height, 18) - size.height) / 2))
            if NSRect(origin: at, size: size).intersects(dirty) { text.draw(at: at) }
        }
        guard !keptInWord.isEmpty else { return }
        let dots = NSBezierPath()
        dots.lineWidth = 2
        dots.setLineDash([2, 3], count: 2, phase: 0)
        for note in keptInWord where NSMaxRange(note) <= length && NSIntersectionRange(note, shown).length > 0 {
            let glyphs = layoutManager.glyphRange(forCharacterRange: note, actualCharacterRange: nil)
            let box = layoutManager.boundingRect(forGlyphRange: glyphs, in: textContainer)
            let x = origin.x - 14
            guard NSRect(x: x - 2, y: origin.y + box.minY, width: 4, height: box.height).intersects(dirty) else { continue }
            dots.move(to: NSPoint(x: x, y: origin.y + box.minY + 3))
            dots.line(to: NSPoint(x: x, y: origin.y + box.maxY - 3))
        }
        NSColor.tertiaryLabelColor.setStroke()
        dots.stroke()
    }

    /// The characters laid out in a rectangle of the view (with some room around it), without
    /// laying out more: asking where text far below is would lay out everything up to it.
    func shownCharacters(_ dirty: NSRect) -> NSRange {
        guard let layoutManager, let textContainer else { return NSRange(location: 0, length: 0) }
        let rect = dirty.offsetBy(dx: -textContainerOrigin.x, dy: -textContainerOrigin.y).insetBy(dx: -4000, dy: -80)
        let glyphs = layoutManager.glyphRange(forBoundingRectWithoutAdditionalLayout: rect, in: textContainer)
        return layoutManager.characterRange(forGlyphRange: glyphs, actualGlyphRange: nil)
    }

    func drawQuotesAndContents(_ dirty: NSRect) {
        guard let layoutManager, let textContainer, let length = textStorage?.length else { return }
        let origin = textContainerOrigin
        let shown = shownCharacters(dirty)
        func near(_ r: NSRange) -> Bool { NSIntersectionRange(r, shown).length > 0 || NSLocationInRange(r.location, shown) }
        signalNS.withAlphaComponent(0.55).setFill()
        for line in quotes where NSMaxRange(line) <= length && near(line) {
            let glyphs = layoutManager.glyphRange(forCharacterRange: line, actualCharacterRange: nil)
            let box = layoutManager.boundingRect(forGlyphRange: glyphs, in: textContainer)
            let bar = NSRect(x: origin.x + 10, y: origin.y + box.minY + 2, width: 3, height: max(10, box.height - 9))
            if bar.intersects(dirty) { bar.fill() }
        }
        let pad = textContainer.lineFragmentPadding
        NSColor(srgbRed: 0.15, green: 0.17, blue: 0.16, alpha: 0.35).setStroke()
        for table in tables where NSMaxRange(table.rows.last!) <= length && near(NSUnionRange(table.rows.first!, table.rows.last!)) {
            let rows = table.rows.enumerated().filter { $0.offset != 1 }.map(\.element)
            let boxes = rows.map { row -> NSRect in
                // A border between cells is laid out on the row's own line; the hidden outer one is not.
                let pipes = DemoWorkspace.pipes((string as NSString).substring(with: row))
                let glyph = layoutManager.glyphIndexForCharacter(at: row.location + (pipes.count > 2 ? pipes[1] : row.length / 2))
                return layoutManager.lineFragmentRect(forGlyphAt: glyph, effectiveRange: nil)
            }
            guard let top = boxes.first?.minY, let bottom = boxes.last?.maxY else { continue }
            let left = origin.x + pad, frame = NSRect(x: left, y: origin.y + top, width: table.edges.last!, height: bottom - top)
            guard frame.intersects(dirty) else { continue }
            NSColor(srgbRed: 0.21, green: 0.36, blue: 0.29, alpha: 0.07).setFill()
            NSRect(x: left, y: origin.y + boxes[0].minY, width: table.edges.last!, height: boxes[0].height).fill()
            let path = NSBezierPath()
            path.lineWidth = 0.8
            for box in boxes { path.move(to: NSPoint(x: left, y: origin.y + box.minY)); path.line(to: NSPoint(x: left + table.edges.last!, y: origin.y + box.minY)) }
            path.move(to: NSPoint(x: left, y: origin.y + bottom)); path.line(to: NSPoint(x: left + table.edges.last!, y: origin.y + bottom))
            for x in table.edges { path.move(to: NSPoint(x: left + x, y: origin.y + top)); path.line(to: NSPoint(x: left + x, y: origin.y + bottom)) }
            path.stroke()
        }
        for (colon, number, font) in captions where colon < length && NSLocationInRange(colon, shown) {
            let glyph = layoutManager.glyphIndexForCharacter(at: colon)
            let box = layoutManager.boundingRect(forGlyphRange: NSRange(location: glyph, length: 1), in: textContainer)
            let made = label(number, font, NSColor.secondaryLabelColor)
            let at = NSPoint(x: origin.x + box.minX - made.size.width - font.pointSize * 0.25, y: origin.y + box.minY)
            if NSRect(origin: at, size: made.size).intersects(dirty) { drawLabel(made, at: at) }
        }
        for (at, number, font, missing) in refs where at < length && NSLocationInRange(at, shown) {
            let glyph = layoutManager.glyphIndexForCharacter(at: at)
            let box = layoutManager.boundingRect(forGlyphRange: NSRange(location: glyph, length: 1), in: textContainer)
            let char = (textStorage!.string as NSString).substring(with: NSRange(location: at, length: 1))
            let made = label(number, font, missing ? NSColor.systemRed : forPaper ? NSColor.black : Self.refColor)
            let point = NSPoint(x: origin.x + box.minX + label(char, font, .black).size.width, y: origin.y + box.minY)
            if NSRect(origin: point, size: made.size).intersects(dirty) { drawLabel(made, at: point) }
        }
        for (line, entries) in contents where NSMaxRange(line) <= length && line.location <= NSMaxRange(shown) {
            let glyphs = layoutManager.glyphRange(forCharacterRange: line, actualCharacterRange: nil)
            let box = layoutManager.boundingRect(forGlyphRange: glyphs, in: textContainer)
            var y = origin.y + box.minY + 4
            guard y < dirty.maxY, y + CGFloat(entries.count) * 24 + 40 > dirty.minY else { continue }
            drawLabel(label("目錄", NSFont.systemFont(ofSize: 18, weight: .semibold), NSColor.labelColor), at: NSPoint(x: origin.x, y: y))
            y += 32
            if entries.isEmpty {
                drawLabel(label("加上標題後，目錄會列在這裡", NSFont.systemFont(ofSize: 13), NSColor.tertiaryLabelColor), at: NSPoint(x: origin.x, y: y))
            }
            // Each contents row occupies 24 points. Skip rows outside a redrawn strip.
            for entry in entries {
                if y > dirty.maxY + 4 { break }
                if y + 28 < dirty.minY { y += 24; continue }
                let size: CGFloat = entry.level == 1 ? 15 : 14
                drawLabel(label(entry.text, NSFont.systemFont(ofSize: size, weight: entry.level == 1 ? .medium : .regular), NSColor.labelColor),
                          at: NSPoint(x: origin.x + CGFloat(entry.level - 1) * 22, y: y))
                y += 24
            }
        }
    }
}

private extension DropEditor {
    /// A Markdown table as a grid: borders become tabs to fitted columns, padding and the
    /// outer borders disappear, and the row under the header nearly closes.
    func layoutTable(_ rows: [NSRange], in storage: NSTextStorage, size: CGFloat, marks: SlideBlock? = nil) {
        let text = storage.string as NSString
        let regular = NSFont.systemFont(ofSize: size)
        let header = NSFont.systemFont(ofSize: size, weight: .semibold)
        let inset: CGFloat = 10
        var cells: [[(NSRange, NSRange)]] = []   // per row: (content, padded inner) in document offsets
        var widths: [CGFloat] = []
        for (index, row) in rows.enumerated() {
            let line = text.substring(with: row)
            let pipes = DemoWorkspace.pipes(line)
            var rowCells: [(NSRange, NSRange)] = []
            if pipes.count >= 2 {
                for k in 0..<(pipes.count - 1) {
                    let inner = NSRange(location: row.location + pipes[k] + 1, length: pipes[k + 1] - pipes[k] - 1)
                    let raw = text.substring(with: inner)
                    let lead = raw.prefix(while: { $0 == " " }).utf16.count
                    let trimmed = raw.trimmingCharacters(in: .whitespaces)
                    let content = NSRange(location: inner.location + lead, length: trimmed.utf16.count)
                    rowCells.append((content, inner))
                    guard index != 1 else { continue }
                    // As shown: a formatted cell's words, without the syntax around them.
                    let pieces = (marks?.marks ?? []).map { NSRange(location: marks!.start + $0.at, length: $0.len) }
                        .filter { NSIntersectionRange($0, content).length > 0 }.sorted { $0.location < $1.location }
                    let shown = pieces.isEmpty ? trimmed : pieces.map { text.substring(with: $0) }.joined()
                    let width = (shown as NSString).size(withAttributes: [.font: index == 0 ? header : regular]).width + inset * 2
                    if widths.count <= k { widths.append(56) }
                    widths[k] = max(widths[k], width)
                }
            }
            cells.append(rowCells)
        }
        let room = max(200, (textContainer?.size.width ?? 600) - 2 * (textContainer?.lineFragmentPadding ?? 5))
        let total = widths.reduce(0, +)
        if total > room { widths = widths.map { $0 * room / total } }
        var edges: [CGFloat] = [0]
        for w in widths { edges.append(edges.last! + w) }
        let style = NSMutableParagraphStyle()
        style.tabStops = edges.dropFirst().dropLast().map { NSTextTab(textAlignment: .left, location: $0 + inset) }
        style.defaultTabInterval = 0
        style.firstLineHeadIndent = inset
        style.headIndent = inset
        // Rows a little taller than the text, which sits in the middle (TextKit adds the room above).
        let line = regular.ascender - regular.descender + regular.leading
        style.minimumLineHeight = ceil(line + 12)
        style.maximumLineHeight = ceil(line + 12)
        let closed = NSMutableParagraphStyle()
        closed.maximumLineHeight = 2
        for (index, row) in rows.enumerated() {
            let body = NSRange(location: row.location, length: text.substring(with: row).trimmingCharacters(in: .newlines).utf16.count)
            if index == 1 {
                storage.addAttributes([.font: NSFont.systemFont(ofSize: 2), .paragraphStyle: closed, .canGrid: true], range: body)
                continue
            }
            storage.addAttributes([.font: index == 0 ? header : regular, .paragraphStyle: style, .baselineOffset: 6], range: body)
            let pipes = DemoWorkspace.pipes(text.substring(with: row))
            for (k, pipe) in pipes.enumerated() {
                let at = NSRange(location: row.location + pipe, length: 1)
                // Borders inside the row become tabs; the outer ones, and anything after the last, vanish.
                if k == 0 || k == pipes.count - 1 {
                    storage.addAttribute(.canGrid, value: true, range: at)
                } else {
                    storage.addAttribute(.canCell, value: true, range: at)
                }
            }
            if let last = pipes.last, row.location + last + 1 < NSMaxRange(body) {
                storage.addAttribute(.canGrid, value: true, range: NSRange(location: row.location + last + 1, length: NSMaxRange(body) - row.location - last - 1))
            }
            if let first = pipes.first, first > 0 {
                storage.addAttribute(.canGrid, value: true, range: NSRange(location: row.location, length: first))
            }
            for (content, inner) in cells[index] {
                if content.location > inner.location {
                    storage.addAttribute(.canGrid, value: true, range: NSRange(location: inner.location, length: content.location - inner.location))
                }
                if NSMaxRange(inner) > NSMaxRange(content), content.length > 0 {
                    storage.addAttribute(.canGrid, value: true, range: NSRange(location: NSMaxRange(content), length: NSMaxRange(inner) - NSMaxRange(content)))
                }
            }
        }
        // Colour, bold and the other marks on the cells' words, as in a paragraph; the syntax around
        // them recedes inside those cells only, so the borders stay the grid's.
        if let marks {
            let formatted = cells.flatMap { $0 }.map(\.0).filter { cell in
                marks.marks.contains { NSIntersectionRange(cell, NSRange(location: marks.start + $0.at, length: $0.len)).length > 0 }
            }
            format(storage, marks, size: nil, within: formatted)
        }
        tables.append((rows, edges))
    }
}

private extension DropEditor {
    /// A settings line: kept in the text, laid out as almost nothing.
    func hideSettings(_ line: NSRange, in storage: NSTextStorage) {
        let closed = NSMutableParagraphStyle()
        closed.maximumLineHeight = 2
        storage.addAttributes([.font: NSFont.systemFont(ofSize: 2), .foregroundColor: NSColor.tertiaryLabelColor,
                               .paragraphStyle: closed, .canHide: true], range: line)
    }

    /// Alignment, spacing and indents from a paragraph's settings line, in Word's units
    /// (twips, 240 to a line) at the page's scale.
    func applyParagraph(_ pairs: [(String, String)], to line: NSRange, in storage: NSTextStorage) {
        guard line.length > 0 else { return }
        let base = (storage.attribute(.paragraphStyle, at: line.location, effectiveRange: nil) as? NSParagraphStyle) ?? .default
        let style = base.mutableCopy() as! NSMutableParagraphStyle
        let points = { (twips: String) -> CGFloat? in Double(twips).map { CGFloat($0) / 20 * A4.scale } }
        var left: CGFloat = 0, first: CGFloat = 0
        for (key, value) in pairs {
            switch key {
            case "align":
                style.alignment = ["center": .center, "right": .right, "both": .justified, "justify": .justified][value] ?? .left
            case "line": if let v = Double(value) { style.lineHeightMultiple = CGFloat(v) / 240 }
            case "before": if let v = points(value) { style.paragraphSpacingBefore = v }
            case "after": if let v = points(value) { style.paragraphSpacing = v }
            case "left": left = points(value) ?? 0
            case "first": first = points(value) ?? 0
            case "hang", "hanging": first = -(points(value) ?? 0)
            case "right": style.tailIndent = -(points(value) ?? 0)
            default: break
            }
        }
        if left != 0 || first != 0 {
            style.headIndent = left
            style.firstLineHeadIndent = max(0, left + first)
        }
        storage.addAttribute(.paragraphStyle, value: style, range: line)
    }
}
