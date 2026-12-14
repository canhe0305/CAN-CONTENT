import Foundation
import CanContentKit

/// Sources and citations, APA style: the sources are the paragraphs under a 參考文獻 heading,
/// kept in order (Chinese by strokes, then English by letters); a citation is plain text,
/// `（王小明，2020）` or `(Smith & Lee, 2020)`, so Word, the slides and the PDF read it as written.
extension DemoWorkspace {
    static let referencesTitle = "參考文獻"
    /// Each source's paragraph setting: a hanging indent, as APA lists are set.
    static let referenceStyle = "<!-- can:p left=480;hang=480 -->"

    package struct Reference: Equatable {
        /// The source as written in the list.
        package var entry: String
        /// The citation in the text.
        package var citation: String
    }

    /// What a new source is made of.
    package struct NewSource {
        package var authors = ""
        package var year = ""
        package var title = ""
        package var source = ""
        package var link = ""
        package init(authors: String = "", year: String = "", title: String = "", source: String = "", link: String = "") {
            (self.authors, self.year, self.title, self.source, self.link) = (authors, year, title, source, link)
        }
    }

    /// The heading line of the list, and the range of the list after it (to the next heading of
    /// the same or a higher level, or the end).
    private func referenceSection() -> (heading: NSRange, body: NSRange)? {
        let text = draft as NSString
        var at = 0
        var found: (NSRange, Int)?
        while at < text.length {
            let line = text.lineRange(for: NSRange(location: at, length: 0))
            let value = text.substring(with: line).trimmingCharacters(in: .whitespacesAndNewlines)
            if let (heading, level) = found {
                if let l = Self.headingLevel(value), l <= level {
                    return (heading, NSRange(location: NSMaxRange(heading), length: line.location - NSMaxRange(heading)))
                }
            } else if let level = Self.headingLevel(value),
                      value.dropFirst(level).trimmingCharacters(in: .whitespaces) == Self.referencesTitle {
                found = (line, level)
            }
            at = NSMaxRange(line)
        }
        guard let (heading, _) = found else { return nil }
        return (heading, NSRange(location: NSMaxRange(heading), length: text.length - NSMaxRange(heading)))
    }

    /// A line of the list that is a source: not a setting, a footnote or a picture.
    private static func isEntry(_ line: String) -> Bool {
        let t = line.trimmingCharacters(in: .whitespaces)
        return !t.isEmpty && !t.hasPrefix("<!--") && !t.hasPrefix("[^") && !t.hasPrefix("::") && !t.hasPrefix("#")
    }

    /// The sources in the list, with the citation each makes.
    package func references() -> [Reference] {
        guard let section = referenceSection() else { return [] }
        return (draft as NSString).substring(with: section.body).components(separatedBy: "\n")
            .filter(Self.isEntry)
            .map { Reference(entry: $0.trimmingCharacters(in: .whitespaces), citation: Self.citation($0) ?? Self.shortened($0)) }
    }

    private static func shortened(_ entry: String) -> String {
        let t = entry.trimmingCharacters(in: .whitespaces)
        return t.count > 24 ? String(t.prefix(24)) + "…" : t
    }

    private static func isChinese(_ text: String) -> Bool {
        text.unicodeScalars.contains { (0x3400...0x9FFF).contains($0.value) || (0xF900...0xFAFF).contains($0.value) }
    }

