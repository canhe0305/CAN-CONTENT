import AppKit
import SwiftUI

/// NSTextView owns selection, IME composition and undo. The draft only changes on text edits.
struct ContentEditor: NSViewRepresentable {
    @Binding var text: String
    @Binding var selection: NSRange
    let document: UUID
    let editable: Bool
    let model: DemoWorkspace

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSScrollView()
        scroll.hasVerticalScroller = true
        let view = DropEditor(frame: NSRect(x:0,y:0,width:480,height:400))
        view.isVerticallyResizable = true
        view.isHorizontallyResizable = false
        view.minSize = .zero
        view.maxSize = NSSize(width:CGFloat.greatestFiniteMagnitude,height:CGFloat.greatestFiniteMagnitude)
        view.autoresizingMask = [.width]
        view.textContainer?.containerSize = NSSize(width:480,height:CGFloat.greatestFiniteMagnitude)
        view.textContainer?.widthTracksTextView = true
        scroll.documentView = view
        view.workspace = model
        scroll.borderType = .noBorder
        scroll.drawsBackground = false
        scroll.autohidesScrollers = true
        scroll.scrollerStyle = .overlay
        view.delegate = context.coordinator
        view.drawsBackground = false
        view.isRichText = false
        view.allowsUndo = true
        view.isAutomaticQuoteSubstitutionEnabled = false
        view.isAutomaticDashSubstitutionEnabled = false
        view.isAutomaticTextReplacementEnabled = false
        view.textContainerInset = NSSize(width: 30, height: 22)
        view.registerForDraggedTypes(view.registeredDraggedTypes + [.fileURL])
        view.setAccessibilityLabel("正文編輯器")
        return scroll
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        guard let view = scroll.documentView as? DropEditor else { return }
        let coordinator = context.coordinator
        coordinator.parent = self
        view.isEditable = editable
        let changedPage = coordinator.document != document
        // Updating a SwiftUI binding must not reset an active IME composition.
        if !changedPage && view.hasMarkedText() { return }
        let contentChanged = changedPage || !view.string.utf8.elementsEqual(text.utf8)
        if !contentChanged {
            _ = model.media.projection
            if !view.figures.isEmpty { view.needsDisplay = true }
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
            view.undoManager?.removeAllActions()
            scroll.contentView.scroll(to: .zero)
            scroll.reflectScrolledClipView(scroll.contentView)
        }
        if !changedPage {
            view.breakUndoCoalescing()
            view.undoManager?.removeAllActions(withTarget: view)
        }
        view.string = text
        view.style(model.slidePlan)
        view.insertionPointColor = NSColor(srgbRed: 0.21, green: 0.36, blue: 0.29, alpha: 1)
        if NSMaxRange(selection) <= text.utf16.count {
            view.setSelectedRange(selection)
            view.scrollRangeToVisible(selection)
        }
    }

    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: ContentEditor
        var document: UUID?
        var updating = false

        init(_ parent: ContentEditor) { self.parent = parent }

        func textDidChange(_ notification: Notification) {
            guard !updating, let view = notification.object as? NSTextView, !view.hasMarkedText() else { return }
            updating = true
            defer { updating = false }
            parent.text = view.string
            (view as? DropEditor)?.style(parent.model.slidePlan)
            parent.selection = view.selectedRange()
        }

        func textViewDidChangeSelection(_ notification: Notification) {
            guard !updating, let view = notification.object as? NSTextView, !view.hasMarkedText() else { return }
            parent.selection = view.selectedRange()
        }
    }
}

/// Format the original characters so references, undo and native input keep UTF-16 positions.
private final class DropEditor: NSTextView {
    weak var workspace: DemoWorkspace?

    var figures: [(NSRange, String)] = []

