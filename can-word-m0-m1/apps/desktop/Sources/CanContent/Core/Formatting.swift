import AppKit
import SwiftUI
import CanContentKit

/// Formatting shared by the Word and Slides views. Everything is plain Markdown that CAN WORD
/// reads, so both views, PPTX and DOCX agree: `**bold**`, `*italic*`, `~~strike~~`, `<u>`,
/// `<sup>`, `<sub>`, colour spans, links, `1.` lists, and one style line for sizes.
extension DemoWorkspace {
    /// The current paragraph as (line range without the newline, text range after any prefix and before any position marker).
    /// The text of the block holding the caret: anywhere from its first character to the end of its
    /// last line, so a paragraph over several lines (or a slide box being edited) is found too.
    private func paragraph() -> NSRange? {
        let at = selection.location
        guard at <= draft.utf16.count else { return nil }
        let block = slidePlan.pages.joined().first { $0.role != "image" && $0.length > 0 && $0.source <= at && at <= $0.end }
        return block.map { NSRange(location: $0.start, length: $0.length) }
    }

    /// The selection, or the whole current paragraph's text when nothing is selected.
    private func target() -> NSRange? {
        if selection.length > 0 { return NSMaxRange(selection) <= draft.utf16.count ? selection : nil }
        return paragraph()
    }

    /// Wrap the selection, or the whole current paragraph when nothing is selected, in a marker; unwrap if already wrapped.
    package func toggleInline(_ marker: String) { toggleWrap(marker, marker) }

    /// Wrap in an opening and closing mark (`~~…~~`, `<u>…</u>`); unwrap when the text is
    /// already wrapped, inside or just outside the selection.
    package func toggleWrap(_ open: String, _ close: String) {
        guard canWrite else { return }
        // On a slide: the words where they are kept (the paper's, or the slide's own).
        if let style = SlideStyle(open), slideFormat(style, word: { toggleWrap(open, close) }, { Self.wrapping($0, $1, open, close) }) { return }
        if fanOut({ toggleWrap(open, close) }) { return }
        // A slide text field that is being edited shows raw Markdown; end editing so the result shows.
        formatEpoch += 1
        guard let target = target() else { return }
        let (text, picked) = Self.wrapping(draft, target, open, close)
        draft = text
        selection = picked
    }

    /// Wrap a range of Markdown in marks, or take them off when they are there; returns the text and
    /// the range of the formatted words.
    static func wrapping(_ text: String, _ target: NSRange, _ open: String, _ close: String) -> (String, NSRange) {
        let source = text as NSString
        let (o, c) = (open.utf16.count, close.utf16.count)
        let inner = source.substring(with: target)
        // `*` must not mistake `**bold**` for italic.
        let single = open == "*" && close == "*"
        let wrappedInside = inner.hasPrefix(open) && inner.hasSuffix(close) && inner.utf16.count >= o + c
            && !(single && inner.hasPrefix("**") && !inner.hasPrefix("***"))
        if wrappedInside {
            let plain = String(inner.dropFirst(open.count).dropLast(close.count))
            return (source.replacingCharacters(in: target, with: plain), NSRange(location: target.location, length: plain.utf16.count))
        } else if target.location >= o, NSMaxRange(target) + c <= source.length,
                  source.substring(with: NSRange(location: target.location - o, length: o)) == open,
                  source.substring(with: NSRange(location: NSMaxRange(target), length: c)) == close {
            let outer = NSRange(location: target.location - o, length: target.length + o + c)
            return (source.replacingCharacters(in: outer, with: inner), NSRange(location: outer.location, length: target.length))
        }
        return (source.replacingCharacters(in: target, with: open + inner + close), NSRange(location: target.location + o, length: target.length))
    }

