import Foundation
import CanContentKit

/// A heading in the document outline.
package struct OutlineItem: Identifiable, Equatable {
    /// UTF-16 offset of the heading line.
    let location: Int
    package let level: Int
    package let title: String
    package var id: Int { location }
}

/// The outline of the Word draft: headings 1–3, jumping to them, and moving whole sections.
extension DemoWorkspace {
    var outline: [OutlineItem] { Self.outline(of: draft) }

    /// Outline and word count, made once per draft; reading it does not follow each keystroke.
    package func outlineSnapshot() -> (items: [OutlineItem], words: Int) {
        // Made again when the slides are (after a pause in typing), not on every key.
        if let cache = outlineCache, cache.epoch == slidesEpoch { return (cache.items, cache.words) }
        let text = quietDraft
        let result = (Self.outline(of: text), Self.wordCount(of: text))
        outlineCache = (slidesEpoch, result.0, result.1)
        return result
    }

    static func outline(of draft: String) -> [OutlineItem] {
        var items: [OutlineItem] = []
        var offset = 0
        var fenced = false
        for line in draft.split(separator: "\n", omittingEmptySubsequences: false) {
            let text = String(line)
            if text.hasPrefix("```") || text.hasPrefix("~~~") { fenced.toggle() }
            if !fenced, let level = Self.headingLevel(text), level <= 3 {
                let title = Self.plainTitle(String(text.dropFirst(level + 1)))
                items.append(OutlineItem(location: offset, level: level, title: title.isEmpty ? "（無標題）" : title))
            }
            offset += text.utf16.count + 1
        }
        return items
    }

    /// `#`–`######` followed by a space.
    static func headingLevel(_ line: String) -> Int? {
        let hashes = line.prefix(while: { $0 == "#" }).count
        guard (1...6).contains(hashes), line.dropFirst(hashes).first == " " else { return nil }
        return hashes
    }

    /// A heading's words without Markdown marks.
    nonisolated static func plainTitle(_ text: String) -> String {
        var t = text
        // Hidden marks first: a slide's own words inside one may hold tags of their own.
        for pattern in [#"<!--.*?-->"#, #"<[^>]+>"#, #"(?<!\\)(\*+|~~)"#, #"\[\^[^\]]+\]"#] {
            t = t.replacingOccurrences(of: pattern, with: "", options: .regularExpression)
        }
        t = t.replacingOccurrences(of: #"\[([^\]]*)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
        return t.trimmingCharacters(in: .whitespaces)
    }

    /// The heading the caret is under.
    package func currentHeading(in items: [OutlineItem]) -> OutlineItem? {
        items.last { $0.location <= selection.location }
    }

    /// Put the caret at a heading and bring it to the top of the Word view.
    package func jump(to item: OutlineItem) {
        guard item.location <= draft.utf16.count else { return }
        selectionFromSlides = false
        selection = NSRange(location: min(draft.utf16.count, item.location + item.level + 1), length: 0)
        outlineJump = (item.location, (outlineJump?.count ?? 0) + 1)
    }

    /// Where the document's text ends: before the settings lines (style, page layout) at its end.
    private var bodyEnd: Int {
        let source = draft as NSString
        var end = source.length, probe = source.length
        while probe > 0 {
            let line = source.lineRange(for: NSRange(location: probe - 1, length: 0))
            let text = source.substring(with: line).trimmingCharacters(in: .whitespacesAndNewlines)
            if text.hasPrefix("<!-- can:style ") || text.hasPrefix("<!-- can:theme ") || text.hasPrefix(Self.layoutPrefix) {
                end = line.location
            } else if !text.isEmpty {
                break
            }
            probe = line.location
        }
        return end
    }

    /// A heading's section: its line up to the next heading of the same or a higher level.
    func section(of item: OutlineItem, in items: [OutlineItem]) -> NSRange {
        let end = items.first { $0.location > item.location && $0.level <= item.level }?.location ?? max(item.location, bodyEnd)
        return NSRange(location: item.location, length: end - item.location)
    }

    /// Swap a section with the one before or after it at the same level, subheadings and all.
    package func moveSection(_ item: OutlineItem, up: Bool) {
        guard canWrite else { return }
        let items = outline
        guard let index = items.firstIndex(of: item) else { return }
        let parent = items[..<index].last { $0.level < item.level }
        let siblings = items.filter { other in
            other.level == item.level && items[..<(items.firstIndex(of: other)!)].last { $0.level < item.level } == parent
        }
        guard let at = siblings.firstIndex(of: item) else { return }
        let otherIndex = up ? at - 1 : at + 1
        guard siblings.indices.contains(otherIndex) else {
            message = up ? "已經是第一節" : "已經是最後一節"
            return
        }
        let (first, second) = up ? (siblings[otherIndex], item) : (item, siblings[otherIndex])
        let a = section(of: first, in: items), b = section(of: second, in: items)
        guard NSMaxRange(a) == b.location else { return }
        let source = draft as NSString
        func block(_ r: NSRange) -> String {
            source.substring(with: r).replacingOccurrences(of: #"\s+$"#, with: "", options: .regularExpression) + "\n\n"
        }
        let whole = NSUnionRange(a, b)
        var swapped = block(b) + block(a)
        // Keep what followed the pair: the end of the text needs no blank line after it.
        if NSMaxRange(whole) >= source.length { swapped = String(swapped.dropLast()) }
        draft = source.replacingCharacters(in: whole, with: swapped)
        let moved = up ? whole.location : whole.location + block(b).utf16.count
        selection = NSRange(location: moved + item.level + 1, length: 0)
        outlineJump = (moved, (outlineJump?.count ?? 0) + 1)
        formatEpoch += 1
    }

    /// Change a heading's level by one (1–3), as Word's Promote and Demote.
    package func changeLevel(_ item: OutlineItem, by delta: Int) {
        guard canWrite else { return }
        let level = max(1, min(3, item.level + delta))
        guard level != item.level else { return }
        let source = draft as NSString
        draft = source.replacingCharacters(in: NSRange(location: item.location, length: item.level), with: String(repeating: "#", count: level))
        selection = NSRange(location: item.location + level + 1, length: 0)
        formatEpoch += 1
    }

    /// Characters as Word counts them for Chinese: CJK characters plus words of other scripts,
    /// leaving out Markdown syntax (tags, link addresses, marks) and settings lines.
    static func wordCount(of draft: String) -> Int {
        var count = 0
        for line in draft.split(separator: "\n") where !line.hasPrefix("<!--") && !line.hasPrefix("::") {
            var inWord = false, inTag = false, inURL = false
            var previous: Unicode.Scalar = " "
            for scalar in line.unicodeScalars {
                defer { previous = scalar }
                if inTag { if scalar == ">" { inTag = false }; continue }
                if inURL { if scalar == ")" { inURL = false }; continue }
                if scalar == "<" { inTag = true; inWord = false; continue }
                if scalar == "(" && previous == "]" { inURL = true; inWord = false; continue }
                let v = scalar.value
                if (0x4E00...0x9FFF).contains(v) || (0x3400...0x4DBF).contains(v) || (0x3040...0x30FF).contains(v) || (0xAC00...0xD7AF).contains(v) {
                    count += 1
                    inWord = false
                } else if CharacterSet.alphanumerics.contains(scalar) {
                    if !inWord { count += 1; inWord = true }
                } else {
                    inWord = false
                }
            }
        }
        return count
    }
}