    /// The citation an APA entry makes: authors before the year in brackets.
    static func citation(_ entry: String) -> String? {
        let e = entry.trimmingCharacters(in: .whitespaces)
        guard let year = e.range(of: #"[（(]\s*(\d{4}[a-z]?|n\.d\.|無日期)[^)）]*[）)]"#, options: .regularExpression) else { return nil }
        let when = String(e[year]).dropFirst().dropLast().split(separator: ",").first.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
        let who = String(e[..<year.lowerBound]).trimmingCharacters(in: CharacterSet(charactersIn: " .，,"))
        guard !who.isEmpty else { return nil }
        if isChinese(who) {
            let names = who.components(separatedBy: CharacterSet(charactersIn: "、,，")).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
            let lead = names.count >= 3 ? names[0] + "等人" : names.joined(separator: "、")
            return "（\(lead)，\(when)）"
        }
        // `Smith, J., & Lee, K.`: each name is a surname and initials; an organisation has no comma.
        let pieces = who.replacingOccurrences(of: "&", with: "").components(separatedBy: "., ")
        let surnames = pieces.map { $0.components(separatedBy: ",").first!.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        let lead = surnames.count >= 3 ? surnames[0] + " et al." : surnames.joined(separator: " & ")
        return "(\(lead), \(when))"
    }

    /// An APA entry for a new source.
    package static func entry(_ s: NewSource) -> String {
        let trim = { (t: String) in t.trimmingCharacters(in: .whitespacesAndNewlines) }
        let names = s.authors.components(separatedBy: CharacterSet(charactersIn: ";；\n")).map(trim).filter { !$0.isEmpty }
        let year = trim(s.year).isEmpty ? (isChinese(s.authors + s.title) ? "無日期" : "n.d.") : trim(s.year)
        let title = trim(s.title), source = trim(s.source), link = trim(s.link)
        if isChinese(s.authors + s.title) {
            var out = names.joined(separator: "、") + "（\(year)）。"
            if !title.isEmpty { out += title + "。" }
            if !source.isEmpty { out += source + "。" }
            if !link.isEmpty { out += link }
            return out
        }
        let who: String
        switch names.count {
        case 0: who = ""
        case 1: who = names[0]
        case 2: who = names[0] + ", & " + names[1]
        default: who = names.dropLast().joined(separator: ", ") + ", & " + names.last!
        }
        var out = who + (who.hasSuffix(".") ? " " : ". ") + "(\(year)). "
        if !title.isEmpty { out += title + (title.hasSuffix(".") || title.hasSuffix("?") ? " " : ". ") }
        if !source.isEmpty { out += source + (source.hasSuffix(".") ? " " : ". ") }
        if !link.isEmpty { out += link }
        return out.trimmingCharacters(in: .whitespaces)
    }

    /// Chinese sources first, by strokes; then the others, by letters.
    private static func ordered(_ a: String, _ b: String) -> Bool {
        let ca = isChinese(String(a.prefix(4))), cb = isChinese(String(b.prefix(4)))
        if ca != cb { return ca }
        let locale = ca ? Locale(identifier: "zh_Hant_TW@collation=stroke") : Locale(identifier: "en_US")
        return a.compare(b, options: [.caseInsensitive], range: nil, locale: locale) == .orderedAscending
    }

    /// Add a source to the list (made at the end of the paper when there is none), in order, and
    /// return its citation.
    @discardableResult
    package func addReference(_ s: NewSource) -> String? {
        guard canWrite else { return nil }
        let entry = Self.entry(s)
        guard !entry.isEmpty else { return nil }
        var current = references().map(\.entry)
        if !current.contains(entry) { current.append(entry) }
        current.sort(by: Self.ordered)
        let list = current.map { Self.referenceStyle + "\n" + $0 }.joined(separator: "\n\n")
        let text = draft as NSString
        let caret = selection
        if let section = referenceSection() {
            // The list is rewritten; footnotes and settings after it stay after it.
            let rest = text.substring(with: section.body).components(separatedBy: "\n\n")
                .map { $0.trimmingCharacters(in: .newlines) }
                .filter { block in
                    let lines = block.components(separatedBy: "\n")
                    return !block.isEmpty && !lines.allSatisfy { Self.isEntry($0) || $0.hasPrefix(Self.paragraphPrefix) }
                }
            let body = "\n" + list + "\n" + (rest.isEmpty ? "" : "\n" + rest.joined(separator: "\n\n") + "\n")
            draft = text.replacingCharacters(in: section.body, with: body)
            selection = caret.location < section.body.location ? caret : NSRange(location: min(caret.location, draft.utf16.count), length: 0)
        } else {
            // Before the footnotes and settings at the end of the paper.
            var lines = draft.components(separatedBy: "\n")
            var tail: [String] = []
            while let last = lines.last, last.trimmingCharacters(in: .whitespaces).isEmpty
                    || last.hasPrefix("[^") || last.hasPrefix("<!-- can:layout ") || last.hasPrefix("<!-- can:header ") || last.hasPrefix("<!-- can:footer ") {
                tail.insert(lines.removeLast(), at: 0)
            }
            let body = lines.joined(separator: "\n")
            let after = tail.drop { $0.trimmingCharacters(in: .whitespaces).isEmpty }.joined(separator: "\n")
            draft = body + (body.isEmpty ? "" : "\n\n") + "## " + Self.referencesTitle + "\n\n" + list + "\n" + (after.isEmpty ? "" : "\n" + after + "\n")
            selection = NSRange(location: min(caret.location, body.utf16.count), length: 0)
        }
        formatEpoch += 1
        return Self.citation(entry)
    }

    /// Put a citation at the caret.
    package func cite(_ citation: String) {
        guard canWrite, NSMaxRange(selection) <= draft.utf16.count else { return }
        let at = NSMaxRange(selection)
        draft = (draft as NSString).replacingCharacters(in: NSRange(location: at, length: 0), with: citation)
        selection = NSRange(location: at + citation.utf16.count, length: 0)
        formatEpoch += 1
        message = "已引用 " + citation + " · 參考文獻在文末"
    }

    /// The captions a cross-reference can point to, numbered as Word numbers them.
    package func captionTargets() -> [(label: String, words: String, number: Int)] {
        var counts: [String: Int] = [:]
        var out: [(String, String, Int)] = []
        let text = draft as NSString
        var at = 0
        var blankBefore = true
        while at < text.length {
            let line = text.lineRange(for: NSRange(location: at, length: 0))
            let value = text.substring(with: line).trimmingCharacters(in: .newlines)
            if blankBefore, let label = ["圖", "表", "Figure", "Table"].first(where: { value.hasPrefix($0 + "：") || value.hasPrefix($0 + ":") }) {
                counts[label, default: 0] += 1
                let words = Self.plainWords(String(value.dropFirst(label.count + 1)))
                if !words.isEmpty, !out.contains(where: { $0.0 == label && $0.1 == words }) { out.append((label, words, counts[label]!)) }
            }
            blankBefore = value.trimmingCharacters(in: .whitespaces).isEmpty
            at = NSMaxRange(line)
        }
        return out
    }

    /// Words without formatting marks (as the Word view and can-format read a caption).
    package static func plainWords(_ words: String) -> String {
        var out = words
        for pattern in [#"</?[a-zA-Z][^>]*>"#, #"(?<!\\)(\*+|~~)"#] {
            out = out.replacingOccurrences(of: pattern, with: "", options: .regularExpression)
        }
        return out.trimmingCharacters(in: .whitespaces)
    }

    /// Put a cross-reference to a caption at the caret: it reads `圖 2` and follows the caption's number.
    package func insertCrossReference(_ label: String, _ words: String) {
        guard canWrite, NSMaxRange(selection) <= draft.utf16.count else { return }
        let ref = "[[\(label)：\(words)]]"
        let at = NSMaxRange(selection)
        draft = (draft as NSString).replacingCharacters(in: NSRange(location: at, length: 0), with: ref)
        selection = NSRange(location: at + ref.utf16.count, length: 0)
        formatEpoch += 1
        message = "已插入交互參照 · 圖表移動時編號跟著更新"
    }
}
