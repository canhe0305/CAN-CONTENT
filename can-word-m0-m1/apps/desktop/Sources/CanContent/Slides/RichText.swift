import AppKit
import SwiftUI
import CanContentKit
import CanContentCore

/// Slide text drawn from the runs the conversion module reads (the same reading as Word), so the
/// slide never interprets Markdown on its own. AppKit, so Chinese italic can be slanted.
struct RichLabel: NSViewRepresentable {
    let spans: [SlideSpan]
    let size: CGFloat
    let heading: Bool
    var look: SlideTheme = .plain
    var align: String? = nil
    /// View points per slide point, for words in their own size.
    var scale: CGFloat = 1
    /// The width the words wrap at, in slide points (`SlideWords.wrap`).
    var wrap: CGFloat? = nil

    final class Coordinator { var shown: ([SlideSpan], CGFloat, Bool, SlideTheme, String?, CGFloat)? }
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> SlideWords { SlideWords() }

    func updateNSView(_ view: SlideWords, context: Context) {
        sync(view, context)
    }

    private func sync(_ view: SlideWords, _ context: Context) {
        // The words are laid out in slide points, once; a new width of the slide only scales them
        // (`SlideWords.scale`). Laid out again only when they change.
        // Rounded: the size given is the slide's size times the scale, and dividing back is not exact.
        let points = (size / max(0.01, scale) * 100).rounded() / 100
        view.scale = scale
        view.wrap = wrap
        if let shown = context.coordinator.shown, shown.0 == spans, shown.1 == points, shown.2 == heading, shown.3 == look, shown.4 == align { return }
        context.coordinator.shown = (spans, points, heading, look, align, 1)
        view.text = slideWords(spans, points: points, heading: heading, look: look, align: align)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView view: SlideWords, context: Context) -> CGSize? {
        sync(view, context)
        let width = proposal.width ?? 400
        return CGSize(width: width, height: view.height(width))
    }

    /// The words with their first baseline where it is, so a bullet or a number beside them sits on
    /// it (SwiftUI does not ask an AppKit view where its baseline is).
    var lined: some View {
        let points = (size / max(0.01, scale) * 100).rounded() / 100
        let base = RichLabel.baseline(spans, points, heading, look, align) * scale
        return alignmentGuide(.firstTextBaseline) { _ in base }
    }

    @MainActor private static var byText: [NSAttributedString: CGFloat] = [:]
    /// The first baseline of `text`, kept for the next time the same words come.
    @MainActor static func cachedBaseline(of text: NSAttributedString) -> CGFloat {
        if let known = byText[text] { return known }
        let b = slideFirstBaseline(of: text)
        if byText.count > 2000 { byText = [:] }
        byText[text] = b
        return b
    }

    private struct Key: Hashable { let spans: [SlideSpan]; let points: CGFloat; let heading: Bool; let look: SlideTheme; let align: String? }
    @MainActor private static var baselines: [Key: CGFloat] = [:]

    /// The first baseline of the words, in slide points.
    @MainActor static func baseline(_ spans: [SlideSpan], _ points: CGFloat, _ heading: Bool, _ look: SlideTheme, _ align: String?) -> CGFloat {
        let key = Key(spans: spans, points: points, heading: heading, look: look, align: align)
        if let known = baselines[key] { return known }
        let text = slideWords(spans, points: points, heading: heading, look: look, align: align)
        let b = slideFirstBaseline(of: text)
        if baselines.count > 2000 { baselines = [:] }
        baselines[key] = b
        return b
    }
}

