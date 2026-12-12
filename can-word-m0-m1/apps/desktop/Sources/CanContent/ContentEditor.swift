import AppKit
import SwiftUI

/// NSTextView owns selection, IME composition and undo. The draft only changes on text edits.
struct ContentEditor: NSViewRepresentable {
    @Binding var text: String
    @Binding var selection: NSRange
    let document: UUID
    let editable: Bool

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSTextView.scrollableTextView()
        guard let view = scroll.documentView as? NSTextView else { return scroll }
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
        view.setAccessibilityLabel("正文編輯器")
        return scroll
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        guard let view = scroll.documentView as? NSTextView else { return }
        let coordinator = context.coordinator
        coordinator.parent = self
        view.isEditable = editable
        let changedPage = coordinator.document != document
        // Updating a SwiftUI binding must not reset an active IME composition.
        if !changedPage && view.hasMarkedText() { return }
        guard changedPage || !view.string.utf8.elementsEqual(text.utf8) else { return }
        coordinator.updating = true
        defer { coordinator.updating = false }
        if changedPage {
            coordinator.document = document
            view.undoManager?.removeAllActions()
            scroll.contentView.scroll(to: .zero)
            scroll.reflectScrolledClipView(scroll.contentView)
        }
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = 8
        let attributes: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 16),
            .foregroundColor: NSColor(srgbRed: 0.17, green: 0.20, blue: 0.17, alpha: 1),
            .paragraphStyle: paragraph
        ]
        view.textStorage?.setAttributedString(NSAttributedString(string: text, attributes: attributes))
        view.typingAttributes = attributes
        view.insertionPointColor = NSColor(srgbRed: 0.21, green: 0.36, blue: 0.29, alpha: 1)
        if changedPage {
            view.setSelectedRange(selection)
            if selection.length > 0 { view.scrollRangeToVisible(selection) }
        }
    }

    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: ContentEditor
        var document: UUID?
        var updating = false

        init(_ parent: ContentEditor) { self.parent = parent }

        func textDidChange(_ notification: Notification) {
            guard !updating, let view = notification.object as? NSTextView, !view.hasMarkedText() else { return }
            parent.text = view.string
            parent.selection = view.selectedRange()
        }

        func textViewDidChangeSelection(_ notification: Notification) {
            guard !updating, let view = notification.object as? NSTextView, !view.hasMarkedText() else { return }
            parent.selection = view.selectedRange()
        }
    }
}
