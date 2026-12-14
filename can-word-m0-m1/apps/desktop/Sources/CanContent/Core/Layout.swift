import Foundation
import CanContentKit

/// Word's paragraph and page settings, kept in the draft as hidden comment lines that DOCX
/// export reads: `<!-- can:p align=center;line=360 -->` above a paragraph, and one
/// `<!-- can:layout paper=a4 margin=25 numbers=on -->` line for the document.
extension DemoWorkspace {
    package static let paragraphPrefix = "<!-- can:p "
    package static let layoutPrefix = "<!-- can:layout "

    /// `key=value` pairs of a settings line, in order.
    package static func settings(_ line: String, prefix: String, separator: Character) -> [(String, String)]? {
        let t = line.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.hasPrefix(prefix), t.hasSuffix("-->") else { return nil }
        let body = t.dropFirst(prefix.count).dropLast(3).trimmingCharacters(in: .whitespaces)
        return body.split(separator: separator).compactMap { pair in
            let kv = pair.split(separator: "=", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
            return kv.count == 2 ? (kv[0], kv[1]) : nil
        }
    }

    /// The paragraphs the selection touches: the range of each one's text (blank lines apart),
    /// and of its settings line above, if any.
    private func selectedParagraphs(in text: String? = nil) -> [(text: NSRange, settings: NSRange?)] {
        let source = (text ?? draft) as NSString
        guard NSMaxRange(selection) <= source.length else { return [] }
        func blank(_ r: NSRange) -> Bool { source.substring(with: r).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        func isSettings(_ r: NSRange) -> Bool { source.substring(with: r).hasPrefix(Self.paragraphPrefix) }
        var out: [(NSRange, NSRange?)] = []
        var at = selection.location
        repeat {
            var range = source.lineRange(for: NSRange(location: min(at, source.length), length: 0))
            if blank(range) && range.length > 0 && at < NSMaxRange(selection) { at = NSMaxRange(range); continue }
            if isSettings(range), NSMaxRange(range) < source.length {
                range = source.lineRange(for: NSRange(location: NSMaxRange(range), length: 0))
            }
            while range.location > 0 {
                let previous = source.lineRange(for: NSRange(location: range.location - 1, length: 0))
                if blank(previous) || isSettings(previous) { break }
                range = NSUnionRange(range, previous)
            }
            while NSMaxRange(range) < source.length {
                let next = source.lineRange(for: NSRange(location: NSMaxRange(range), length: 0))
                if blank(next) || isSettings(next) { break }
                range = NSUnionRange(range, next)
            }
            var settings: NSRange?
            if range.location > 0 {
                let previous = source.lineRange(for: NSRange(location: range.location - 1, length: 0))
                if isSettings(previous) { settings = previous }
            }
            if !blank(range) { out.append((range, settings)) }
            at = NSMaxRange(range)
        } while at < NSMaxRange(selection) && at < source.length
        return out
    }

    /// Set (or, with nil, remove) one paragraph setting on every selected paragraph.
    func setParagraph(_ key: String, _ value: String?) {
        changeParagraphs { pairs in
            pairs.removeAll { $0.0 == key }
            if let value { pairs.append((key, value)) }
        }
    }

    /// Change each selected paragraph's settings; a paragraph left without any loses its line.
    func changeParagraphs(_ change: (inout [(String, String)]) -> Void) {
        guard canWrite else { return }
        let paragraphs = selectedParagraphs()
        guard !paragraphs.isEmpty else { return }
        var text = draft as NSString
        var caret = selection
        // From the end, so earlier ranges stay valid.
        for p in paragraphs.reversed() {
            let old = p.settings.map { text.substring(with: $0) }
            var pairs = old.flatMap { Self.settings($0, prefix: Self.paragraphPrefix, separator: ";") } ?? []
            change(&pairs)
            let line = pairs.isEmpty ? "" : Self.paragraphPrefix + pairs.map { "\($0.0)=\($0.1)" }.joined(separator: ";") + " -->\n"
            let range = p.settings ?? NSRange(location: p.text.location, length: 0)
            text = text.replacingCharacters(in: range, with: line) as NSString
            let delta = line.utf16.count - range.length
            if caret.location >= range.location { caret.location += delta }
            else if NSMaxRange(caret) > range.location { caret.length += delta }
        }
        draft = text as String
        selection = NSRange(location: max(0, caret.location), length: max(0, caret.length))
        formatEpoch += 1
    }

    /// The first selected paragraph's setting.
    func paragraphSetting(_ key: String) -> String? {
        guard let p = selectedParagraphs().first, let r = p.settings else { return nil }
        return Self.settings((draft as NSString).substring(with: r), prefix: Self.paragraphPrefix, separator: ";")?.first { $0.0 == key }?.1
    }

    /// The caret's paragraph setting as the format bar shows it: read from the draft without watching
    /// it, so the bar follows the caret and the format commands (`formatEpoch`), not every key.
    package func paragraphSettingShown(_ key: String) -> String? {
        _ = formatEpoch
        let text = quietDraft
        guard let p = selectedParagraphs(in: text).first, let r = p.settings else { return nil }
        return Self.settings((text as NSString).substring(with: r), prefix: Self.paragraphPrefix, separator: ";")?.first { $0.0 == key }?.1
    }

    package func align(_ value: String) {
        // On a slide: the boxes' alignment there, not the paper's.
        if let (_, blocks) = slideTargets {
            setSlideAlign(blocks, value, document: document)
            return
        }
        if fanOut({ align(value) }) { return }
        setParagraph("align", value == "left" ? nil : value)
    }

    /// Line spacing as a multiple (1, 1.15, 1.5, 2); single spacing needs no setting.
    package func lineSpacing(_ multiple: Double) {
        if fanOut({ lineSpacing(multiple) }) { return }
        setParagraph("line", multiple == 1 ? nil : String(Int((multiple * 240).rounded())))
    }

    /// Space before or after, in points.
    package func paragraphSpace(before: Bool, _ points: Int) {
        setParagraph(before ? "before" : "after", points == 0 ? nil : String(points * 20))
    }

    /// First-line indent of two characters at the body size, as Chinese text is set; again to remove.
    package func toggleFirstLineIndent() {
        // Two characters of 12-point text, Word's body size.
        setParagraph("first", paragraphSetting("first") == nil ? "480" : nil)
    }

    /// Left indent in half-inch steps, as Word's Increase and Decrease Indent buttons.
    package func indent(by steps: Int) {
        let now = Int(paragraphSetting("left") ?? "") ?? 0
        let next = max(0, min(720 * 8, now + steps * 720))
        setParagraph("left", next == 0 ? nil : String(next))
    }

    // MARK: Page

    /// The document's page settings.
    var layoutSettings: [(String, String)] {
        pageLines.first.flatMap { Self.settings($0, prefix: Self.layoutPrefix, separator: " ") } ?? []
    }

    package func layoutSetting(_ key: String) -> String? { layoutSettings.first { $0.0 == key }?.1 }

    /// Set one page setting; the line sits at the end of the draft, after the style line, and
    /// goes when nothing differs from Word's defaults.
    package static let headerPrefix = "<!-- can:header "
    static let footerPrefix = "<!-- can:footer "

    /// The words of a header or footer line (as can_format::page_text reads them).
    package nonisolated static func pageText(_ line: String, _ which: String) -> String? {
        let t = line.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.hasPrefix("<!-- can:\(which) "), t.hasSuffix("-->") else { return nil }
        let words = t.dropFirst("<!-- can:\(which) ".count).dropLast(3).trimmingCharacters(in: .whitespaces)
        return words.isEmpty ? nil : words
    }

    /// The header or footer words now set.
    package func pageWords(_ which: String) -> String? {
        pageLines.compactMap { Self.pageText($0, which) }.first
    }

    /// Set the words at the top (header) or foot (footer) of every page; nil or empty removes them.
    package func setPageWords(_ which: String, _ words: String?) {
        guard canWrite else { return }
        let clean = words.map { Self.commentSafe($0).trimmingCharacters(in: .whitespaces) }.flatMap { $0.isEmpty ? nil : $0 }
        guard clean != pageWords(which) else { return }
        var lines = draft.components(separatedBy: "\n")
        lines.removeAll { Self.pageText($0, which) != nil }
        while let last = lines.last, last.trimmingCharacters(in: .whitespaces).isEmpty { lines.removeLast() }
        var text = lines.joined(separator: "\n")
        if let clean { text += (text.isEmpty ? "" : "\n\n") + "<!-- can:\(which) \(clean) -->" }
        if !text.isEmpty { text += "\n" }
        let caret = min(selection.location, text.utf16.count)
        draft = text
        selection = NSRange(location: caret, length: 0)
        formatEpoch += 1
        message = which == "header" ? (clean == nil ? "已移除頁首" : "已設定頁首 · 每一頁上方") : (clean == nil ? "已移除頁尾文字" : "已設定頁尾 · 每一頁下方")
    }

    package func setLayout(_ key: String, _ value: String?) {
        guard canWrite else { return }
        var pairs = layoutSettings
        pairs.removeAll { $0.0 == key }
        if let value { pairs.append((key, value)) }
        var lines = draft.components(separatedBy: "\n")
        lines.removeAll { $0.trimmingCharacters(in: .whitespaces).hasPrefix(Self.layoutPrefix) }
        while let last = lines.last, last.trimmingCharacters(in: .whitespaces).isEmpty { lines.removeLast() }
        var text = lines.joined(separator: "\n")
        if !pairs.isEmpty {
            text += (text.isEmpty ? "" : "\n\n") + Self.layoutPrefix + pairs.map { "\($0.0)=\($0.1)" }.joined(separator: " ") + " -->\n"
        } else if !text.isEmpty {
            text += "\n"
        }
        let caret = min(selection.location, text.utf16.count)
        draft = text
        selection = NSRange(location: caret, length: 0)
        formatEpoch += 1
        message = "版面已更新 · 頁面與匯出的 Word 都套用"
    }

    // MARK: Clear formatting

    /// Take the character formatting (bold, italic, strike, underline, scripts, colour, highlight)
    /// off the selection, or the caret's paragraph, and its paragraph settings; links stay.
    package func clearFormatting() {
        guard canWrite else { return }
        if fanOut({ clearFormatting() }) { return }
        let source = draft as NSString
        let paragraphs = selectedParagraphs()
        let target = selection.length > 0 ? selection
            : paragraphs.first.map(\.text) ?? NSRange(location: NSNotFound, length: 0)
        guard target.location != NSNotFound, NSMaxRange(target) <= source.length else { return }
        let lines = source.substring(with: target).components(separatedBy: "\n").map { line -> String in
            // Keep the block's own marker (heading, list, quote); clear the text after it.
            let marker = line.range(of: #"^(#{1,6} |> |[-+] |\* |\d{1,9}[.)] )"#, options: .regularExpression)
            let head = marker.map { String(line[$0]) } ?? ""
            var body = marker.map { String(line[$0.upperBound...]) } ?? line
            for pattern in [#"</?(u|sup|sub|mark)>"#, #"<span\b[^>]*>"#, "</span>", #"(?<!\\)~~"#, #"(?<!\\)\*+"#] {
                body = body.replacingOccurrences(of: pattern, with: "", options: [.regularExpression, .caseInsensitive])
            }
            return head + body
        }
        let cleared = lines.joined(separator: "\n")
        draft = source.replacingCharacters(in: target, with: cleared)
        selection = NSRange(location: target.location, length: selection.length > 0 ? cleared.utf16.count : 0)
        if selection.length == 0, let p = paragraphs.first { selection = NSRange(location: p.text.location, length: 0) }
        changeParagraphs { $0.removeAll() }
        message = "已清除格式"
    }
}