/// A slide's words, drawn into the view's layer as a picture of them (as a wrapping label lays
/// them out, 2 points in from each side). It is drawn whenever its layer is, wherever it is: in
/// sight or not, so a slide laid out below the pane (`belowFold`) has its words too.
/// Slide words laid out by TextKit, kept: the glyphs are made once, and a new width only breaks
/// the lines again. Measured and drawn by the same layout. Used by one thread at a time: made and
/// laid out ahead on another, then handed to the main thread (`WordsAhead`).
final class WordsKit: @unchecked Sendable {
    let storage: NSTextStorage
    let manager = NSLayoutManager()
    let container = NSTextContainer(size: CGSize(width: 100, height: CGFloat.greatestFiniteMagnitude))
    init(_ text: NSAttributedString) {
        storage = NSTextStorage(attributedString: text)
        container.lineFragmentPadding = 0
        manager.addTextContainer(container)
        storage.addLayoutManager(manager)
    }

    /// Lays the words out `wide` slide points wide; the height they take.
    func lay(_ wide: CGFloat) -> CGFloat {
        let w = wide.isFinite ? min(wide, 1e7) : 1e7
        if container.size.width != w { container.size = CGSize(width: w, height: .greatestFiniteMagnitude) }
        manager.ensureLayout(for: container)
        return manager.usedRect(for: container).height
    }
}

final class SlideWords: Baked {
    /// The words in slide points; shown `scale` times as large.
    var text = NSAttributedString() {
        didSet { if text != oldValue { heights = [:]; baseline = nil; kit = nil; needsDisplay = true } }
    }
    /// View points per slide point.
    var scale: CGFloat = 1 {
        didSet { if scale != oldValue { needsDisplay = true } }
    }
    /// The width the words wrap at, in slide points, worked out from the box on the slide: then the
    /// lines break at the same words at every size of the slide, whatever the view's width comes to
    /// on the pixels. Nil: from the view's width.
    var wrap: CGFloat? {
        didSet { if wrap != oldValue { needsDisplay = true } }
    }
    nonisolated static let inset: CGFloat = 2
    /// Heights in slide points, by width in slide points: the same at every size of the slide.
    private var heights: [Int: CGFloat] = [:]

    override var isFlipped: Bool { true }

    /// The width in slide points the words wrap at, in a view `width` points wide: 2 slide points
    /// in from each side, so at every size of the slide the words wrap the same.
    private func points(_ width: CGFloat) -> CGFloat { wrap ?? Self.points(width, scale: scale) }

    func height(_ width: CGFloat) -> CGFloat {
        let wide = points(width)
        // A slide point's width either way is the same wrapping.
        let key = Self.key(wide)
        let h: CGFloat
        if let known = heights[key] { h = known } else {
            h = laid(wide).height
            if heights.count > 16 { heights = [:] }
            heights[key] = h
        }
        return ceil(h * scale)
    }

    private var kit: WordsKit?

    /// The layout at `wide` slide points: its manager and the height it takes.
    private func laid(_ wide: CGFloat) -> (manager: NSLayoutManager, container: NSTextContainer, height: CGFloat) {
        let k = kit ?? WordsKit(text)
        kit = k
        return (k.manager, k.container, k.lay(wide))
    }

    /// Takes words laid out ahead (`WordsAhead`): the same as setting `text` and measuring at the
    /// width they were laid out at, done already.
    func take(_ ready: WordsAhead.Ready) {
        text = ready.text
        kit = ready.kit
        baseline = ready.baseline
        heights[Self.key(ready.wide)] = ready.height
    }

    private static func key(_ wide: CGFloat) -> Int { wide.isFinite ? Int((min(wide, 1e7) * 2).rounded()) : -1 }
    /// The width in slide points the words wrap at, for words `width` view points wide shown
    /// `scale` times as large.
    nonisolated static func points(_ width: CGFloat, scale: CGFloat) -> CGFloat { max(1, width / max(0.01, scale) - inset * 2) }

    override func setFrameSize(_ size: NSSize) {
        let changed = size != frame.size
        super.setFrameSize(size)
        if changed { needsDisplay = true }
    }

    /// The first line's baseline, in view points: a bullet or a number beside the words sits on it.
    private var baseline: CGFloat?
    func firstBaseline() -> CGFloat {
        if let baseline { return baseline * scale }
        let b = text.length == 0 ? 0 : RichLabel.cachedBaseline(of: text)
        baseline = b
        return b * scale
    }