    /// Superscript and subscript exclude each other: switching replaces the other one.
    package func toggleScript(_ tag: String) {
        if slideFormat(tag == "sup" ? .sup : .sub, word: { toggleScript(tag) }, { Self.wrapping($0, $1, "<\(tag)>", "</\(tag)>") }) { return }
        if fanOut({ toggleScript(tag) }) { return }
        let other = tag == "sup" ? "sub" : "sup"
        if let target = target() {
            let source = draft as NSString
            let (open, close) = ("<\(other)>", "</\(other)>")
            let inner = source.substring(with: target)
            let inside = inner.hasPrefix(open) && inner.hasSuffix(close)
            let around = target.location >= open.utf16.count && NSMaxRange(target) + close.utf16.count <= source.length
                && source.substring(with: NSRange(location: target.location - open.utf16.count, length: open.utf16.count)) == open
                && source.substring(with: NSRange(location: NSMaxRange(target), length: close.utf16.count)) == close
            if inside || around { toggleWrap(open, close) }
        }
        toggleWrap("<\(tag)>", "</\(tag)>")
    }

    /// Make the selection a link, ready for the address: `[text](https://)` with the address
    /// selected. A selected address links to itself. A selected link becomes plain text again.
    package func toggleLink() {
        guard canWrite else { return }
        formatEpoch += 1
        guard let target = target() else { return }
        let source = draft as NSString
        let inner = source.substring(with: target)
        if inner.hasPrefix("["), inner.hasSuffix(")"), let mid = inner.range(of: "](") {
            let text = String(inner[inner.index(after: inner.startIndex)..<mid.lowerBound])
            draft = source.replacingCharacters(in: target, with: text)
            selection = NSRange(location: target.location, length: text.utf16.count)
            return
        }
        let address = inner.hasPrefix("http://") || inner.hasPrefix("https://") || inner.hasPrefix("mailto:")
        let url = address ? inner : "https://"
        let link = "[\(inner)](\(url))"
        draft = source.replacingCharacters(in: target, with: link)
        selection = address ? NSRange(location: target.location, length: link.utf16.count)
            : NSRange(location: target.location + inner.utf16.count + 3, length: url.utf16.count)
    }

    /// Colour the selection (nil removes it); a coloured selection is recoloured, not nested.
    package func setColor(_ hex: String?) {
        guard canWrite else { return }
        if slideFormat(.color(hex.flatMap { Int($0, radix: 16) }), word: { setColor(hex) }, { Self.colouring($0, $1, hex) }) { return }
        if fanOut({ setColor(hex) }) { return }
        formatEpoch += 1
        guard let target = target() else { return }
        let (text, picked) = Self.colouring(draft, target, hex)
        draft = text
        selection = picked
    }

    /// Colour a range of Markdown (nil removes it); returns the text and the range of the words.
    static func colouring(_ text: String, _ range: NSRange, _ hex: String?) -> (String, NSRange) {
        styling(text, range, property: "color", pattern: "#[0-9A-Fa-f]{6}", value: hex.map { "#" + $0 })
    }

