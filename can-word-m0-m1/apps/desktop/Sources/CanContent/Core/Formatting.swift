import AppKit
import SwiftUI

/// Formatting shared by the Word and Slides views. Everything is plain Markdown that CAN WORD
/// reads, so both views, PPTX and DOCX agree: `**bold**`, `*italic*`, `~~strike~~`, `<u>`,
/// `<sup>`, `<sub>`, colour spans, links, `1.` lists, and one style line for sizes.
extension DemoWorkspace {
    /// The current paragraph as (line range without the newline, text range after any prefix and before any position marker).
    private func paragraph() -> (line: NSRange, text: NSRange)? {
        guard selection.location <= draft.utf16.count else { return nil }
        let source = draft as NSString
        var line = source.lineRange(for: NSRange(location: selection.location, length: 0))
        while line.length > 0, let c = Unicode.Scalar(source.character(at: NSMaxRange(line) - 1)), c == "\n" || c == "\r" { line.length -= 1 }
        if let block = slidePlan.pages.joined().first(where: { $0.source == line.location }), block.role != "image" {
            return (line, NSRange(location: block.start, length: block.length))
        }
        return nil
    }

    /// The selection, or the whole current paragraph's text when nothing is selected.
    private func target() -> NSRange? {
        if selection.length > 0 { return NSMaxRange(selection) <= draft.utf16.count ? selection : nil }
        guard let p = paragraph(), p.text.length > 0 else { return nil }
        return p.text
    }

    /// Wrap the selection, or the whole current paragraph when nothing is selected, in a marker; unwrap if already wrapped.
    func toggleInline(_ marker: String) { toggleWrap(marker, marker) }

    /// Wrap in an opening and closing mark (`~~…~~`, `<u>…</u>`); unwrap when the text is
    /// already wrapped, inside or just outside the selection.
    func toggleWrap(_ open: String, _ close: String) {
        guard canWrite else { return }
        // A slide text field that is being edited shows raw Markdown; end editing so the result shows.
        formatEpoch += 1
        guard let target = target() else { return }
        let source = draft as NSString
        let (o, c) = (open.utf16.count, close.utf16.count)
        let inner = source.substring(with: target)
        // `*` must not mistake `**bold**` for italic.
        let single = open == "*" && close == "*"
        let wrappedInside = inner.hasPrefix(open) && inner.hasSuffix(close) && inner.utf16.count >= o + c
            && !(single && inner.hasPrefix("**") && !inner.hasPrefix("***"))
        if wrappedInside {
            let plain = String(inner.dropFirst(open.count).dropLast(close.count))
            draft = source.replacingCharacters(in: target, with: plain)
            selection = NSRange(location: target.location, length: plain.utf16.count)
        } else if target.location >= o, NSMaxRange(target) + c <= source.length,
                  source.substring(with: NSRange(location: target.location - o, length: o)) == open,
                  source.substring(with: NSRange(location: NSMaxRange(target), length: c)) == close {
            let outer = NSRange(location: target.location - o, length: target.length + o + c)
            draft = source.replacingCharacters(in: outer, with: inner)
            selection = NSRange(location: outer.location, length: target.length)
        } else {
            draft = source.replacingCharacters(in: target, with: open + inner + close)
            selection = NSRange(location: target.location + o, length: target.length)
        }
    }

    /// Superscript and subscript exclude each other: switching replaces the other one.
    func toggleScript(_ tag: String) {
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
    func toggleLink() {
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
    func setColor(_ hex: String?) {
        guard canWrite else { return }
        formatEpoch += 1
        guard var target = target() else { return }
        let source = draft as NSString
        let close = "</span>"
        let open = #"<span style="color:#[0-9A-Fa-f]{6}">"#
        var inner = source.substring(with: target)
        if inner.hasSuffix(close), let head = inner.range(of: "^" + open, options: .regularExpression) {
            // Coloured inside the selection: take the old colour off.
            inner = String(inner[head.upperBound...].dropLast(close.count))
        } else if let head = source.substring(to: target.location).range(of: open + "$", options: .regularExpression),
                  NSMaxRange(target) + close.utf16.count <= source.length,
                  source.substring(with: NSRange(location: NSMaxRange(target), length: close.utf16.count)) == close {
            // Coloured just around the selection.
            let o = source.substring(to: target.location)[head].utf16.count
            target = NSRange(location: target.location - o, length: target.length + o + close.utf16.count)
        }
        let start = hex.map { "<span style=\"color:#\($0)\">" } ?? ""
        let text = hex == nil ? inner : start + inner + close
        draft = source.replacingCharacters(in: target, with: text)
        selection = NSRange(location: target.location + start.utf16.count, length: inner.utf16.count)
    }

    /// Toggle an ordered list item, continuing the number of the item above.
    func toggleNumbered() {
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
    func changeSize(_ slot: Int, by delta: CGFloat) {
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
    func insertFootnote() {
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
    func insertContents() {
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
    func insertCaption(_ label: String) {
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