    /// Where each line starts, as laid out in a view `width` points wide (for the checks: the same
    /// at every size of the slide).
    func lineStarts(_ width: CGFloat) -> [Int] {
        let (manager, container, _) = laid(points(width))
        var starts: [Int] = []
        manager.enumerateLineFragments(forGlyphRange: manager.glyphRange(for: container)) { _, _, _, glyphs, _ in
            starts.append(manager.characterIndexForGlyph(at: glyphs.location))
        }
        return starts
    }

    override class var drawsInStrips: Bool { false }

    override func render(scale: CGFloat) -> CGImage? {
        guard text.length > 0, let context = Self.context(bounds.size, scale: scale, space: window?.colorSpace?.cgColorSpace) else { return nil }
        context.translateBy(x: 0, y: bounds.height)
        context.scaleBy(x: 1, y: -1)
        // In slide points, scaled to the view.
        context.scaleBy(x: self.scale, y: self.scale)
        context.translateBy(x: Self.inset, y: 0)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: true)
        let (manager, container, _) = laid(points(bounds.width))
        effectiveAppearance.performAsCurrentDrawingAppearance {
            let glyphs = manager.glyphRange(for: container)
            manager.drawBackground(forGlyphRange: glyphs, at: .zero)
            manager.drawGlyphs(forGlyphRange: glyphs, at: .zero)
        }
        NSGraphicsContext.restoreGraphicsState()
        return context.makeImage()
    }
}

/// The text view of a slide box being edited: formatted as on the slide, Return for a new line,
/// Esc to finish. Format commands change the selected words.
final class SlideTextView: NSTextView, SlideWordsEditor {
    var size: CGFloat = 19
    var heading = false
    var look = SlideTheme.plain
    var align: NSTextAlignment = .natural
    var scale: CGFloat = 1
    var changed: (() -> Void)?
    /// Split this box at the caret: `(leftMarkdown, rightMarkdown, restToNotes)`.
    var onSplit: ((String, String, Bool) -> Void)?

    /// The size of the words selected (or about to be typed), in slide points; nil when it is the
    /// paragraph's own.
    var pickedSize: Int? {
        let at = selectedRange(), length = textStorage?.length ?? 0
        let marks = at.length > 0 && at.location < length
            ? textStorage?.attribute(.slideMarks, at: at.location, effectiveRange: nil) as? String
            : typingAttributes[.slideMarks] as? String
        return SlideSpan(text: "", marks: marks ?? "").size
    }

    /// The text as runs with their marks.
    var runs: [SlideSpan] {
        guard let storage = textStorage else { return [] }
        var out: [SlideSpan] = []
        storage.enumerateAttribute(.slideMarks, in: NSRange(location: 0, length: storage.length)) { value, range, _ in
            out.append(SlideSpan(text: (storage.string as NSString).substring(with: range), marks: value as? String ?? ""))
        }
        return out
    }

    func apply(_ style: SlideStyle) {
        guard let storage = textStorage else { return }
        let picked = selectedRange()
        if picked.length == 0 {
            // Nothing selected: what is typed next.
            var marks = SlideSpan(text: "", marks: typingAttributes[.slideMarks] as? String ?? "")
            style.set(&marks, !style.on(marks) || style.replaces)
            typingAttributes = slideAttributes(marks, size: size, heading: heading, look: look, align: align, scale: scale)
            return
        }
        var all = true
        storage.enumerateAttribute(.slideMarks, in: picked) { value, _, _ in
            if !style.on(SlideSpan(text: "", marks: value as? String ?? "")) { all = false }
        }
        let value = style.replaces || !all
        guard shouldChangeText(in: picked, replacementString: nil) else { return }
        storage.beginEditing()
        storage.enumerateAttribute(.slideMarks, in: picked) { old, range, _ in
            var marks = SlideSpan(text: "", marks: old as? String ?? "")
            style.set(&marks, value)
            storage.setAttributes(slideAttributes(marks, size: size, heading: heading, look: look, align: align, scale: scale), range: range)
        }
        storage.endEditing()
        didChangeText()
        setSelectedRange(picked)
    }