    func style(_ plan: SlidePlan) {
        guard let storage = textStorage else { return }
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
        storage.beginEditing()
        storage.setAttributes(attributes, range: NSRange(location: 0, length: storage.length))
        for page in plan.pages {
            for b in page where b.end <= storage.length {
                if b.placed && b.role != "image" {
                    // The slide position comment stays in the text but out of the way.
                    var end = NSMaxRange((storage.string as NSString).lineRange(for: NSRange(location: b.end, length: 0)))
                    while end > b.end, let c = Unicode.Scalar((storage.string as NSString).character(at: end - 1)),
                          c == "\n" || c == "\r" { end -= 1 }
                    storage.addAttributes([.foregroundColor: NSColor.tertiaryLabelColor, .font: NSFont.systemFont(ofSize: 9)],
                                          range: NSRange(location: b.end, length: end - b.end))
                }
                if b.bold || b.role == "list" || b.role == "number" {
                    let prefix = b.start - b.source
                    let marker = NSRange(location: b.start - prefix, length: prefix)
                    storage.addAttributes([.foregroundColor: NSColor.secondaryLabelColor,
                                           .font: NSFont.systemFont(ofSize: 12)], range: marker)
                    if b.bold && b.length > 0 {
                        let size = b.role == "h1" ? style[0] * 0.7 : b.role == "h2" ? style[1] * 0.72 : (style[1] + style[2]) * 0.38
                        storage.addAttribute(.font, value: NSFont.systemFont(ofSize: size, weight: .semibold),
                                             range: NSRange(location: b.start, length: b.length))
                    }
                } else if b.role == "image", let path = b.imagePath {
                    let span = NSRange(location: b.start, length: b.length)
                    let style = NSMutableParagraphStyle()
                    style.paragraphSpacing = 154
                    storage.addAttributes([.font: NSFont.systemFont(ofSize: 10),
                                           .foregroundColor: NSColor.secondaryLabelColor, .paragraphStyle: style], range: span)
                    figures.append((span,path))
                }
                // After the heading font, so emphasis inside a heading keeps its size.
                if b.role != "image" && b.length > 0 && b.text.contains("*") {
                    emphasize(storage, from: b.start, text: b.text, size: b.bold ? nil : bodySize)
                }
            }
        }
        // The style line is settings, not prose.
        let text = storage.string as NSString
        var at = 0
        while at < text.length {
            let line = text.lineRange(for: NSRange(location: at, length: 0))
            let value = text.substring(with: line)
            if value.hasPrefix("<!-- can:style ") || value.trimmingCharacters(in: .whitespacesAndNewlines) == "<!-- can:page -->" {
                storage.addAttributes([.foregroundColor: NSColor.tertiaryLabelColor, .font: NSFont.systemFont(ofSize: 9)], range: line)
            }
            at = NSMaxRange(line)
        }
        storage.endEditing()
        typingAttributes = attributes
        needsDisplay = true
    }

    /// Bold and italic for `**…**` and `*…*`, with the markers dimmed. Unbalanced markers stay plain.
    private func emphasize(_ storage: NSTextStorage, from start: Int, text: String, size: CGFloat?) {
        let units = Array(text.utf16)
        let star = UInt16(UInt8(ascii: "*"))
        var spans: [(NSRange, Bool, Bool)] = [], marks: [NSRange] = []
        var bold = false, italic = false, from = 0, i = 0
        while i < units.count {
            if units[i] == star {
                if from < i { spans.append((NSRange(location: from, length: i - from), bold, italic)) }
                let double = i + 1 < units.count && units[i + 1] == star
                marks.append(NSRange(location: i, length: double ? 2 : 1))
                if double { bold.toggle() } else { italic.toggle() }
                i += double ? 2 : 1
                from = i
            } else { i += 1 }
        }
        guard !bold && !italic else { return }
        let fonts = NSFontManager.shared
        for (range, b, it) in spans where b || it {
            let span = NSRange(location: start + range.location, length: range.length)
            guard NSMaxRange(span) <= storage.length else { continue }
            var font = (storage.attribute(.font, at: span.location, effectiveRange: nil) as? NSFont) ?? NSFont.systemFont(ofSize: size ?? 16)
            if b { font = fonts.convert(font, toHaveTrait: .boldFontMask) }
            if it { font = fonts.convert(font, toHaveTrait: .italicFontMask) }
            storage.addAttribute(.font, value: font, range: span)
            // Chinese fonts have no italic face; slant the glyphs instead.
            if it { storage.addAttribute(.obliqueness, value: 0.2, range: span) }
        }
        // The markers stay in the text (Markdown) but recede: small and faint.
        for m in marks where start + NSMaxRange(m) <= storage.length {
            storage.addAttributes([.foregroundColor: NSColor.quaternaryLabelColor, .font: NSFont.systemFont(ofSize: 8)],
                                  range: NSRange(location: start + m.location, length: m.length))
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)
        guard !figures.isEmpty, !hasMarkedText(), let layoutManager, let textContainer else { return }
        for (span,path) in figures where NSMaxRange(span) <= (textStorage?.length ?? 0) {
            let glyphs = layoutManager.glyphRange(forCharacterRange: span, actualCharacterRange: nil)
            let label = layoutManager.boundingRect(forGlyphRange: glyphs, in: textContainer)
            let top = textContainerOrigin.y + label.maxY + 5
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
        if isEditable, let model=workspace, model.canWrite,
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