    /// Give a range of Markdown its own point size (nil: the paragraph's size again).
    static func sizing(_ text: String, _ range: NSRange, _ points: Int?) -> (String, NSRange) {
        styling(text, range, property: "font-size", pattern: #"[0-9]+(\.[0-9]+)?pt"#, value: points.map { "\($0)pt" })
    }

    /// One `<span style="property:value">` around a range: an old one inside or just around the
    /// selection is replaced, not nested; a nil value takes it off.
    static func styling(_ text: String, _ range: NSRange, property: String, pattern: String, value: String?) -> (String, NSRange) {
        var target = range
        let source = text as NSString
        let close = "</span>"
        let open = #"<span style=""# + property + ":" + pattern + #"">"#
        var inner = source.substring(with: target)
        if inner.hasSuffix(close), let head = inner.range(of: "^" + open, options: .regularExpression) {
            // Styled inside the selection: take the old value off.
            inner = String(inner[head.upperBound...].dropLast(close.count))
        } else if let head = source.substring(to: target.location).range(of: open + "$", options: .regularExpression),
                  NSMaxRange(target) + close.utf16.count <= source.length,
                  source.substring(with: NSRange(location: NSMaxRange(target), length: close.utf16.count)) == close {
            // Styled just around the selection.
            let o = source.substring(to: target.location)[head].utf16.count
            target = NSRange(location: target.location - o, length: target.length + o + close.utf16.count)
        }
        let start = value.map { "<span style=\"\(property):\($0)\">" } ?? ""
        let styled = value == nil ? inner : start + inner + close
        return (source.replacingCharacters(in: target, with: styled), NSRange(location: target.location + start.utf16.count, length: inner.utf16.count))
    }

    /// The selected words in a typeface of their own (nil: the default one), in Word and on a slide.
    package func setFont(_ family: String?) {
        guard canWrite else { return }
        if slideFormat(.font(family), word: { setFont(family) }, { Self.styling($0, $1, property: "font-family", pattern: #"[^"<>]+"#, value: family) }) { return }
        if fanOut({ setFont(family) }) { return }
        formatEpoch += 1
        guard let target = target() else { return }
        let (text, picked) = Self.styling(draft, target, property: "font-family", pattern: #"[^"<>]+"#, value: family)
        draft = text
        selection = picked
    }

    /// Highlight the selected words in a colour (nil removes it); the yellow `<mark>` is replaced,
    /// so the words carry one highlight.
    package func setHighlight(_ hex: String?) {
        guard canWrite else { return }
        if slideFormat(.highlight(hex.flatMap { Int($0, radix: 16) }), word: { setHighlight(hex) }, { Self.highlighting($0, $1, hex) }) { return }
        if fanOut({ setHighlight(hex) }) { return }
        formatEpoch += 1
        guard let target = target() else { return }
        let (text, picked) = Self.highlighting(draft, target, hex)
        draft = text
        selection = picked
    }

    static func highlighting(_ text: String, _ range: NSRange, _ hex: String?) -> (String, NSRange) {
        var (text, range) = (text, range)
        let source = text as NSString
        let inner = source.substring(with: range)
        let around = range.location >= 6 && NSMaxRange(range) + 7 <= source.length
            && source.substring(with: NSRange(location: range.location - 6, length: 6)) == "<mark>"
            && source.substring(with: NSRange(location: NSMaxRange(range), length: 7)) == "</mark>"
        if (inner.hasPrefix("<mark>") && inner.hasSuffix("</mark>")) || around {
            (text, range) = wrapping(text, range, "<mark>", "</mark>")
        }
        return styling(text, range, property: "background-color", pattern: "#[0-9A-Fa-f]{6}", value: hex.map { "#" + $0 })
    }

    /// A page break after the paragraph at the caret: Word starts a new page there, and the slides a
    /// new slide.
    package func insertPageBreak() {
        guard canWrite, NSMaxRange(selection) <= draft.utf16.count else { return }
        let source = draft as NSString
        let line = source.lineRange(for: NSRange(location: NSMaxRange(selection), length: 0))
        var at = NSMaxRange(line)
        while at > line.location, let c = Unicode.Scalar(source.character(at: at - 1)), c == "\n" || c == "\r" { at -= 1 }
        let insert = (at == 0 ? "" : "\n\n") + "::pagebreak\n\n"
        draft = source.replacingCharacters(in: NSRange(location: at, length: 0), with: insert)
        selection = NSRange(location: at + insert.utf16.count, length: 0)
        message = "已插入分頁 · 投影片也從這裡換頁"
    }

    /// Sizes offered for words, in points, as in Word and Keynote.
    package static let fontSizes = [9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 60, 72, 96]

    /// The selected words in their own size (nil: their paragraph's size). On Slides, text boxes get a
    /// slide-only size (`<!-- can:size=N -->`) so Word's 12 pt paper typography and speaker notes stay clean.
    package func setFontSize(_ points: Int?) {
        guard canWrite else { return }
        if slideFontSize(points) { return }
        if fanOut({ setFontSize(points) }) { return }
        formatEpoch += 1
        guard let target = target() else { return }
        let (text, picked) = Self.sizing(draft, target, points)
        draft = text
        selection = picked
    }

    /// One size larger or smaller than the selected words, from the sizes offered.
    package func stepFontSize(_ delta: Int) {
        let now = pickedFontSize
        let next = delta > 0 ? Self.fontSizes.first { $0 > now } : Self.fontSizes.last { $0 < now }
        if let next { setFontSize(next) }
    }

    /// The size of the selected words, in points: their own, or their paragraph's (on a slide, the
    /// slide's actual rendered size; in Word, the paper's).
    package var pickedFontSize: Int {
        if let editor = (NSApp as NSApplication?)?.keyWindow?.firstResponder as? any SlideWordsEditor {
            return editor.pickedSize ?? Int((editor.size / max(0.01, editor.scale)).rounded())
        }
        // Picked slide box(es): always report what the slide renders, never a shadowed Word mark.
        if let (_, blocks) = slideTargets, let first = blocks.first {
            let nonEmpty = first.spans.filter { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            if let own = nonEmpty.first?.size, nonEmpty.allSatisfy({ $0.size == own }) { return own }
            return Int(first.size.rounded())
        }
        let at = selection.location
        // Shown in the bar: never wait for a plan still being made while typing.
        guard let block = (planReady ? slidePlan : slides).pages.joined().first(where: { $0.role != "image" && $0.length > 0 && $0.source <= at && at <= $0.end })
        else { return 12 }
        if let own = block.marks.first(where: { block.start + $0.at <= at && at <= block.start + $0.at + $0.len && $0.style.size != nil })?.style.size {
            return own
        }
        if selection.length > 0,
           let own = block.marks.first(where: { $0.style.size != nil && block.start + $0.at < NSMaxRange(selection) && block.start + $0.at + $0.len > selection.location })?.style.size {
            return own
        }
        // The paper's sizes (DOCX headings 17, 16, 15 pt; text 12 pt).
        switch block.role { case "h1": return 17; case "h2": return 16; case "h3": return 15; default: return 12 }
    }

    /// Toggle an ordered list item, continuing the number of the item above.
    package func toggleNumbered() {
        guard canWrite, selection.location <= draft.utf16.count else { return }
        let source = draft as NSString
        let line = source.lineRange(for: NSRange(location: selection.location, length: 0))
        let value = source.substring(with: line)
        guard !value.hasPrefix("![") else { return }
        if let old = Self.numberPrefix(value) {
            draft = source.replacingCharacters(in: NSRange(location: line.location, length: old.utf16.count), with: "")
            selection = NSRange(location: max(line.location, selection.location - old.utf16.count), length: 0)
            return
        }
        var n = 1
        var probe = line.location
        while probe > 0 {
            let above = source.lineRange(for: NSRange(location: probe - 1, length: 0))
            let text = source.substring(with: above).trimmingCharacters(in: .whitespacesAndNewlines)
            probe = above.location
            if text.isEmpty { continue }
            if let p = Self.numberPrefix(text), let k = Int(p.dropLast(2)) { n = k + 1 }
            break
        }
        let old = ["## ", "# ", "- "].first(where: { value.hasPrefix($0) }) ?? ""
        let next = "\(n). "
        draft = source.replacingCharacters(in: NSRange(location: line.location, length: old.utf16.count), with: next)
        selection = NSRange(location: max(line.location, selection.location - old.utf16.count) + next.utf16.count, length: 0)
    }

    static func numberPrefix(_ line: String) -> String? {
        let digits = line.prefix(while: { $0.isASCII && $0.isNumber })
        guard (1...3).contains(digits.count), line.dropFirst(digits.count).hasPrefix(". ") else { return nil }
        return String(digits) + ". "
    }

    /// Change one style size (0 = h1, 1 = h2, 2 = body). The style line lives at the end of the draft;
    /// it disappears again when every size is back to the default.
    package func changeSize(_ slot: Int, by delta: CGFloat) {
        guard canWrite, (0..<3).contains(slot) else { return }
        var sizes = slidePlan.style
        sizes[slot] = min(120, max(8, sizes[slot] + delta))
        let source = draft as NSString
        var lines = (draft as String).components(separatedBy: "\n")
        lines.removeAll { $0.trimmingCharacters(in: .whitespaces).hasPrefix("<!-- can:style ") }
        var text = lines.joined(separator: "\n")
        while text.hasSuffix("\n\n") { text.removeLast() }
        if sizes != SlidePlan.defaultSizes {
            let s = sizes.map { Int($0) }
            if !text.isEmpty && !text.hasSuffix("\n") { text += "\n" }
            text += (text.isEmpty ? "" : "\n") + "<!-- can:style h1=\(s[0]) h2=\(s[1]) body=\(s[2]) -->\n"
        }
        guard text != source as String else { return }
        draft = text
        selection = NSRange(location: min(selection.location, draft.utf16.count), length: 0)
    }

    /// A footnote at the caret, numbered after the last one; its text goes at the end of the
    /// document, where the caret moves so it can be typed, as in Word.
    package func insertFootnote() {
        guard canWrite, NSMaxRange(selection) <= draft.utf16.count else { return }
        let used = (try? NSRegularExpression(pattern: "\\[\\^(\\d+)\\]"))?
            .matches(in: draft, range: NSRange(location: 0, length: draft.utf16.count))
            .compactMap { Int((draft as NSString).substring(with: $0.range(at: 1))) } ?? []
        let n = (used.max() ?? 0) + 1
        let at = NSMaxRange(selection)
        var text = (draft as NSString).replacingCharacters(in: NSRange(location: at, length: 0), with: "[^\(n)]")
        let trimmed = text.replacingOccurrences(of: "\\s+$", with: "", options: .regularExpression)
        let tail = "\n\n[^\(n)]: "
        text = trimmed + tail
        draft = text
        selection = NSRange(location: draft.utf16.count, length: 0)
        formatEpoch += 1
        message = "已插入註腳 \(n) · 在文件末尾輸入註腳內容"
    }

    /// A table of contents (headings 1–3) as its own block at the caret's paragraph.
    package func insertContents() {
        guard canWrite, selection.location <= draft.utf16.count else { return }
        let source = draft as NSString
        let line = source.lineRange(for: NSRange(location: selection.location, length: 0))
        let before = source.substring(to: line.location)
        let block = (line.location == 0 || before.hasSuffix("\n\n") ? "" : "\n") + "::toc\n\n"
        draft = source.replacingCharacters(in: NSRange(location: line.location, length: 0), with: block)
        selection = NSRange(location: line.location + block.utf16.count, length: 0)
        formatEpoch += 1
        message = "已插入目錄 · 匯出 Word 時自動更新頁碼"
    }

    /// A caption paragraph (`圖：` or `表：`) after the caret's paragraph, numbered in Word.
    package func insertCaption(_ label: String) {
        guard canWrite, selection.location <= draft.utf16.count else { return }
        let source = draft as NSString
        // After the whole block (a table or picture spans lines up to the blank line).
        var end = source.lineRange(for: NSRange(location: selection.location, length: 0))
        while NSMaxRange(end) < source.length {
            let next = source.lineRange(for: NSRange(location: NSMaxRange(end), length: 0))
            if source.substring(with: next).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { break }
            end = NSUnionRange(end, next)
        }
        let at = NSMaxRange(end)
        let before = source.substring(to: at)
        let lead = before.isEmpty ? "" : before.hasSuffix("\n\n") ? "" : before.hasSuffix("\n") ? "\n" : "\n\n"
        let insert = lead + label + "："
        let rest = source.substring(from: at)
        let tail = rest.isEmpty ? "" : rest.hasPrefix("\n") ? "\n" : "\n\n"
        draft = source.replacingCharacters(in: NSRange(location: at, length: 0), with: insert + tail)
        selection = NSRange(location: at + insert.utf16.count, length: 0)
        formatEpoch += 1
        message = label == "表" ? "已插入表題 · 匯出 Word 時自動編號" : "已插入圖題 · 匯出 Word 時自動編號"
    }
}