    // Pasted text takes the look of the box, not of where it came from.
    override func paste(_ sender: Any?) { pasteAsPlainText(sender) }

    // Formatting comes from the format bar alone: the system font and colour panels would change
    // only how the box looks while editing, and nothing would be saved.
    override func changeColor(_ sender: Any?) {}
    override func changeFont(_ sender: Any?) {}
    override func changeAttributes(_ sender: Any?) {}
    /// Markdown before and after the caret, when both sides hold non-whitespace text.
    private func splitParts() -> (String, String)? {
        guard let storage = textStorage, storage.length > 0 else { return nil }
        let at = selectedRange().location
        guard at > 0, at < storage.length else { return nil }
        var leftRuns: [SlideSpan] = []
        var rightRuns: [SlideSpan] = []
        let ns = storage.string as NSString
        storage.enumerateAttribute(.slideMarks, in: NSRange(location: 0, length: storage.length)) { value, range, _ in
            let marks = value as? String ?? ""
            let end = NSMaxRange(range)
            if end <= at {
                leftRuns.append(SlideSpan(text: ns.substring(with: range), marks: marks))
            } else if range.location >= at {
                rightRuns.append(SlideSpan(text: ns.substring(with: range), marks: marks))
            } else {
                let l = NSRange(location: range.location, length: at - range.location)
                let r = NSRange(location: at, length: end - at)
                leftRuns.append(SlideSpan(text: ns.substring(with: l), marks: marks))
                rightRuns.append(SlideSpan(text: ns.substring(with: r), marks: marks))
            }
        }
        let left = SlideSpan.markup(leftRuns).trimmingCharacters(in: .whitespacesAndNewlines)
        let right = SlideSpan.markup(rightRuns).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !left.isEmpty, !right.isEmpty else { return nil }
        return (left, right)
    }

    @objc private func splitIntoBox() {
        guard let (left, right) = splitParts() else { return }
        onSplit?(left, right, false)
    }

    @objc private func splitToNotes() {
        guard let (left, right) = splitParts() else { return }
        onSplit?(left, right, true)
    }

    override func keyDown(with event: NSEvent) {
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        if (event.keyCode == 36 || event.keyCode == 76), flags.contains(.command), !hasMarkedText(), let (left, right) = splitParts() {
            onSplit?(left, right, flags.contains(.option))
            return
        }
        super.keyDown(with: event)
    }

