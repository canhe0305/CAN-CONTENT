import CCanEngine
import Foundation

struct SlideBlock: Decodable, Identifiable {
    let line, source, start, length: Int
    let role, text: String
    let x, y, width, height, size: CGFloat
    var id: Int { line }
    var end: Int { start + length }
    var heading: Bool { role == "h1" || role == "h2" }
}

struct SlidePlan: Decodable {
    let version: Int
    let pages: [[SlideBlock]]
    let warning: String?

    static func read(_ text: String) -> SlidePlan {
        let unavailable = SlidePlan(version: 0, pages: [], warning: "無法預覽，請檢查文稿大小或轉換模組版本")
        if text.isEmpty { return SlidePlan(version: 1, pages: [], warning: nil) }
        return text.utf8CString.withUnsafeBufferPointer { bytes in
            let pointer = UnsafeRawPointer(bytes.baseAddress!).assumingMemoryBound(to: UInt8.self)
            guard let raw = can_content_slide_plan(pointer, bytes.count - 1) else { return unavailable }
            defer { can_engine_free_string(raw) }
            let data = Data(bytes: raw, count: strlen(raw))
            guard let plan = try? JSONDecoder().decode(SlidePlan.self, from: data), plan.version == 1 else { return unavailable }
            return plan
        }
    }

    func page(at offset: Int) -> Int {
        pages.lastIndex(where: { blocks in
            guard let b = blocks.first else { return false }
            return b.source <= offset
        }) ?? 0
    }

    // Provide editable insertion points without writing sample text to the document.
    func fields(_ index: Int) -> [SlideBlock] {
        guard version == 1 else { return [] }
        if pages.isEmpty && index == 0 {
            return [SlideBlock(line: 0, source: 0, start: 0, length: 0, role: "h1", text: "",
                               x: 52, y: 44, width: 856, height: 70, size: 40),
                    SlideBlock(line: 1, source: 0, start: 0, length: 0, role: "body", text: "",
                               x: 52, y: 136, width: 856, height: 50, size: 19)]
        }
        guard pages.indices.contains(index) else { return [] }
        var result = pages[index]
        if result.count == 1, let title = result.first, title.heading, title.y + title.height < 435 {
            result.append(SlideBlock(line: title.line + 1, source: title.end, start: title.end, length: 0, role: "body", text: "",
                                     x: 52, y: title.y + title.height + 22, width: 856, height: 50, size: 19))
        }
        return result
    }
}

extension DemoWorkspace {
    var activeSlide: Int { slidePlan.page(at: selection.location) }

    func editSlide(_ field: SlideBlock, value: String, page: Int, document expected: UUID) {
        guard canWrite, expected == document, field.role != "image",
              let live = slidePlan.fields(page).first(where: { $0.line == field.line && $0.role == field.role }),
              live.start == field.start,
              let range = Range(NSRange(location: live.start, length: live.length), in: draft),
              draft[range].utf8.elementsEqual(live.text.utf8),
              !value.utf8.elementsEqual(live.text.utf8) else { return }
        var replacement = value
        if slidePlan.pages.isEmpty {
            replacement = (live.heading ? "# " : "\n") + value
        } else if live.role == "body", live.length == 0 {
            replacement = "\n" + value
        }
        draft.replaceSubrange(range, with: replacement)
        selection = NSRange(location: live.start + replacement.utf16.count, length: 0)
    }

    func appendSlide() {
        guard canWrite else { return }
        draft += (draft.isEmpty ? "# " : "\n\n## ") + "新投影片"
        selection = NSRange(location: draft.utf16.count, length: 0)
    }

    func formatParagraph(_ prefix: String) {
        guard canWrite, selection.location <= draft.utf16.count else { return }
        let source = draft as NSString
        let line = source.lineRange(for: NSRange(location: selection.location, length: 0))
        let value = source.substring(with: line)
        guard !value.hasPrefix("![") else { return }
        let old = ["## ", "# ", "- "].first(where: { value.hasPrefix($0) }) ?? ""
        let next = old == prefix ? "" : prefix
        let span = NSRange(location: line.location, length: old.utf16.count)
        draft = source.replacingCharacters(in: span, with: next)
        selection = NSRange(location: max(line.location,selection.location - span.length) + next.utf16.count, length: 0)
    }
}