    override func menu(for event: NSEvent) -> NSMenu? {
        guard let menu = super.menu(for: event) else { return nil }
        let panels: Set<Selector> = [#selector(NSFontManager.orderFrontFontPanel(_:)), #selector(NSApplication.orderFrontColorPanel(_:))]
        for item in menu.items.reversed() {
            if let sub = item.submenu, sub.items.contains(where: { $0.action.map(panels.contains) == true }) { menu.removeItem(item) }
        }
        if onSplit != nil, splitParts() != nil {
            let toBox = NSMenuItem(title: "在此處拆成另一個文字框（⌘↩）", action: #selector(splitIntoBox), keyEquivalent: "")
            toBox.target = self
            let toNotes = NSMenuItem(title: "將游標後移進講者備註（⌥⌘↩）", action: #selector(splitToNotes), keyEquivalent: "")
            toNotes.target = self
            menu.insertItem(NSMenuItem.separator(), at: 0)
            menu.insertItem(toNotes, at: 0)
            menu.insertItem(toBox, at: 0)
        }
        return menu
    }
}

/// SwiftUI host of SlideTextView.
struct SlideEditor: NSViewRepresentable {
    let spans: [SlideSpan]
    let size: CGFloat
    let heading: Bool
    let look: SlideTheme
    let align: String?
    var scale: CGFloat = 1
    /// The box's text as Markdown, and as plain words.
    let save: (String, String) -> Void
    let done: () -> Void
    var split: ((String, String, Bool) -> Void)? = nil

    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: SlideEditor
        init(_ parent: SlideEditor) { self.parent = parent }
        func textDidChange(_ note: Notification) {
            guard let view = note.object as? SlideTextView else { return }
            parent.save(SlideSpan.markup(view.runs), view.string)
        }
        func textDidEndEditing(_ note: Notification) { parent.done() }
        func textView(_ view: NSTextView, doCommandBy selector: Selector) -> Bool {
            if selector == #selector(NSResponder.cancelOperation(_:)) { parent.done(); return true }
            return false
        }
    }
    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView view: SlideTextView, context: Context) -> CGSize? {
        let width = proposal.width ?? 400
        guard let container = view.textContainer, let manager = view.layoutManager else { return nil }
        container.containerSize = NSSize(width: width, height: .greatestFiniteMagnitude)
        manager.ensureLayout(for: container)
        return CGSize(width: width, height: max(size * 1.3, manager.usedRect(for: container).height))
    }

    func makeNSView(context: Context) -> SlideTextView {
        let view = SlideTextView()
        view.isRichText = true
        view.usesFontPanel = false
        view.importsGraphics = false
        view.allowsUndo = true
        view.drawsBackground = false
        view.textContainerInset = .zero
        view.textContainer?.lineFragmentPadding = 0
        view.textContainer?.widthTracksTextView = true
        view.isVerticallyResizable = true
        view.delegate = context.coordinator
        view.onSplit = split
        configure(view)
        let text = NSMutableAttributedString()
        let runs = spans.isEmpty ? [SlideSpan(text: "")] : spans
        for run in runs {
            text.append(NSAttributedString(string: run.text, attributes: slideAttributes(run, size: size, heading: heading, look: look, align: view.align, scale: scale)))
        }
        view.textStorage?.setAttributedString(text)
        view.typingAttributes = slideAttributes(runs.last ?? SlideSpan(text: ""), size: size, heading: heading, look: look, align: view.align, scale: scale)
        DispatchQueue.main.async {
            view.window?.makeFirstResponder(view)
            view.setSelectedRange(NSRange(location: (view.string as NSString).length, length: 0))
        }
        return view
    }

    func updateNSView(_ view: SlideTextView, context: Context) {
        context.coordinator.parent = self
        view.onSplit = split
        // Alignment changed from the toolbar while editing.
        let next = slideAlignment(align)
        if view.align != next, let storage = view.textStorage {
            configure(view)
            let paragraph = NSMutableParagraphStyle()
            paragraph.alignment = next
            storage.addAttribute(.paragraphStyle, value: paragraph, range: NSRange(location: 0, length: storage.length))
        }
    }

    private func configure(_ view: SlideTextView) {
        (view.size, view.heading, view.look, view.align, view.scale) = (size, heading, look, slideAlignment(align), scale)
    }
}

/// A list item's bullet or an ordered item's number, beside its words: in the font of the words,
/// numbers all as wide. Its width (on the pixels, rounded up) and baseline are given here, so the
/// card that edits and the card at rest put it, and the words after it, in the same place.
struct ListMark {
    let text: NSAttributedString
    let width: CGFloat
    let baseline: CGFloat

    init?(_ b: SlideBlock, font: NSFont, colour: NSColor) {
        guard b.role == "list" || b.role == "number" else { return nil }
        var f = font
        if b.role == "number" {
            f = NSFont(descriptor: font.fontDescriptor.addingAttributes([.featureSettings: [[
                NSFontDescriptor.FeatureKey.typeIdentifier: kNumberSpacingType,
                NSFontDescriptor.FeatureKey.selectorIdentifier: kMonospacedNumbersSelector,
            ]]]), size: font.pointSize) ?? font
        }
        text = NSAttributedString(string: b.role == "list" ? "•" : "\(b.number).", attributes: [.font: f, .foregroundColor: colour])
        width = (text.size().width * 2).rounded(.up) / 2
        baseline = f.ascender
    }
}
