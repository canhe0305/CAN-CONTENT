import CCanEngine
import AppKit
import CanContentKit

/// A run of slide text with the marks Word gives it (from can_conversion::Span).
package struct SlideSpan: Codable, Hashable {
    package var text: String
    package var bold = false, italic = false, strike = false, underline = false, sup = false, sub = false
    /// 0xRRGGBB.
    package var color: Int? = nil
    /// Background 0xRRGGBB; `<mark>` is yellow.
    package var highlight: Int? = nil
    /// Its own point size, in Word as on the slide; nil for the size of its paragraph.
    package var size: Int? = nil
    /// Its own typeface (a family name).
    package var font: String? = nil
    package var link: String? = nil
    private enum CodingKeys: String, CodingKey { case text, bold, italic, strike, underline, sup, sub, color, highlight, size, font, link }
    package init(text: String) { self.text = text }
    package init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        text = try c.decode(String.self, forKey: .text)
        bold = try c.decodeIfPresent(Bool.self, forKey: .bold) ?? false
        italic = try c.decodeIfPresent(Bool.self, forKey: .italic) ?? false
        strike = try c.decodeIfPresent(Bool.self, forKey: .strike) ?? false
        underline = try c.decodeIfPresent(Bool.self, forKey: .underline) ?? false
        sup = try c.decodeIfPresent(Bool.self, forKey: .sup) ?? false
        sub = try c.decodeIfPresent(Bool.self, forKey: .sub) ?? false
        color = try c.decodeIfPresent(Int.self, forKey: .color)
        highlight = try c.decodeIfPresent(Int.self, forKey: .highlight)
        size = try c.decodeIfPresent(Int.self, forKey: .size)
        font = try c.decodeIfPresent(String.self, forKey: .font)
        link = try c.decodeIfPresent(String.self, forKey: .link)
    }
    package func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(text, forKey: .text)
        try c.encode(bold, forKey: .bold); try c.encode(italic, forKey: .italic); try c.encode(strike, forKey: .strike)
        try c.encode(underline, forKey: .underline); try c.encode(sup, forKey: .sup); try c.encode(sub, forKey: .sub)
        try c.encodeIfPresent(color, forKey: .color); try c.encodeIfPresent(highlight, forKey: .highlight)
        try c.encodeIfPresent(size, forKey: .size); try c.encodeIfPresent(font, forKey: .font)
        try c.encodeIfPresent(link, forKey: .link)
    }

    /// The marks without the text, as an attribute value the slide editor keeps on its runs.
    var marksKey: String {
        var k = [bold ? "b" : "", italic ? "i" : "", underline ? "u" : "", strike ? "s" : "", sup ? "^" : "", sub ? "_" : ""].joined()
        if let color { k += ";c=\(color)" }
        if let highlight { k += ";h=\(highlight)" }
        if let size { k += ";z=\(size)" }
        if let font { k += ";f=\(font)" }
        if let link { k += ";l=\(link)" }
        return k
    }

    package init(text: String, marks: String) {
        self.text = text
        let parts = marks.components(separatedBy: ";")
        let flags = parts.first ?? ""
        (bold, italic, underline, strike, sup, sub) = (flags.contains("b"), flags.contains("i"), flags.contains("u"), flags.contains("s"), flags.contains("^"), flags.contains("_"))
        for p in parts.dropFirst() {
            if p.hasPrefix("c=") { color = Int(p.dropFirst(2)) }
            if p.hasPrefix("h=") { highlight = Int(p.dropFirst(2)) }
            if p.hasPrefix("z=") { size = Int(p.dropFirst(2)) }
            if p.hasPrefix("f=") { font = String(p.dropFirst(2)) }
            if p.hasPrefix("l=") { link = String(p.dropFirst(2)) }
        }
    }

    /// Runs back to the Markdown the conversion module reads, line by line (each line of a slide
    /// box is its own run of Markdown).
    package static func markup(_ runs: [SlideSpan]) -> String {
        var lines: [[SlideSpan]] = [[]]
        for run in runs {
            let pieces = run.text.components(separatedBy: "\n")
            for (k, piece) in pieces.enumerated() {
                if k > 0 { lines.append([]) }
                if !piece.isEmpty { var r = run; r.text = piece; lines[lines.count - 1].append(r) }
            }
        }
        return lines.map { line -> String in
            guard !line.isEmpty, let data = try? JSONEncoder().encode(line) else { return "" }
            return data.withUnsafeBytes { raw -> String in
                guard let base = raw.baseAddress?.assumingMemoryBound(to: UInt8.self),
                      let out = can_content_markup(base, raw.count) else { return line.map(\.text).joined() }
                defer { can_engine_free_string(out) }
                return (try? JSONDecoder().decode(String.self, from: Data(bytes: out, count: strlen(out)))) ?? line.map(\.text).joined()
            }
        }.joined(separator: "\n")
    }
}

/// Where formatted text sits in a block's Markdown (UTF-16 from the block's start), from
/// can_conversion::Mark. Characters outside every mark are Markdown syntax.
package struct SlideMark: Decodable, Equatable {
    package let at, len: Int
    package let style: SlideSpan
    private enum CodingKeys: String, CodingKey { case at, len }
    package init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        at = try c.decode(Int.self, forKey: .at)
        len = try c.decode(Int.self, forKey: .len)
        style = try SlideSpan(from: decoder)
    }
}

struct SlidePicture: Decodable, Equatable {
    let alt, path: String
}

/// A coloured shape only on the slide (can_conversion::Shape).
package struct SlideShape: Decodable, Equatable {
    package var fill = 0xFFFFFF
    package var ellipse = false
    /// Over the text rather than under it.
    package var front = false
    package var round = false
    /// A line (or arrow) from corner to corner of its box; `fill` is its colour.
    package var line = false
    package var arrow = false
    /// The arrow points back, to the line's start.
    package var back = false
    /// From the bottom left to the top right.
    package var flip = false
    /// Border colour of a filled shape.
    package var stroke: Int? = nil
    /// Border or line thickness, in points.
    package var weight = 0
    /// Opacity in percent.
    package var alpha = 100
    private enum CodingKeys: String, CodingKey { case fill, ellipse, front, round, line, arrow, back, flip, stroke, weight, alpha }
    package init(fill: Int, ellipse: Bool = false, front: Bool = false) { (self.fill, self.ellipse, self.front) = (fill, ellipse, front) }
    package init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        fill = try c.decodeIfPresent(Int.self, forKey: .fill) ?? 0xFFFFFF
        ellipse = try c.decodeIfPresent(Bool.self, forKey: .ellipse) ?? false
        front = try c.decodeIfPresent(Bool.self, forKey: .front) ?? false
        round = try c.decodeIfPresent(Bool.self, forKey: .round) ?? false
        line = try c.decodeIfPresent(Bool.self, forKey: .line) ?? false
        arrow = try c.decodeIfPresent(Bool.self, forKey: .arrow) ?? false
        back = try c.decodeIfPresent(Bool.self, forKey: .back) ?? false
        flip = try c.decodeIfPresent(Bool.self, forKey: .flip) ?? false
        stroke = try c.decodeIfPresent(Int.self, forKey: .stroke)
        weight = try c.decodeIfPresent(Int.self, forKey: .weight) ?? 0
        alpha = try c.decodeIfPresent(Int.self, forKey: .alpha) ?? 100
    }
}

/// The kinds of shape offered.
package enum ShapeKind: CaseIterable {
    case rect, round, ellipse, line, arrow
    package var name: String {
        switch self {
        case .rect: "矩形"
        case .round: "圓角矩形"
        case .ellipse: "圓形"
        case .line: "線條"
        case .arrow: "箭頭"
        }
    }
}

/// How a long paragraph is condensed on its slide (can_conversion::Point).
package struct SlidePoint: Decodable, Equatable {
    package var index = 0, count = 0
    package var own = false, off = false, stale = false
    private enum CodingKeys: String, CodingKey { case index, count, own, off, stale }
    package init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        index = try c.decodeIfPresent(Int.self, forKey: .index) ?? 0
        count = try c.decodeIfPresent(Int.self, forKey: .count) ?? 0
        own = try c.decodeIfPresent(Bool.self, forKey: .own) ?? false
        off = try c.decodeIfPresent(Bool.self, forKey: .off) ?? false
        stale = try c.decodeIfPresent(Bool.self, forKey: .stale) ?? false
    }
}

package struct SlideBlock: Decodable, Identifiable, Equatable {
    package let line, source, start, length: Int
    package let role, text: String
    package let x, y, width, height, size: CGFloat
    /// Set when the user placed the picture freely on the slide.
    package var placed: Bool = false
    /// The number of an ordered list item, 0 otherwise.
    package var number: Int = 0
    /// Word heading level 1–6, 0 for other blocks.
    package var level: Int = 0
    /// The text as Word formats it; the slide draws these instead of reading Markdown itself.
    var spans: [SlideSpan] = []
    /// Table cells as runs; the first row is the header.
    package var cells: [[[SlideSpan]]] = []
    /// Formatted text in the Markdown, for the Word view; empty for plain or literal text.
    package var marks: [SlideMark] = []
    /// Shown on the slide but changed only in Word (tables, Word image directives).
    package var fixed: Bool = false
    /// Kept in Word only: off the slide, in its speaker notes.
    package var notes: Bool = false
    var picture: SlidePicture? = nil
    /// Only on the slide (a text box, or a presenter's note), not in the paper.
    package var only: Bool = false
    /// Alignment on the slide only (left, center, right, justify).
    package var align: String? = nil
    /// A long paragraph shown as one sentence (or the writer's words); `full` is the whole of it.
    package var point: SlidePoint? = nil
    package var full: [SlideSpan] = []
    package var shape: SlideShape? = nil
    package var id: Int { line }
    /// A shape that covers the whole slide under the text: the slide's background.
    package var background: Bool { shape.map { !$0.front } == true && x == 0 && y == 0 && width == 960 && height == 540 }
    /// Drawing order (can_conversion::layer): background, shapes under the text, text and
    /// pictures, shapes over them.
    package var layer: Int { shape.map { $0.front ? 3 : background ? 0 : 1 } ?? 2 }
    /// Shown condensed on the slide.
    package var condensed: Bool { point.map { !$0.off } ?? false }
    /// The slide shows its own words for this Word text.
    package var rewritten: Bool { point?.own == true }
    /// Text whose slide words can differ from Word.
    var slideText: Bool { length > 0 && !only && !notes && !fixed && role != "image" && role != "table" }
    private enum CodingKeys: String, CodingKey { case line, source, start, length, role, text, x, y, width, height, size, placed, number, level, spans, cells, marks, fixed, notes, picture, only, point, full, align, shape }
    init(line: Int, source: Int, start: Int, length: Int, role: String, text: String,
         x: CGFloat, y: CGFloat, width: CGFloat, height: CGFloat, size: CGFloat, placed: Bool = false) {
        (self.line, self.source, self.start, self.length, self.role, self.text) = (line, source, start, length, role, text)
        (self.x, self.y, self.width, self.height, self.size, self.placed) = (x, y, width, height, size, placed)
    }
    package init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(line: try c.decode(Int.self, forKey: .line), source: try c.decode(Int.self, forKey: .source),
                  start: try c.decode(Int.self, forKey: .start), length: try c.decode(Int.self, forKey: .length),
                  role: try c.decode(String.self, forKey: .role), text: try c.decode(String.self, forKey: .text),
                  x: try c.decode(CGFloat.self, forKey: .x), y: try c.decode(CGFloat.self, forKey: .y),
                  width: try c.decode(CGFloat.self, forKey: .width), height: try c.decode(CGFloat.self, forKey: .height),
                  size: try c.decode(CGFloat.self, forKey: .size),
                  placed: try c.decodeIfPresent(Bool.self, forKey: .placed) ?? false)
        number = try c.decodeIfPresent(Int.self, forKey: .number) ?? 0
        level = try c.decodeIfPresent(Int.self, forKey: .level) ?? 0
        spans = try c.decodeIfPresent([SlideSpan].self, forKey: .spans) ?? []
        cells = try c.decodeIfPresent([[[SlideSpan]]].self, forKey: .cells) ?? []
        marks = try c.decodeIfPresent([SlideMark].self, forKey: .marks) ?? []
        fixed = try c.decodeIfPresent(Bool.self, forKey: .fixed) ?? false
        notes = try c.decodeIfPresent(Bool.self, forKey: .notes) ?? false
        picture = try c.decodeIfPresent(SlidePicture.self, forKey: .picture)
        only = try c.decodeIfPresent(Bool.self, forKey: .only) ?? false
        align = try c.decodeIfPresent(String.self, forKey: .align)
        point = try c.decodeIfPresent(SlidePoint.self, forKey: .point)
        full = try c.decodeIfPresent([SlideSpan].self, forKey: .full) ?? []
        shape = try c.decodeIfPresent(SlideShape.self, forKey: .shape)
    }
    package var end: Int { start + length }
    /// h1 and h2 open slides; Word headings 3–6 sit inside one.
    package var heading: Bool { role == "h1" || role == "h2" }
    package var bold: Bool { role.hasPrefix("h") }
    package var imagePath: String? { picture?.path }
    package var runs: [SlideSpan] { spans.isEmpty ? [SlideSpan(text: text)] : spans }
}

package struct SlidePlan: Decodable, @unchecked Sendable {
    let version: Int
    package let pages: [[SlideBlock]]
    package let warning: String?
    /// Point sizes for h1, h2 and body text on the slide.
    var sizes: [CGFloat]? = nil
    /// 0-based slide indices whose Word-derived speaker notes are suppressed.
    var ownNotesList: [Int]? = nil
    /// The slides' colours and fonts.
    var theme: SlideTheme? = nil
    private enum CodingKeys: String, CodingKey {
        case version, pages, warning, sizes, ownNotesList = "own_notes", theme
    }
    package var look: SlideTheme { theme ?? .plain }
    static let defaultSizes: [CGFloat] = [40, 29, 19]
    package var style: [CGFloat] { sizes?.count == 3 ? sizes! : Self.defaultSizes }

    /// Whether slide `index` hides all Word-derived speaker notes so only custom prompts show.
    package func ownNotes(_ index: Int) -> Bool {
        ownNotesList?.contains(index) == true
    }

    /// Whether slide `index` has any Word-derived speaker notes (condensed/rewritten rest or Word-only paragraphs).
    package func hasWordNotes(_ index: Int) -> Bool {
        guard version == 1, pages.indices.contains(index) else { return false }
        let hasRest = fields(index).contains { b in
            b.condensed && !b.full.map(\.text).joined().trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
        if hasRest { return true }
        return notes(index).contains { !$0.only }
    }

    nonisolated static func read(_ text: String) -> SlidePlan {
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
    package func fields(_ index: Int) -> [SlideBlock] {
        guard version == 1 else { return [] }
        if pages.isEmpty && index == 0 {
            return [SlideBlock(line: 0, source: 0, start: 0, length: 0, role: "h1", text: "",
                               x: 52, y: 44, width: 856, height: 70, size: 40),
                    SlideBlock(line: 1, source: 0, start: 0, length: 0, role: "body", text: "",
                               x: 52, y: 136, width: 856, height: 50, size: 19)]
        }
        guard pages.indices.contains(index) else { return [] }
        return pages[index].filter { !$0.notes }
    }

    /// The slide's speaker notes: paragraphs kept in Word only.
    package func notes(_ index: Int) -> [SlideBlock] {
        guard version == 1, pages.indices.contains(index) else { return [] }
        return pages[index].filter(\.notes)
    }
}

private extension Int {
    func clamped(_ low: Int, _ high: Int) -> Int { Swift.min(Swift.max(self, low), high) }
}

extension DemoWorkspace {
    package var activeSlide: Int { (planReady ? slidePlan : slides).page(at: selection.location) }

    /// The slide the user is currently looking at in the Slides column, falling back to `activeSlide`.
    package var currentSlide: Int {
        let count = (planReady ? slidePlan : slides).pages.count
        guard count > 0 else { return 0 }
        return min(max(0, viewedSlide ?? activeSlide), count - 1)
    }

    package func editSlide(_ field: SlideBlock, value: String, plain: String? = nil, page: Int, document expected: UUID) {
        // Word text: the words on the slide change, the paper does not. A change of format only (the
        // same words) has already gone to the paper.
        if field.slideText {
            if let plain, !ownFormat, Self.paperWords(field), plain == field.runs.map(\.text).joined() { return }
            guard value != slideWords(field) else { return }
            setPoint(field, value == field.text ? .auto : .own(value), document: expected)
            return
        }
        // Text inside a hidden comment: one line, and never the comment's end.
        let value = field.only ? Self.commentSafe(value) : value
        // A box only on the slide is removed with Delete, not by clearing it.
        if field.only && value.trimmingCharacters(in: .whitespaces).isEmpty { return }
        guard canWrite, expected == document, field.role != "image", !field.fixed,
              let live = (field.notes && slidePlan.pages.indices.contains(page) ? slidePlan.pages[page] : slidePlan.fields(page))
                .first(where: { $0.line == field.line && $0.role == field.role }),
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

    /// Store a free position for an object, in points on the 960 × 540 slide; nil returns it to the
    /// automatic layout. Pictures keep it in the image title, text in a trailing `<!-- can:… -->`.
    package func placeObject(_ field: SlideBlock, at rect: CGRect?, document expected: UUID) {
        placeObjects([(field, rect)], document: expected)
    }

    /// Place several objects in one edit (one undo step). The first time an object on a slide is
    /// placed by hand, the others on that slide are pinned where they are, as in Keynote: moving one
    /// never makes the rest flow into its old place.
    package func placeObjects(_ items: [(SlideBlock, CGRect?)], document expected: UUID) {
        // Tables and Word image directives keep their place; they change in Word.
        let items = items.filter { $0.0.length > 0 && !$0.0.fixed }
        guard canWrite, expected == document, !items.isEmpty else { return }
        let before = slidePlan
        var all = items
        if items.contains(where: { $0.1 != nil }) {
            let moved = Set(items.map(\.0.line))
            let pages = Set(items.compactMap { item in slidePlan.pages.firstIndex { $0.contains { $0.line == item.0.line } } })
            for page in pages.sorted() {
                for b in slidePlan.pages[page] where !b.placed && !b.fixed && !b.notes && b.length > 0 && !moved.contains(b.line) {
                    all.append((b, drawnRect(b)))
                }
            }
        }
        let source = NSMutableString(string: draft)
        var changed = false
        // From the end, so earlier offsets stay valid.
        for (field, rect) in all.sorted(by: { $0.0.start > $1.0.start }) {
            guard field.length > 0, !field.fixed, NSMaxRange(NSRange(location: field.start, length: field.length)) <= source.length,
                  source.substring(with: NSRange(location: field.start, length: field.length)) == field.text else { continue }
            let place = rect.map { r -> [Int] in
                // Keep the whole object on the slide (as can_conversion::inside), shrinking it when larger.
                let k = min(1, 960 / max(1, r.width), 540 / max(1, r.height))
                let w = Int((r.width * k).rounded()).clamped(8, 960), h = Int((r.height * k).rounded()).clamped(8, 540)
                return [Int(r.minX.rounded()).clamped(0, 960 - w), Int(r.minY.rounded()).clamped(0, 540 - h), w, h]
            }
            if field.role == "image" {
                guard let parts = DraftImages.parts(field.text) else { continue }
                let line = DraftImages.line(alt: parts.alt, path: parts.path, place: place)
                guard line != field.text else { continue }
                source.replaceCharacters(in: NSRange(location: field.start, length: field.length), with: line)
            } else if let shape = field.shape {
                // A shape is its line: written again with the new rectangle; a straight line stays one point thick.
                guard let rect else { continue }
                let r = Self.storedShapeRect(field, rect)
                let w = Int(r.width.rounded()).clamped(1, 960), h = Int(r.height.rounded()).clamped(1, 540)
                let place = [Int(r.minX.rounded()).clamped(0, 960 - w), Int(r.minY.rounded()).clamped(0, 540 - h), w, h]
                let line = Self.shapeLine(place, shape)
                guard line != field.text else { continue }
                source.replaceCharacters(in: NSRange(location: field.start, length: field.length), with: line)
            } else if field.only {
                // A slide-only box keeps its position inside its own comment; it is always placed.
                guard let place, field.start > field.source else { continue }
                let head = NSRange(location: field.source, length: field.start - field.source)
                let line = Self.onlyPrefix + "\(place[0]),\(place[1]),\(place[2]),\(place[3])" + (field.align.map { ",\($0)" } ?? "") + " "
                guard source.substring(with: head) != line else { continue }
                source.replaceCharacters(in: head, with: line)
            } else {
                // The marker sits between the text and the end of its last line (a paragraph may run
                // over several lines), after the paragraph's condensing choice if it has one.
                guard let span = Self.trailing(field, in: source) else { continue }
                let marks = source.substring(with: span)
                let marker = Self.styleParts(marks) + Self.pointPart(marks)
                    + (place.map { " <!-- can:\($0[0]),\($0[1]),\($0[2]),\($0[3]) -->" } ?? "")
                guard source.substring(with: span) != marker else { continue }
                source.replaceCharacters(in: span, with: marker)
            }
            changed = true
        }
        guard changed else { return }
        let caret = items[0].0
        let oldPicked = pickedObject
        let oldLines = pickedLines
        draft = source as String
        keepPages(before)
        let now = slidePlan.pages.joined().first(where: { $0.line == caret.line && $0.text == caret.text })
            ?? slidePlan.pages.joined().first(where: { $0.text == caret.text && abs($0.start - caret.start) <= 40 })
        if let now {
            selectionFromSlides = true
            selection = NSRange(location: now.start, length: now.length)
            if let oldPicked, oldLines.count == 1, oldPicked.line == caret.line,
               let newPage = slidePlan.pages.firstIndex(where: { $0.contains { $0.line == now.line } }) {
                pickedObject = PickedObject(document: document, page: newPage, line: now.line)
                pickedLines = [now.line]
                viewedSlide = newPage
            }
        }
        message = items.allSatisfy({ $0.1 == nil }) ? "已回到自動版式" : "已移動 · ⌘Z 復原"
    }

    /// Every object on a slide back to the automatic layout (text boxes only on the slide stay).
    package func resetSlide(_ page: Int, document expected: UUID) {
        guard slidePlan.pages.indices.contains(page) else { return }
        placeObjects(slidePlan.pages[page].filter { $0.placed && !$0.fixed && !$0.only }.map { ($0, nil) }, document: expected)
    }

    // MARK: Shapes and the slide's background

    static let shapePrefix = "<!-- can:shape "

    /// The line of a shape (can_conversion::shape_line).
    static func shapeLine(_ r: [Int], _ s: SlideShape) -> String {
        var flags = ""
        if s.line {
            flags += s.arrow ? ",arrow" : ",line"
            if s.arrow && s.back { flags += ",back" }
            if s.flip { flags += ",flip" }
        } else {
            if s.ellipse { flags += ",ellipse" } else if s.round { flags += ",round" }
        }
        if s.front { flags += ",front" }
        if !s.line, let stroke = s.stroke { flags += ",stroke=" + String(format: "%06X", stroke & 0xFFFFFF) }
        let weight = min(48, max(0, s.weight))
        if s.line ? weight > 0 && weight != 3 : s.stroke != nil && weight > 0 { flags += ",weight=\(weight)" }
        if (1..<100).contains(s.alpha) { flags += ",alpha=\(s.alpha)" }
        return shapePrefix + "\(r[0]),\(r[1]),\(r[2]),\(r[3]),\(String(format: "%06X", s.fill & 0xFFFFFF))" + flags + " -->"
    }

    /// Where an object is drawn, in slide points: a picture fitted in its box, text as tall as its
    /// words, a straight line given room to be picked.
    package func drawnRect(_ b: SlideBlock) -> CGRect {
        if b.role == "image" { return fittedRect(b) }
        var r = CGRect(x: b.x, y: b.y, width: b.width, height: b.height)
        if let shape = b.shape {
            if shape.line && b.height < 6 { r = CGRect(x: b.x, y: b.y + b.height / 2 - Self.lineRoom / 2, width: b.width, height: Self.lineRoom) }
            if shape.line && b.width < 6 { r = CGRect(x: b.x + b.width / 2 - Self.lineRoom / 2, y: r.minY, width: Self.lineRoom, height: r.height) }
            return r
        }
        if b.role != "table", b.length > 0 {
            let indent: CGFloat = b.role == "list" ? b.size + 4 : b.role == "number" ? b.size * 1.6 + 4 : 0
            let height = TextHeights.height(b.runs, size: b.size, heading: b.bold, look: slides.look, width: max(20, b.width - indent))
            r.size.height = min(max(ceil(height) + 8, b.size * 1.3), max(20, 540 - r.minY))
        }
        return r
    }

    /// The height (or width) a straight line is drawn and picked in.
    static let lineRoom: CGFloat = 16

    /// The box to store for a shape drawn at `r`: a straight line keeps its one-point thickness
    /// unless it was pulled clearly askew.
    static func storedShapeRect(_ b: SlideBlock, _ r: CGRect) -> CGRect {
        guard let shape = b.shape, shape.line else { return r }
        var out = r
        if b.height < 6, r.height < lineRoom + 6 { out = CGRect(x: out.minX, y: (out.midY - 0.5).rounded(), width: out.width, height: 1) }
        if b.width < 6, r.width < lineRoom + 6 { out = CGRect(x: (out.midX - 0.5).rounded(), y: out.minY, width: 1, height: out.height) }
        return out
    }

    /// A free place on a slide for a new object of this size, from the top: where nothing is; else
    /// where no words are (over a picture or a shape); else stepped down from the last new one.
    /// Shapes also keep clear of other shapes. A new object never hides words.
    func freeSpot(page: Int, size: CGSize, shape: Bool = false) -> CGRect {
        let objects = slidePlan.pages.indices.contains(page) ? slidePlan.pages[page].filter { !$0.notes && !$0.background } : []
        let w = min(size.width, 856), h = min(size.height, 452)
        func find(_ keep: (SlideBlock) -> Bool) -> CGRect? {
            let taken = objects.filter(keep).map { fittedRect($0).insetBy(dx: -6, dy: -6) }
            for y in stride(from: CGFloat(44), through: 496 - h, by: 12) {
                for x in [52, (960 - w) / 2, 908 - w] {
                    let r = CGRect(x: x, y: y, width: w, height: h)
                    if !taken.contains(where: { $0.intersects(r) }) { return r }
                }
            }
            return nil
        }
        if let r = find({ shape || $0.shape == nil }) { return r }
        if let r = find({ $0.shape == nil ? $0.role != "image" && $0.role != "table" : shape }) { return r }
        let count = CGFloat(objects.filter { $0.only && (shape == ($0.shape != nil)) }.count)
        let rows = max(1, floor((540 - 44 - h) / (h + 8)) + 1)
        let row = count.truncatingRemainder(dividingBy: rows), column = floor(count / rows).truncatingRemainder(dividingBy: 4)
        return CGRect(x: min(52 + column * 40, 960 - w), y: min(44 + row * (h + 8), 540 - h), width: w, height: h)
    }

    /// A new shape on a slide, picked, under the text.
    package func addShape(page: Int, ellipse: Bool, fill: Int = 0xFAE040, document expected: UUID) {
        addShape(page: page, kind: ellipse ? .ellipse : .rect, fill: fill, document: expected)
    }

    package func addShape(page: Int, kind: ShapeKind, fill: Int? = nil, document expected: UUID) {
        let flat = kind == .line || kind == .arrow
        let size = flat ? CGSize(width: 300, height: Self.lineRoom) : CGSize(width: 240, height: kind == .ellipse ? 240 : 150)
        var r = freeSpot(page: page, size: size, shape: true)
        if flat { r = CGRect(x: r.minX, y: r.midY.rounded(), width: r.width, height: 1) }
        var look = SlideShape(fill: fill ?? (flat ? 0x121214 : 0xFAE040), ellipse: kind == .ellipse)
        look.round = kind == .round
        look.line = flat
        look.arrow = kind == .arrow
        let line = Self.shapeLine([Int(r.minX), Int(r.minY), Int(r.width), Int(r.height)], look)
        guard let end = insertSlideLine(line, page: page, document: expected) else { return }
        let start = end - line.utf16.count
        if let box = slidePlan.pages.joined().first(where: { $0.shape != nil && $0.source == start }) {
            let page = slidePlan.pages.firstIndex { $0.contains { $0.line == box.line } } ?? page
            pick(page: page, line: box.line, extend: false)
        }
        message = "已新增\(kind.name) · 只在投影片"
    }

    /// Change shapes: colour, outline or layer.
    package func setShapes(_ blocks: [SlideBlock], document expected: UUID, _ change: (inout SlideShape) -> Void) {
        guard canWrite, expected == document else { return }
        let source = NSMutableString(string: draft)
        var changed = false
        for b in blocks.sorted(by: { $0.start > $1.start }) {
            guard var shape = b.shape, NSMaxRange(NSRange(location: b.start, length: b.length)) <= source.length,
                  source.substring(with: NSRange(location: b.start, length: b.length)) == b.text else { continue }
            change(&shape)
            let line = Self.shapeLine([Int(b.x), Int(b.y), Int(b.width), Int(b.height)], shape)
            guard line != b.text else { continue }
            source.replaceCharacters(in: NSRange(location: b.start, length: b.length), with: line)
            changed = true
        }
        guard changed else { return }
        draft = source as String
        message = "已更改形狀 · ⌘Z 復原"
    }

    /// The slide's background colour: a shape over the whole slide, under everything; nil removes it.
    package func setBackground(page: Int, fill: Int?, document expected: UUID) {
        guard canWrite, expected == document, slidePlan.pages.indices.contains(page) else { return }
        if let bg = slidePlan.pages[page].first(where: \.background) {
            if let fill {
                setShapes([bg], document: expected) { $0.fill = fill }
            } else {
                let source = NSMutableString(string: draft)
                var cut = (source as NSString).lineRange(for: NSRange(location: bg.source, length: bg.length))
                if NSMaxRange(cut) < source.length {
                    let next = source.lineRange(for: NSRange(location: NSMaxRange(cut), length: 0))
                    if source.substring(with: next).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { cut.length += next.length }
                }
                source.replaceCharacters(in: cut, with: "")
                draft = source as String
                selection = NSRange(location: min(selection.location, draft.utf16.count), length: 0)
            }
        } else if let fill {
            insertSlideLine(Self.shapeLine([0, 0, 960, 540], SlideShape(fill: fill)), page: page, document: expected)
        }
        message = fill == nil ? "已移除這頁的背景" : "已設定這頁的背景色 · 只在投影片"
    }

    /// Move a shape one layer up or down among the shapes of its layer on its slide, by trading
    /// lines with its neighbour (a later line lies on top).
    package func shiftLayer(_ b: SlideBlock, by delta: Int, page: Int, document expected: UUID) {
        guard canWrite, expected == document, let shape = b.shape, slidePlan.pages.indices.contains(page) else { return }
        let peers = slidePlan.pages[page].filter { $0.shape?.front == shape.front && !$0.background }
        guard let i = peers.firstIndex(where: { $0.line == b.line }), peers.indices.contains(i + delta) else { return }
        let other = peers[i + delta]
        let (first, second) = b.start < other.start ? (b, other) : (other, b)
        let source = NSMutableString(string: draft)
        guard NSMaxRange(NSRange(location: second.start, length: second.length)) <= source.length else { return }
        source.replaceCharacters(in: NSRange(location: second.start, length: second.length), with: first.text)
        source.replaceCharacters(in: NSRange(location: first.start, length: first.length), with: second.text)
        draft = source as String
        // The shape is now on its neighbour's line.
        pick(page: page, line: other.line, extend: false)
        message = delta > 0 ? "已上移一層" : "已下移一層"
    }

    /// Whether a shape can go one layer up or down.
    package func canShiftLayer(_ b: SlideBlock, by delta: Int, page: Int) -> Bool {
        guard let shape = b.shape, slidePlan.pages.indices.contains(page) else { return false }
        let peers = slidePlan.pages[page].filter { $0.shape?.front == shape.front && !$0.background }
        guard let i = peers.firstIndex(where: { $0.line == b.line }) else { return false }
        return peers.indices.contains(i + delta)
    }

    // MARK: Condensing, slide-only text and presenter's notes

    static let onlyPrefix = "<!-- can:only "
    static let notePrefix = "<!-- can:note "
    static let ownNotesLine = "<!-- can:notes=own -->"

    /// Text that can live inside a hidden comment: one line, without the comment's end.
    static func commentSafe(_ text: String) -> String {
        text.replacingOccurrences(of: "\r\n", with: "<br>").replacingOccurrences(of: "\n", with: "<br>")
            .replacingOccurrences(of: "\r", with: "<br>").replacingOccurrences(of: "-->", with: "→")
            .replacingOccurrences(of: "--", with: "—")
    }

    /// Comment text as it is edited: `<br>` is a line break.
    package static func commentText(_ text: String) -> String { text.replacingOccurrences(of: "<br>", with: "\n") }

    /// can_conversion::text_hash.
    static func textHash(_ text: String) -> String {
        let h = text.utf8.reduce(UInt32(0x811c9dc5)) { ($0 ^ UInt32($1)) &* 0x0100_0193 }
        return String(format: "%08x", h)
    }

    /// What the edit field shows for an object: the slide's own words, the sentence shown, or the
    /// Word text as written.
    func slideWords(_ field: SlideBlock) -> String {
        if field.only { return Self.commentText(field.text) }
        if field.rewritten || field.condensed { return pointText(field) }
        return field.text
    }

    /// Edit Word text from the speaker notes: notes show the paper's own words, so this changes the
    /// paper (the slide follows, as for any Word edit). Blank lines split the paragraph into
    /// separate paragraphs (keeping `<!-- can:notes -->` on each piece when editing a Word-only note).
    package func editPaper(_ field: SlideBlock, value: String, document expected: UUID) {
        guard canWrite, expected == document, field.length > 0, !field.only, !field.fixed,
              let range = Range(NSRange(location: field.start, length: field.length), in: draft),
              draft[range].utf8.elementsEqual(field.text.utf8), value != field.text,
              !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        let before = slidePlan
        let normalized = value.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        let pieces = normalized.components(separatedBy: "\n\n")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        guard !pieces.isEmpty else { return }
        if pieces.count == 1 {
            let text = normalized
            draft.replaceSubrange(range, with: text)
            selection = NSRange(location: field.start + text.utf16.count, length: 0)
            keepPages(before)
            return
        }
        let source = draft as NSString
        let span = Self.trailing(field, in: source) ?? NSRange(location: field.end, length: 0)
        let whole = NSRange(location: field.start, length: NSMaxRange(span) - field.start)
        let align = Self.styleParts(source.substring(with: span))
        let page = slidePlan.pages.firstIndex { $0.contains { $0.line == field.line } } ?? currentSlide
        let outPieces: [String]
        if field.notes {
            outPieces = pieces.map { $0 + Self.notesMark }
        } else {
            outPieces = placeSplitPieces(pieces, from: field, align: align, page: page)
        }
        let joined = outPieces.joined(separator: "\n\n")
        draft = source.replacingCharacters(in: whole, with: joined)
        selectionFromSlides = true
        selection = NSRange(location: field.start + joined.utf16.count, length: 0)
        viewedSlide = page
        pickedObject = nil
        pickedLines = []
        message = "已拆成 \(pieces.count) 段 · ⌘Z 復原"
    }

    // MARK: Sentence splitting and manual paragraph division

    /// Whether `page` already has manually placed Word/text objects (so newly split or promoted
    /// paragraphs should receive explicit coordinates instead of colliding at y=44).
    private func hasPlacedLayout(on page: Int) -> Bool {
        guard slidePlan.pages.indices.contains(page) else { return false }
        return slidePlan.pages[page].contains { $0.placed && !$0.notes && !$0.background && $0.shape == nil }
    }

    /// Format a trailing ` <!-- can:x,y,w,h -->` marker clamped inside 960 × 540.
    private func placeMarker(for r: CGRect) -> String {
        let k = min(1, 960 / max(1, r.width), 540 / max(1, r.height))
        let w = Int((r.width * k).rounded()).clamped(8, 960)
        let h = Int((r.height * k).rounded()).clamped(8, 540)
        let x = Int(r.minX.rounded()).clamped(0, 960 - w)
        let y = Int(r.minY.rounded()).clamped(0, 540 - h)
        return " <!-- can:\(x),\(y),\(w),\(h) -->"
    }

    /// Measure a paragraph's rendered height on the slide at `width`.
    private func boxHeight(for text: String, size: CGFloat, heading: Bool, width: CGFloat) -> CGFloat {
        let plain = Self.plainApproximation(text)
        let h = TextHeights.height([SlideSpan(text: plain.isEmpty ? text : plain)], size: size, heading: heading, look: slides.look, width: max(20, width))
        return min(max(ceil(h) + 8, size * 1.3), 460)
    }

    /// Assign explicit stacked `<!-- can:x,y,w,h -->` coordinates to split pieces when `field` is
    /// already placed or sits on a slide with placed objects, so split paragraphs stay in place
    /// instead of jumping to the top of the slide.
    private func placeSplitPieces(_ pieces: [String], from field: SlideBlock, align: String, page: Int) -> [String] {
        guard !field.notes, (field.placed || hasPlacedLayout(on: page)) else {
            return pieces.enumerated().map { i, p in p + (i == 0 ? align : "") }
        }
        let base = drawnRect(field)
        let width = min(856, max(120, base.width))
        let x = min(max(0, base.minX), 960 - width)
        var taken = slidePlan.pages.indices.contains(page)
            ? slidePlan.pages[page].filter { !$0.notes && !$0.background && $0.shape == nil && $0.line != field.line }.map { drawnRect($0) }
            : []
        var curY = base.minY
        var out: [String] = []
        for (i, piece) in pieces.enumerated() {
            let h = boxHeight(for: piece, size: field.size, heading: field.bold, width: width)
            var rect = CGRect(x: x, y: curY, width: width, height: h)
            if rect.maxY > 532 || taken.contains(where: { $0.intersects(rect.insetBy(dx: 2, dy: 2)) }) {
                var found: CGRect?
                let maxY = max(44, 532 - h)
                let startY = min(max(44, curY), maxY)
                let candidates = Array(stride(from: startY, through: maxY, by: 12))
                    + Array(stride(from: CGFloat(44), through: startY, by: 12))
                for yTry in candidates {
                    let cand = CGRect(x: x, y: yTry, width: width, height: h)
                    if !taken.contains(where: { $0.intersects(cand.insetBy(dx: 2, dy: 2)) }) {
                        found = cand
                        break
                    }
                }
                rect = found ?? CGRect(x: x, y: min(max(0, curY), max(0, 540 - h)), width: width, height: h)
            }
            taken.append(rect)
            curY = rect.maxY + 10
            out.append(piece + (i == 0 ? align : "") + placeMarker(for: rect))
        }
        return out
    }

    /// How a paragraph can be split from the slide or speaker notes.
    package enum SplitMode {
        /// Split at single line breaks (`\n`) into independent paragraphs.
        case lines
        /// Split into one independent paragraph per sentence.
        case sentences
        /// Keep the sentence currently shown on the slide as its own paragraph, and move the rest
        /// into Word-only speaker notes (`<!-- can:notes -->`) with no duplication.
        case restToNotes
    }

    /// Whether a `.` at `chars[dot]` ends an abbreviation or caption/section number (mirroring
    /// `can_conversion::is_non_terminal_dot`).
    private static func isNonTerminalDot(_ chars: [Character], from: Int, dot: Int) -> Bool {
        guard dot + 1 < chars.count, chars[dot + 1].isWhitespace else { return false }
        var tokStart = dot
        while tokStart > from && !chars[tokStart - 1].isWhitespace { tokStart -= 1 }
        let raw = String(chars[tokStart..<dot])
        let trimSet = CharacterSet(charactersIn: "([\"'“‘「（")
        let word = String(raw.unicodeScalars.drop(while: { trimSet.contains($0) }))
        guard !word.isEmpty else { return false }
        if word.contains(".") && word.contains(where: { $0.isASCII && $0.isLetter }) { return true }
        if word.count == 1 && word.allSatisfy({ $0.isASCII && $0.isLetter }) { return true }
        let lower = word.lowercased()
        let abbrevs: Set<String> = [
            "fig", "figs", "tab", "tabs", "no", "nos", "vol", "vols", "ch", "sec", "p", "pp",
            "ed", "eds", "al", "etc", "vs", "dr", "mr", "mrs", "ms", "prof", "jr", "sr", "st",
            "inc", "ltd", "co", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept",
            "oct", "nov", "dec", "cf", "approx", "est", "dept", "univ",
        ]
        if abbrevs.contains(lower) { return true }
        let isNum = word.allSatisfy({ ($0.isASCII && $0.isNumber) || $0 == "." }) && word.contains(where: { $0.isASCII && $0.isNumber })
        let isRoman = word.count <= 5 && word.allSatisfy({ "IVXLC".contains($0) })
        if isNum || isRoman {
            let lead = String(chars[from..<tokStart]).trimmingCharacters(in: .whitespacesAndNewlines)
            if lead.isEmpty { return true }
            let leadLower = lead.hasSuffix(".") ? String(lead.dropLast()).lowercased() : lead.lowercased()
            let labels: Set<String> = [
                "figure", "fig", "table", "tab", "section", "sec", "chapter", "ch", "part",
                "step", "no", "appendix", "exhibit", "plate", "diagram", "chart", "box", "case",
                "item", "圖", "图", "表",
            ]
            if labels.contains(leadLower) { return true }
        }
        return false
    }

    /// Sentence ranges in `text`, matching `can_conversion::sentences` (Chinese & English
    /// punctuation, line breaks, and abbreviation / caption-number protection).
    package static func sentenceRanges(in text: String) -> [Range<String.Index>] {
        let chars = Array(text)
        let indices = Array(text.indices)
        var out: [Range<String.Index>] = []
        var from = 0
        var i = 0
        let closers: Set<Character> = ["」", "』", "）", ")", "\"", "”", "’"]
        while i < chars.count {
            let c = chars[i]
            let end: Bool
            if "。！？!?；\n".contains(c) {
                end = true
            } else if c == "." {
                let nextSpace = (i + 1 >= chars.count) || chars[i + 1].isWhitespace
                end = nextSpace && !isNonTerminalDot(chars, from: from, dot: i)
            } else {
                end = false
            }
            i += 1
            if end {
                while i < chars.count && closers.contains(chars[i]) { i += 1 }
                if chars[from..<i].contains(where: { !$0.isWhitespace }) {
                    let lo = indices[from]
                    let hi = i < indices.count ? indices[i] : text.endIndex
                    out.append(lo..<hi)
                }
                from = i
            }
        }
        if from < chars.count, chars[from...].contains(where: { !$0.isWhitespace }) {
            out.append(indices[from]..<text.endIndex)
        }
        return out
    }

    /// Sentences of a paragraph, ready for display and per-sentence actions in the speaker notes.
    package static func splitSentences(_ text: String) -> [String] {
        sentenceRanges(in: text)
            .map { String(text[$0]).trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
    }

    /// Strip inline Markdown markers for fuzzy sentence matching when a sentence carries bold/italic/colour spans.
    private static func plainApproximation(_ md: String) -> String {
        var s = md
        let patterns = [
            "<span[^>]*>", "</span>", "</?u>", "</?sup>", "</?sub>", "</?mark>",
            "\\[([^\\]]+)\\]\\([^)]+\\)", "\\*\\*\\*|\\*\\*|~~",
        ]
        for p in patterns {
            let rep = p.hasPrefix("\\[") ? "$1" : ""
            s = s.replacingOccurrences(of: p, with: rep, options: .regularExpression)
        }
        return s.replacingOccurrences(of: "*", with: "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Locate a plain-text sentence inside the block's raw Markdown text.
    private static func locateSentence(_ sentence: String, in raw: String) -> Range<String.Index>? {
        let needle = sentence.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !needle.isEmpty else { return nil }
        if let direct = raw.range(of: needle) { return direct }
        for r in sentenceRanges(in: raw) {
            let chunk = String(raw[r]).trimmingCharacters(in: .whitespacesAndNewlines)
            if chunk == needle || plainApproximation(chunk) == needle { return r }
        }
        for r in sentenceRanges(in: raw) {
            let plain = plainApproximation(String(raw[r]))
            if !plain.isEmpty && (plain.contains(needle) || needle.contains(plain)) { return r }
        }
        return nil
    }

    /// Split a paragraph by line breaks, by sentences, or into "canvas sentence + rest in notes".
    package func splitParagraph(_ field: SlideBlock, mode: SplitMode, page: Int, document expected: UUID) {
        guard canWrite, expected == document, field.length > 0, !field.only, !field.fixed,
              field.role != "image", field.role != "table", !field.bold,
              let range = Range(NSRange(location: field.start, length: field.length), in: draft),
              draft[range].utf8.elementsEqual(field.text.utf8) else { return }
        let source = draft as NSString
        let span = Self.trailing(field, in: source) ?? NSRange(location: field.end, length: 0)
        let whole = NSRange(location: field.start, length: NSMaxRange(span) - field.start)
        let marks = source.substring(with: span)
        let align = Self.styleParts(marks)
        let suffix = field.notes ? Self.notesMark : ""
        let pieces: [String]
        let label: String
        switch mode {
        case .lines:
            let rows = field.text.components(separatedBy: "\n")
                .map { $0.trimmingCharacters(in: .whitespaces) }
                .filter { !$0.isEmpty }
            guard rows.count >= 2 else { return }
            pieces = field.notes ? rows.map { $0 + suffix } : placeSplitPieces(rows, from: field, align: align, page: page)
            label = "已按換行拆成 \(pieces.count) 段 · ⌘Z 復原"
        case .sentences:
            let parts = Self.sentenceRanges(in: field.text)
                .map { String(field.text[$0]).trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
            guard parts.count >= 2 else { return }
            pieces = field.notes ? parts.map { $0 + suffix } : placeSplitPieces(parts, from: field, align: align, page: page)
            label = "已按句子拆成 \(pieces.count) 段 · ⌘Z 復原"
        case .restToNotes:
            guard field.condensed, !field.rewritten else { return }
            let shown = field.runs.map(\.text).joined()
            guard let hit = Self.locateSentence(shown, in: field.text) else { return }
            let head = String(field.text[..<hit.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
            let mid = String(field.text[hit]).trimmingCharacters(in: .whitespacesAndNewlines)
            let tail = String(field.text[hit.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
            guard !mid.isEmpty, (!head.isEmpty || !tail.isEmpty) else { return }
            let keepMarks = marks.replacingOccurrences(of: Self.pointPart(marks), with: "")
            let placedMid = (field.placed || !hasPlacedLayout(on: page)) ? (mid + keepMarks) : (mid + keepMarks + placeMarker(for: drawnRect(field)))
            var out: [String] = []
            if !head.isEmpty { out.append(head + Self.notesMark) }
            out.append(placedMid)
            if !tail.isEmpty { out.append(tail + Self.notesMark) }
            pieces = out
            label = "已固定畫布要點，其餘移進講者備註 · ⌘Z 復原"
        }
        let joined = pieces.joined(separator: "\n\n")
        draft = source.replacingCharacters(in: whole, with: joined)
        selectionFromSlides = true
        selection = NSRange(location: field.start, length: 0)
        viewedSlide = page
        pickedObject = nil
        pickedLines = []
        formatEpoch += 1
        message = label
    }

    /// Move one sentence out of a speaker-notes paragraph onto the slide as its own paragraph/text
    /// box without leaving a duplicate copy in the notes.
    package func splitSentenceToSlide(_ field: SlideBlock, sentence: String, page: Int, document expected: UUID) {
        guard canWrite, expected == document, field.length > 0, !field.only, !field.fixed,
              let range = Range(NSRange(location: field.start, length: field.length), in: draft),
              draft[range].utf8.elementsEqual(field.text.utf8) else {
            noteToSlide(sentence, page: page, document: expected)
            return
        }
        guard let target = Self.locateSentence(sentence, in: field.text) else {
            noteToSlide(sentence, page: page, document: expected)
            return
        }
        let source = draft as NSString
        let span = Self.trailing(field, in: source) ?? NSRange(location: field.end, length: 0)
        let whole = NSRange(location: field.start, length: NSMaxRange(span) - field.start)
        let placedSlide = field.placed || hasPlacedLayout(on: page)

        // Word-only note: keep pieces before/after in notes, promote only the picked sentence to canvas.
        if field.notes {
            let head = String(field.text[..<target.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
            let mid = String(field.text[target]).trimmingCharacters(in: .whitespacesAndNewlines)
            let tail = String(field.text[target.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
            guard !mid.isEmpty else { return }
            let promoted: String
            if placedSlide {
                let h = boxHeight(for: mid, size: slidePlan.style[2], heading: false, width: 720)
                let spot = freeSpot(page: page, size: CGSize(width: 720, height: h))
                promoted = mid + placeMarker(for: spot)
            } else {
                promoted = mid
            }
            var out: [String] = []
            if !head.isEmpty { out.append(head + Self.notesMark) }
            out.append(promoted)
            if !tail.isEmpty { out.append(tail + Self.notesMark) }
            let joined = out.joined(separator: "\n\n")
            draft = source.replacingCharacters(in: whole, with: joined)
            selectionFromSlides = true
            selection = NSRange(location: field.start, length: 0)
            viewedSlide = page
            pickedObject = nil
            pickedLines = []
            formatEpoch += 1
            message = "已將這句拆成獨立文字框 · ⌘Z 復原"
            return
        }

        // Condensed paragraph: keep the sentence currently on the slide AND the picked sentence on
        // the canvas as independent paragraphs, and keep everything else in notes (zero duplication).
        if field.condensed, !field.rewritten,
           let shown = Self.locateSentence(field.runs.map(\.text).joined(), in: field.text),
           !shown.overlaps(target) {
            let marks = source.substring(with: span)
            var keepMarks = marks.replacingOccurrences(of: Self.pointPart(marks), with: "")
            var targetMark = ""
            if placedSlide {
                let r = drawnRect(field)
                if !field.placed { keepMarks += placeMarker(for: r) }
                let targetText = String(field.text[target]).trimmingCharacters(in: .whitespacesAndNewlines)
                let h = boxHeight(for: targetText, size: field.size, heading: false, width: min(856, max(120, r.width)))
                let below = CGRect(x: r.minX, y: r.maxY + 12, width: min(856, max(120, r.width)), height: h)
                let taken = slidePlan.pages.indices.contains(page)
                    ? slidePlan.pages[page].filter { !$0.notes && !$0.background && $0.shape == nil }.map { drawnRect($0) }
                    : []
                let spot = (below.maxY <= 532 && !taken.contains(where: { $0.intersects(below.insetBy(dx: 2, dy: 2)) }))
                    ? below
                    : freeSpot(page: page, size: CGSize(width: below.width, height: h))
                targetMark = placeMarker(for: spot)
            }
            let first = shown.lowerBound < target.lowerBound ? (shown, keepMarks) : (target, targetMark)
            let second = shown.lowerBound < target.lowerBound ? (target, targetMark) : (shown, keepMarks)
            let a = String(field.text[..<first.0.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
            let b = String(field.text[first.0]).trimmingCharacters(in: .whitespacesAndNewlines)
            let c = String(field.text[first.0.upperBound..<second.0.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
            let d = String(field.text[second.0]).trimmingCharacters(in: .whitespacesAndNewlines)
            let e = String(field.text[second.0.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
            var out: [String] = []
            if !a.isEmpty { out.append(a + Self.notesMark) }
            if !b.isEmpty { out.append(b + first.1) }
            if !c.isEmpty { out.append(c + Self.notesMark) }
            if !d.isEmpty { out.append(d + second.1) }
            if !e.isEmpty { out.append(e + Self.notesMark) }
            let joined = out.joined(separator: "\n\n")
            draft = source.replacingCharacters(in: whole, with: joined)
            selectionFromSlides = true
            selection = NSRange(location: field.start, length: 0)
            viewedSlide = page
            pickedObject = nil
            pickedLines = []
            formatEpoch += 1
            message = "已將這句拆成獨立文字框 · ⌘Z 復原"
            return
        }

        // Rewritten or fallback: split around the picked sentence cleanly.
        let head = String(field.text[..<target.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
        let mid = String(field.text[target]).trimmingCharacters(in: .whitespacesAndNewlines)
        let tail = String(field.text[target.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
        if !head.isEmpty || !tail.isEmpty {
            var raw: [String] = []
            if !head.isEmpty { raw.append(head) }
            if !mid.isEmpty { raw.append(mid) }
            if !tail.isEmpty { raw.append(tail) }
            let out = placeSplitPieces(raw, from: field, align: Self.styleParts(source.substring(with: span)), page: page)
            draft = source.replacingCharacters(in: whole, with: out.joined(separator: "\n\n"))
            selectionFromSlides = true
            selection = NSRange(location: field.start, length: 0)
            viewedSlide = page
            pickedObject = nil
            pickedLines = []
            formatEpoch += 1
            message = "已將這句拆成獨立文字框 · ⌘Z 復原"
        } else {
            noteToSlide(sentence, page: page, document: expected)
        }
    }

    /// Split a paragraph right before or right after a specific sentence in the speaker notes.
    package func splitAtSentence(_ field: SlideBlock, sentence: String, after: Bool, page: Int, document expected: UUID) {
        guard canWrite, expected == document, field.length > 0, !field.only, !field.fixed,
              let range = Range(NSRange(location: field.start, length: field.length), in: draft),
              draft[range].utf8.elementsEqual(field.text.utf8),
              let hit = Self.locateSentence(sentence, in: field.text) else { return }
        let cut = after ? hit.upperBound : hit.lowerBound
        let head = String(field.text[..<cut]).trimmingCharacters(in: .whitespacesAndNewlines)
        let tail = String(field.text[cut...]).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !head.isEmpty, !tail.isEmpty else { return }
        let source = draft as NSString
        let span = Self.trailing(field, in: source) ?? NSRange(location: field.end, length: 0)
        let whole = NSRange(location: field.start, length: NSMaxRange(span) - field.start)
        let align = Self.styleParts(source.substring(with: span))
        let outPieces = field.notes
            ? [head + Self.notesMark, tail + Self.notesMark]
            : placeSplitPieces([head, tail], from: field, align: align, page: page)
        let joined = outPieces.joined(separator: "\n\n")
        draft = source.replacingCharacters(in: whole, with: joined)
        selectionFromSlides = true
        selection = NSRange(location: field.start + outPieces[0].utf16.count + 2, length: 0)
        viewedSlide = page
        pickedObject = nil
        pickedLines = []
        formatEpoch += 1
        message = "已拆成兩段 · ⌘Z 復原"
    }

    /// Split the slide box being edited at the caret: `left` stays in this box, and `right`
    /// becomes either a new text box below it or a speaker note.
    package func splitSlideBox(_ field: SlideBlock, left: String, right: String, restToNotes: Bool, page: Int, document expected: UUID) {
        let a = left.trimmingCharacters(in: .whitespacesAndNewlines)
        let b = right.trimmingCharacters(in: .whitespacesAndNewlines)
        guard canWrite, expected == document, !a.isEmpty, !b.isEmpty, !field.fixed, field.role != "image", field.role != "table" else { return }
        // Plain Word text shown as-is: split the real paper paragraph cleanly into two.
        if Self.paperWords(field), field.length > 0, !field.bold,
           let range = Range(NSRange(location: field.start, length: field.length), in: draft),
           draft[range].utf8.elementsEqual(field.text.utf8) {
            let source = draft as NSString
            let span = Self.trailing(field, in: source) ?? NSRange(location: field.end, length: 0)
            let whole = NSRange(location: field.start, length: NSMaxRange(span) - field.start)
            let marks = source.substring(with: span)
            let cleanMarks = marks.replacingOccurrences(of: Self.pointPart(marks), with: "")
            let joined: String
            let firstLen: Int
            if restToNotes {
                let first = (field.placed || !hasPlacedLayout(on: page)) ? (a + cleanMarks) : (a + cleanMarks + placeMarker(for: drawnRect(field)))
                joined = first + "\n\n" + b + Self.notesMark
                firstLen = first.utf16.count
            } else {
                let out = placeSplitPieces([a, b], from: field, align: Self.styleParts(marks), page: page)
                joined = out.joined(separator: "\n\n")
                firstLen = out[0].utf16.count
            }
            draft = source.replacingCharacters(in: whole, with: joined)
            selectionFromSlides = true
            selection = NSRange(location: field.start + firstLen + 2, length: 0)
            viewedSlide = page
            pickedObject = nil
            pickedLines = []
            formatEpoch += 1
            message = restToNotes ? "已將游標後文字移進講者備註 · ⌘Z 復原" : "已拆成兩個文字框 · ⌘Z 復原"
            return
        }
        // Slide-only box, heading, or rewritten/condensed box: keep `a` in place and send `b` to a
        // new slide box or presenter's note.
        editSlide(field, value: a, page: page, document: expected)
        if restToNotes {
            addPrompt(page: page, text: b, document: expected)
            message = "已將游標後文字移進講者備註 · ⌘Z 復原"
        } else {
            let r = drawnRect(field)
            let spot = CGRect(x: r.minX, y: min(480, r.maxY + 14), width: min(max(r.width, 200), 856), height: 60)
            addTextBox(page: page, text: b, at: spot, edit: false, document: expected)
            message = "已拆成兩個文字框 · ⌘Z 復原"
        }
        formatEpoch += 1
    }

    /// Put the slide's own words into the paper, on request; the slide then follows Word again.
    package func writeBack(_ field: SlideBlock, document expected: UUID) {
        guard canWrite, expected == document, field.rewritten, field.slideText,
              let span = Self.trailing(field, in: draft as NSString) else { return }
        let source = NSMutableString(string: draft)
        let marks = source.substring(with: span)
        let part = Self.pointPart(marks)
        let words = pointText(field)
        let text = field.bold || field.role == "list" || field.role == "number"
            ? words.replacingOccurrences(of: "\n", with: " ") : words
        let before = slidePlan
        source.replaceCharacters(in: span, with: marks.replacingOccurrences(of: part, with: ""))
        source.replaceCharacters(in: NSRange(location: field.start, length: field.length), with: text)
        draft = source as String
        selection = NSRange(location: field.start + text.utf16.count, length: 0)
        keepPages(before)
        message = "已寫回 Word · ⌘Z 復原"
    }

    /// From the end of a text block to the end of its last line: its hidden trailing marks.
    static func trailing(_ field: SlideBlock, in source: NSString) -> NSRange? {
        guard field.end <= source.length else { return nil }
        var end = NSMaxRange(source.lineRange(for: NSRange(location: field.end, length: 0)))
        while end > field.end, let c = Unicode.Scalar(source.character(at: end - 1)), c == "\n" || c == "\r" { end -= 1 }
        return end >= field.end ? NSRange(location: field.end, length: end - field.end) : nil
    }

    /// The condensing choice among trailing marks (` <!-- can:point… -->`), or "".
    static func pointPart(_ marks: String) -> String {
        guard let from = marks.range(of: " <!-- can:point"),
              let close = marks.range(of: " -->", range: from.upperBound..<marks.endIndex) else { return "" }
        return String(marks[from.lowerBound..<close.upperBound])
    }

    package enum PointChoice: Equatable { case auto, sentence(Int), full, own(String) }

    /// The alignment among trailing marks (` <!-- can:align=… -->`), or "".
    static func alignPart(_ marks: String) -> String {
        guard let from = marks.range(of: " <!-- can:align="),
              let close = marks.range(of: " -->", range: from.upperBound..<marks.endIndex) else { return "" }
        return String(marks[from.lowerBound..<close.upperBound])
    }

    /// The slide-only font size among trailing marks (` <!-- can:size=… -->`), or "".
    static func sizePart(_ marks: String) -> String {
        guard let from = marks.range(of: " <!-- can:size="),
              let close = marks.range(of: " -->", range: from.upperBound..<marks.endIndex) else { return "" }
        return String(marks[from.lowerBound..<close.upperBound])
    }

    /// Slide-only presentation style marks preserved across moves and splits.
    static func styleParts(_ marks: String) -> String { alignPart(marks) + sizePart(marks) }

    /// Strip a single outer `<span style="font-size:…pt">…</span>` wrapper if it spans the entire string.
    private static func stripWholeSizeSpan(_ text: String) -> String {
        let close = "</span>"
        guard text.hasSuffix(close),
              let head = text.range(of: #"^<span style="font-size:[0-9]+(\.[0-9]+)?pt">"#, options: .regularExpression) else { return text }
        let inner = String(text[head.upperBound...].dropLast(close.count))
        // Guard against stripping when another span opens/closes inside (`<span>a</span><span>b</span>`).
        var depth = 0
        var i = inner.startIndex
        while i < inner.endIndex {
            if inner[i...].hasPrefix("<span") { depth += 1 }
            else if inner[i...].hasPrefix(close) {
                depth -= 1
                if depth < 0 { return text }
            }
            i = inner.index(after: i)
        }
        return depth == 0 ? inner : text
    }

    /// Set or clear a slide-only font size (` <!-- can:size=N -->`) on picked slide text boxes.
    /// Keeps Word typography untouched and never creates `can:point~` rewrites or duplicate notes.
    package func setSlideFontSize(_ blocks: [SlideBlock], _ points: Int?, document expected: UUID) {
        guard canWrite, expected == document else { return }
        let before = slidePlan
        let source = NSMutableString(string: draft)
        let oldPicked = pickedObject
        let oldLines = pickedLines
        var changed = false
        for field in blocks.sorted(by: { $0.start > $1.start }) where field.role != "image" && field.role != "table" && !field.fixed && field.length > 0 && field.shape == nil {
            if field.only {
                let raw = Self.commentText(field.text)
                let (sized, _) = Self.sizing(raw, NSRange(location: 0, length: (raw as NSString).length), points)
                let safe = Self.commentSafe(sized)
                guard safe != field.text,
                      NSMaxRange(NSRange(location: field.start, length: field.length)) <= source.length,
                      source.substring(with: NSRange(location: field.start, length: field.length)) == field.text else { continue }
                source.replaceCharacters(in: NSRange(location: field.start, length: field.length), with: safe)
                changed = true
                continue
            }
            guard NSMaxRange(NSRange(location: field.start, length: field.length)) <= source.length,
                  source.substring(with: NSRange(location: field.start, length: field.length)) == field.text,
                  let span = Self.trailing(field, in: source) else { continue }
            var marks = source.substring(with: span)
            let oldSize = Self.sizePart(marks)
            if !oldSize.isEmpty { marks = marks.replacingOccurrences(of: oldSize, with: "") }
            // If an existing `can:point~` rewrite wraps the whole text in a font-size span, unwrap it
            // so the slide-only `can:size=N` marker controls the box cleanly.
            let oldPoint = Self.pointPart(marks)
            if !oldPoint.isEmpty, oldPoint.hasPrefix(" <!-- can:point~"),
               let colon = oldPoint.dropFirst(16).firstIndex(of: ":") {
                let prefix = String(oldPoint[...colon])
                let body = Self.commentText(String(oldPoint[oldPoint.index(after: colon)...].dropLast(4)))
                let unwrapped = Self.stripWholeSizeSpan(body)
                if unwrapped != body {
                    let rebuilt = unwrapped == field.text ? "" : prefix + Self.commentSafe(unwrapped) + " -->"
                    marks = marks.replacingOccurrences(of: oldPoint, with: rebuilt)
                }
            }
            let sizeTag = points.map { " <!-- can:size=\($0) -->" } ?? ""
            let nextMarks = sizeTag + marks
            if nextMarks != source.substring(with: span) {
                source.replaceCharacters(in: span, with: nextMarks)
                changed = true
            } else if points == nil {
                // Clearing size on a box with no `can:size` mark: if the whole Word text had an old
                // outer font-size wrapper, strip it so the paragraph returns to its default size.
                let unwrapped = Self.stripWholeSizeSpan(field.text)
                if unwrapped != field.text {
                    source.replaceCharacters(in: NSRange(location: field.start, length: field.length), with: unwrapped)
                    changed = true
                }
            }
        }
        guard changed else { return }
        draft = source as String
        keepPages(before)
        if let first = blocks.first,
           let now = slidePlan.pages.joined().first(where: { $0.line == first.line && $0.text == first.text })
                ?? slidePlan.pages.joined().first(where: { $0.line == first.line }) {
            selectionFromSlides = true
            selection = NSRange(location: now.start, length: now.length)
        } else {
            selection = NSRange(location: min(selection.location, draft.utf16.count), length: 0)
        }
        pickedObject = oldPicked
        pickedLines = oldLines
    }

    /// Align text on its slide only; the paper keeps its own alignment. nil or "left" is the default.
    /// The text boxes the slide format commands act on: the one being edited, or those picked.
    private var alignTargets: [SlideBlock] {
        let blocks = slideTargets?.blocks ?? pickedBlocks
        return blocks.filter { $0.role != "image" && $0.role != "table" && !$0.fixed && $0.length > 0 && $0.shape == nil }
    }

    /// The alignment the picked slide boxes share ("left" when none is set); nil with none picked.
    package var slideAlignNow: String? {
        let found = Set(alignTargets.map { $0.align ?? "left" })
        return found.isEmpty ? nil : found.count == 1 ? found.first : ""
    }

    /// Align the picked slide boxes, on the slide only.
    package func alignOnSlide(_ value: String) {
        let blocks = alignTargets
        guard !blocks.isEmpty else { return }
        setSlideAlign(blocks, value, document: document)
    }

    package func setSlideAlign(_ blocks: [SlideBlock], _ value: String?, document expected: UUID) {
        guard canWrite, expected == document else { return }
        let value = value == "left" ? nil : value
        let before = slidePlan
        let source = NSMutableString(string: draft)
        var changed = false
        for field in blocks.sorted(by: { $0.start > $1.start }) where field.role != "image" && field.role != "table" && !field.fixed && field.length > 0 && field.align != value {
            if field.only {
                // Inside the box's own comment: x,y,w,h and the alignment.
                guard field.start > field.source else { continue }
                let head = NSRange(location: field.source, length: field.start - field.source)
                let r = CGRect(x: field.x, y: field.y, width: field.width, height: field.height)
                let line = Self.onlyPrefix + "\(Int(r.minX)),\(Int(r.minY)),\(Int(r.width)),\(Int(r.height))" + (value.map { ",\($0)" } ?? "") + " "
                source.replaceCharacters(in: head, with: line)
            } else {
                guard NSMaxRange(NSRange(location: field.start, length: field.length)) <= source.length,
                      source.substring(with: NSRange(location: field.start, length: field.length)) == field.text,
                      let span = Self.trailing(field, in: source) else { continue }
                let marks = source.substring(with: span)
                let old = Self.alignPart(marks)
                let rest = old.isEmpty ? marks : marks.replacingOccurrences(of: old, with: "")
                source.replaceCharacters(in: span, with: (value.map { " <!-- can:align=\($0) -->" } ?? "") + rest)
            }
            changed = true
        }
        guard changed else { return }
        let caret = selection
        draft = source as String
        selection = NSRange(location: min(caret.location, draft.utf16.count), length: 0)
        keepPages(before)
    }

    /// The boxes a slide command is for: the one being edited, or those picked while Word does not
    /// have the caret. nil when the command is for the paper.
    var slideTargets: (page: Int, blocks: [SlideBlock])? {
        let responder = (NSApp as NSApplication?)?.keyWindow?.firstResponder
        if let (page, line) = slideEditing, responder is any SlideWordsEditor, slidePlan.pages.indices.contains(page),
           let live = slidePlan.pages[page].first(where: { $0.line == line }) {
            return (page, [live])
        }
        guard !(responder is NSTextView), !fanning, let (page, first) = liveObject(),
              selection.location >= first.source, selection.location <= first.end else { return nil }
        let blocks = (pickedBlocks.count > 1 ? pickedBlocks : [first]).filter { $0.slideText || ($0.only && !$0.notes && $0.shape == nil) }
        return blocks.isEmpty ? nil : (page, blocks)
    }

    /// Apply a font-size change when Slides (a box, inline slide editor, or table) owns the selection.
    func slideFontSize(_ points: Int?) -> Bool {
        if canWrite, !paperFormat, !fanning, let at = tableCellEditing {
            if let table = slidePlan.pages.joined().first(where: { $0.line == at.line && $0.role == "table" }),
               let words = tableCell(table, row: at.row, column: at.column), words.length > 0 {
                onPaper(words) { setFontSize(points) }
            }
            return true
        }
        if canWrite, !paperFormat, !fanning, let tables = pickedTables {
            let others = slideTargets
            for line in tables {
                guard let table = slidePlan.pages.joined().first(where: { $0.line == line && $0.role == "table" }) else { continue }
                for words in tableCells(table) { onPaper(words) { setFontSize(points) } }
            }
            if let (_, blocks) = others { setSlideFontSize(blocks, points, document: document) }
            return true
        }
        guard canWrite, !paperFormat, let (_, blocks) = slideTargets else { return false }
        if let editor = (NSApp as NSApplication?)?.keyWindow?.firstResponder as? any SlideWordsEditor {
            let picked = editor.selectedRange()
            let total = editor.textStorage?.length ?? 0
            if let live = blocks.first, live.slideText, picked.length == 0 || picked.length >= total {
                setSlideFontSize([live], points, document: document)
                return true
            }
            // Partial selection inside a slide box: apply on the slide only, never distorting Word's 12pt paper.
            ownFormat = true
            editor.apply(.size(points))
            ownFormat = false
            return true
        }
        setSlideFontSize(blocks, points, document: document)
        return true
    }

    /// The words shown on the slide for a condensed paragraph, as they can be edited.
    func pointText(_ field: SlideBlock) -> String {
        if field.point?.own == true, let span = Self.trailing(field, in: draft as NSString) {
            let part = Self.pointPart((draft as NSString).substring(with: span))
            if part.hasPrefix(" <!-- can:point:") { return Self.commentText(String(part.dropFirst(16).dropLast(4))) }
            if part.hasPrefix(" <!-- can:point~"), let colon = part.dropFirst(16).firstIndex(of: ":") {
                return Self.commentText(String(part[part.index(after: colon)...].dropLast(4)))
            }
        }
        return field.runs.map(\.text).joined()
    }

    /// Show another sentence, the whole paragraph, or the writer's own words on the slide. The
    /// paragraph itself never changes.
    package func setPoint(_ field: SlideBlock, _ choice: PointChoice, document expected: UUID) {
        guard canWrite, expected == document, field.slideText,
              let range = Range(NSRange(location: field.start, length: field.length), in: draft),
              draft[range].utf8.elementsEqual(field.text.utf8),
              let span = Self.trailing(field, in: draft as NSString) else { return }
        let before = slidePlan
        let marks = (draft as NSString).substring(with: span)
        let point: String
        switch choice {
        case .auto: point = ""
        case .sentence(let k): point = " <!-- can:point=\(k) -->"
        case .full: point = " <!-- can:point=full -->"
        case .own(let text):
            // Spaces are kept: the words are saved as they are typed, a space included.
            let safe = Self.commentSafe(text)
            point = safe.trimmingCharacters(in: .whitespaces).isEmpty ? "" : " <!-- can:point~\(Self.textHash(field.text)):\(safe) -->"
        }
        let old = Self.pointPart(marks)
        let next = point + (old.isEmpty ? marks : marks.replacingOccurrences(of: old, with: ""))
        guard next != marks else { return }
        let caret = selection
        draft = (draft as NSString).replacingCharacters(in: span, with: next)
        // The caret stays with the object, so its slide stays the current one.
        selection = caret.location >= field.source && NSMaxRange(caret) <= field.end ? caret : NSRange(location: field.end, length: 0)
        keepPages(before)
        switch choice {
        case .full: message = "投影片顯示全文"
        case .own: if !field.rewritten { message = "只改投影片 · 論文不變" }
        case .auto where field.rewritten: message = "已還原成 Word 原文"
        default: message = "投影片只顯示要點 · 全文在講者備註"
        }
    }

    /// Where a new line for a slide goes: after the slide's last line.
    private func endOfSlide(_ page: Int) -> Int? {
        guard slidePlan.pages.indices.contains(page), let last = slidePlan.pages[page].max(by: { $0.end < $1.end }) else { return nil }
        let source = draft as NSString
        let lineEnd = NSMaxRange(source.lineRange(for: NSRange(location: min(last.end, source.length), length: 0)))
        // Before the line break that ends the last line.
        var at = lineEnd
        while at > last.end, let c = Unicode.Scalar(source.character(at: at - 1)), c == "\n" || c == "\r" { at -= 1 }
        return at
    }

    /// Add a line only the slide has, after the slide's last line; returns its text's offset.
    @discardableResult
    private func insertSlideLine(_ line: String, page: Int, document expected: UUID) -> Int? {
        guard canWrite, expected == document else { return nil }
        let at: Int
        if let end = endOfSlide(page) { at = end } else { at = (draft as NSString).length }
        let insert = (at == 0 ? "" : "\n\n") + line
        // A hidden line after the slide's last one never moves a break, so the slides stay as they
        // were. (keepPages matches slides by line number, which this insertion shifts.)
        draft = (draft as NSString).replacingCharacters(in: NSRange(location: at, length: 0), with: insert)
        return at + insert.utf16.count
    }

    /// A new text box only on this slide (not in the paper), in the middle; returns its line.
    @discardableResult
    package func addTextBox(page: Int, text: String = "新文字", at rect: CGRect? = nil, edit: Bool = true, document expected: UUID) -> Int? {
        // Where nothing else is, so a new box never hides words already on the slide.
        let r = rect ?? freeSpot(page: page, size: CGSize(width: 400, height: 60))
        let line = Self.onlyPrefix + "\(Int(r.minX)),\(Int(r.minY)),\(Int(r.width)),\(Int(r.height)) \(Self.commentSafe(text)) -->"
        guard let end = insertSlideLine(line, page: page, document: expected) else { return nil }
        let start = end - line.utf16.count
        guard let box = slidePlan.pages.joined().first(where: { $0.only && $0.source == start }) else { return nil }
        let page = slidePlan.pages.firstIndex { $0.contains { $0.line == box.line } } ?? page
        pick(page: page, line: box.line, extend: false)
        if edit { slideEditRequest = box.line }
        message = "已新增文字框 · 只在投影片，不進論文"
        return box.line
    }

    /// A presenter's note on this slide, for the speaker notes only.
    package func addPrompt(page: Int, text: String, document expected: UUID) {
        let safe = Self.commentSafe(text).trimmingCharacters(in: .whitespaces)
        guard !safe.isEmpty, insertSlideLine(Self.notePrefix + safe + " -->", page: page, document: expected) != nil else { return }
        viewedSlide = page
        message = "已加入提示 · 只在講者備註"
    }

    /// Toggle whether `page` suppresses all Word-derived speaker notes so only custom prompts show
    /// (without modifying or deleting any Word text).
    package func setOwnNotes(_ page: Int, _ on: Bool, document expected: UUID) {
        guard canWrite, expected == document, slidePlan.pages.indices.contains(page) else { return }
        if on {
            guard !slidePlan.ownNotes(page) else { return }
            guard insertSlideLine(Self.ownNotesLine, page: page, document: expected) != nil else { return }
            viewedSlide = page
            message = "已隱藏這頁的論文備註（改為自訂文字）· ⌘Z 復原"
            return
        }
        guard slidePlan.ownNotes(page) else { return }
        let ranges = slideRanges()
        guard ranges.indices.contains(page) else { return }
        let source = draft as NSString
        let stretch = ranges[page]
        let chunk = source.substring(with: stretch)
        let lines = chunk.components(separatedBy: "\n")
        var kept: [String] = []
        var removed = false
        var skipBlank = false
        for line in lines {
            if line.trimmingCharacters(in: .whitespacesAndNewlines) == Self.ownNotesLine {
                removed = true
                skipBlank = true
                if kept.last?.trimmingCharacters(in: .whitespaces).isEmpty == true {
                    kept.removeLast()
                }
                continue
            }
            if skipBlank && line.trimmingCharacters(in: .whitespaces).isEmpty {
                skipBlank = false
                continue
            }
            skipBlank = false
            kept.append(line)
        }
        guard removed else { return }
        let replaced = kept.joined(separator: "\n")
        let next = source.replacingCharacters(in: stretch, with: replaced)
        draft = next
        selectionFromSlides = true
        selection = NSRange(location: min(selection.location, draft.utf16.count), length: 0)
        viewedSlide = page
        message = "已恢復這頁的論文備註 · ⌘Z 復原"
    }

    /// Put words from the speaker notes on the slide, as a text box of their own.
    package func noteToSlide(_ text: String, page: Int, document expected: UUID) {
        let plain = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !plain.isEmpty else { return }
        addTextBox(page: page, text: plain.count > 120 ? String(plain.prefix(120)) + "…" : plain,
                   at: freeSpot(page: page, size: CGSize(width: 720, height: 44)), edit: false, document: expected)
    }

    /// The objects picked on one slide, in the current plan.
    var pickedBlocks: [SlideBlock] {
        guard let picked = pickedObject, picked.document == document, slidePlan.pages.indices.contains(picked.page) else { return [] }
        let lines = pickedLines.union([picked.line])
        return slidePlan.pages[picked.page].filter { lines.contains($0.line) && $0.length > 0 }
    }

    /// Pick an object on a slide: alone, or added to (or taken from) the others with Shift or ⌘.
    package func pick(page: Int, line: Int?, extend: Bool) {
        guard let line else {
            viewedSlide = page
            if pickedObject?.page == page || !extend { pickedObject = nil; pickedLines = [] }
            return
        }
        if extend, let picked = pickedObject, picked.page == page, picked.document == document {
            var lines = pickedLines.union([picked.line])
            if lines.contains(line), lines.count > 1 { lines.remove(line) } else { lines.insert(line) }
            pickedLines = lines
            pickedObject = PickedObject(document: document, page: page, line: lines.contains(line) ? line : lines.first!)
        } else {
            if pickedLines != [line] { pickedLines = [line] }
            let next = PickedObject(document: document, page: page, line: line)
            if pickedObject != next { pickedObject = next }
        }
        // The text of the last one picked is the selection, so the format bar changes it.
        if let b = slidePlan.pages.indices.contains(page) ? slidePlan.pages[page].first(where: { $0.line == pickedObject?.line }) : nil,
           b.length > 0 {
            let range = NSRange(location: b.start, length: b.length)
            if selection != range { selectionFromSlides = true; selection = range }
        }
        viewedSlide = page
    }

    /// Pick several objects at once (a drag around them on the slide).
    package func pick(page: Int, lines: [Int]) {
        guard let first = lines.first else { viewedSlide = page; pickedObject = nil; pickedLines = []; return }
        pickedLines = Set(lines)
        pickedObject = PickedObject(document: document, page: page, line: first)
        if let b = slidePlan.pages.indices.contains(page) ? slidePlan.pages[page].first(where: { $0.line == first }) : nil, b.length > 0 {
            let range = NSRange(location: b.start, length: b.length)
            if selection != range { selectionFromSlides = true; selection = range }
        }
        viewedSlide = page
    }

    /// Arrow keys: move the picked objects by a point, or ten with Shift.
    package func nudge(dx: CGFloat, dy: CGFloat) {
        let blocks = pickedBlocks.filter { !$0.fixed }
        guard !blocks.isEmpty else { return }
        placeObjects(blocks.map { ($0, fittedRect($0).offsetBy(dx: dx, dy: dy)) }, document: document)
    }

    /// Run a format command on every picked text object (when more than one is picked); false
    /// when there is nothing to fan out to, so the command acts on the selection as usual.
    func fanOut(_ command: () -> Void) -> Bool {
        guard !fanning, pickedLines.count > 1 else { return false }
        let blocks = pickedBlocks.filter { $0.role != "image" && !$0.fixed }.sorted { $0.start > $1.start }
        guard blocks.count > 1 else { return false }
        fanning = true
        defer { fanning = false }
        let lines = blocks.map(\.line)
        // From the last, so the offsets of the earlier ones still hold.
        for line in lines {
            guard let b = slidePlan.pages.joined().first(where: { $0.line == line }) else { continue }
            selection = NSRange(location: b.start, length: b.length)
            command()
        }
        return true
    }

    /// Keep a paragraph in Word only (off the slide, in its speaker notes), or put it back on the
    /// slide. The slide condenses the text; nothing is deleted from the document.
    package func keepInWord(_ field: SlideBlock, _ on: Bool, document expected: UUID) {
        guard canWrite, expected == document, field.length > 0, !field.fixed, !field.bold,
              field.role != "image", field.role != "table",
              let range = Range(NSRange(location: field.start, length: field.length), in: draft),
              draft[range].utf8.elementsEqual(field.text.utf8) else { return }
        let before = slidePlan
        let source = draft as NSString
        // The trailing mark (a position, or the notes mark) runs from the text to the end of its last line.
        var end = NSMaxRange(source.lineRange(for: NSRange(location: min(field.end, source.length), length: 0)))
        while end > field.end, let c = Unicode.Scalar(source.character(at: end - 1)), c == "\n" || c == "\r" { end -= 1 }
        guard end >= field.end else { return }
        let span = NSRange(location: field.end, length: end - field.end)
        let mark = on ? Self.notesMark : ""
        guard source.substring(with: span) != mark else { return }
        draft = source.replacingCharacters(in: span, with: mark)
        selection = NSRange(location: field.start, length: field.length)
        keepPages(before)
        message = on ? "已移到講者備註 · 文字仍在 Word" : "已放回投影片"
    }

    /// Same as can_conversion::NOTES.
    static let notesMark = " <!-- can:notes -->"

    /// Move an object to the end of the previous or next slide. Headings define slides and stay.
    package func moveObject(_ field: SlideBlock, from page: Int, by delta: Int, document expected: UUID) {
        moveObjects([field], from: page, to: page + delta, document: expected)
    }

    /// Rewrite a single object's raw Markdown text so it sits at `rect` on its destination slide.
    private func relocatedText(_ field: SlideBlock, raw: String, to rect: CGRect) -> String {
        let k = min(1, 960 / max(1, rect.width), 540 / max(1, rect.height))
        let w = Int((rect.width * k).rounded()).clamped(8, 960)
        let h = Int((rect.height * k).rounded()).clamped(8, 540)
        let place = [Int(rect.minX.rounded()).clamped(0, 960 - w), Int(rect.minY.rounded()).clamped(0, 540 - h), w, h]
        if field.role == "image", let parts = DraftImages.parts(field.text) {
            return DraftImages.line(alt: parts.alt, path: parts.path, place: place)
        }
        if let shape = field.shape {
            let r = Self.storedShapeRect(field, rect)
            let sw = Int(r.width.rounded()).clamped(1, 960)
            let sh = Int(r.height.rounded()).clamped(1, 540)
            let sp = [Int(r.minX.rounded()).clamped(0, 960 - sw), Int(r.minY.rounded()).clamped(0, 540 - sh), sw, sh]
            return Self.shapeLine(sp, shape)
        }
        if field.only {
            let align = field.align.map { ",\($0)" } ?? ""
            return Self.onlyPrefix + "\(place[0]),\(place[1]),\(place[2]),\(place[3])\(align) \(field.text) -->"
        }
        // Standard Word paragraph / list / quote: strip any old trailing position mark and write the new one.
        let ns = raw as NSString
        let bodyEnd = min(ns.length, field.start - field.source + field.length)
        let head = ns.substring(to: max(0, bodyEnd))
        let tail = ns.substring(from: max(0, bodyEnd))
        let kept = Self.styleParts(tail) + Self.pointPart(tail)
        return head + kept + " <!-- can:\(place[0]),\(place[1]),\(place[2]),\(place[3]) -->"
    }

    /// Move one or more objects from `page` to `target` slide, preserving their relative order in a
    /// single undoable edit. When `placements` is given (e.g. from continuous canvas drag), each
    /// moved object lands at its exact dropped rectangle on `target` while existing objects on
    /// `target` are pinned where they are so nothing overlaps. When `avoidOverlap` is true without
    /// explicit placements (menu move), placed objects whose old box would collide on `target` are
    /// relocated to a free spot.
    package func moveObjects(_ fields: [SlideBlock], from page: Int, to target: Int,
                             placements: [Int: CGRect]? = nil, avoidOverlap: Bool = false, document expected: UUID) {
        guard canWrite, expected == document, target != page,
              slidePlan.pages.indices.contains(page), slidePlan.pages.indices.contains(target) else { return }
        let movable = fields
            .filter { b in
                b.length > 0 && !b.heading && !b.fixed
                    && slidePlan.pages[page].contains(where: { $0.line == b.line && $0.start == b.start })
            }
            .sorted { $0.start < $1.start }
        guard !movable.isEmpty else { return }
        let movableLines = Set(movable.map(\.line))
        guard slidePlan.pages[target].contains(where: { !movableLines.contains($0.line) }),
              let targetEnd = endOfSlide(target) else { return }
        let source = draft as NSString
        var texts: [String] = []
        var cuts: [NSRange] = []
        let targetTaken = slidePlan.pages[target]
            .filter { !$0.notes && !$0.background }
            .map { drawnRect($0) }
        var pinTarget = false
        for field in movable {
            var cut = source.lineRange(for: NSRange(location: field.source, length: max(0, field.end - field.source)))
            var text = source.substring(with: cut).trimmingCharacters(in: .newlines)
            if let drop = placements?[field.line] {
                text = relocatedText(field, raw: text, to: drop)
                pinTarget = true
            } else if avoidOverlap, field.placed {
                let oldRect = drawnRect(field)
                if targetTaken.contains(where: { $0.intersects(oldRect) }) {
                    let spot = freeSpot(page: target, size: oldRect.size, shape: field.shape != nil)
                    text = relocatedText(field, raw: text, to: spot)
                    pinTarget = true
                }
            } else if field.role == "image", !field.placed, slidePlan.pages[target].contains(where: { $0.role == "image" }),
               let parts = DraftImages.parts(field.text) {
                let r = fittedRect(field).offsetBy(dx: 30, dy: 30)
                text = DraftImages.line(alt: parts.alt, path: parts.path,
                                        place: [Int(r.minX), Int(r.minY), Int(r.width), Int(r.height)])
            }
            // Take one neighbouring blank line with it so paragraphs stay separated by exactly one.
            if NSMaxRange(cut) < source.length {
                let next = source.lineRange(for: NSRange(location: NSMaxRange(cut), length: 0))
                if source.substring(with: next).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { cut.length += next.length }
            }
            texts.append(text)
            cuts.append(cut)
        }
        let insert = "\n\n" + texts.joined(separator: "\n\n")
        let next = NSMutableString(string: source as String)
        var adjustedTargetEnd = targetEnd
        var adjustedCuts = cuts
        if pinTarget {
            // Pin target page's automatic objects before splicing, tracking offset shifts.
            let targetBlocks = slidePlan.pages[target]
                .filter { !$0.placed && !$0.fixed && !$0.notes && $0.length > 0 }
                .sorted { $0.start > $1.start }
            for b in targetBlocks {
                guard NSMaxRange(NSRange(location: b.start, length: b.length)) <= next.length,
                      next.substring(with: NSRange(location: b.start, length: b.length)) == b.text else { continue }
                let r = drawnRect(b)
                let k = min(1, 960 / max(1, r.width), 540 / max(1, r.height))
                let w = Int((r.width * k).rounded()).clamped(8, 960)
                let h = Int((r.height * k).rounded()).clamped(8, 540)
                let place = [Int(r.minX.rounded()).clamped(0, 960 - w), Int(r.minY.rounded()).clamped(0, 540 - h), w, h]
                let editLoc: Int
                let diff: Int
                if b.role == "image", let parts = DraftImages.parts(b.text) {
                    let line = DraftImages.line(alt: parts.alt, path: parts.path, place: place)
                    let range = NSRange(location: b.start, length: b.length)
                    editLoc = range.location
                    diff = line.utf16.count - range.length
                    next.replaceCharacters(in: range, with: line)
                } else if let span = Self.trailing(b, in: next) {
                    let marks = next.substring(with: span)
                    let marker = Self.styleParts(marks) + Self.pointPart(marks) + " <!-- can:\(place[0]),\(place[1]),\(place[2]),\(place[3]) -->"
                    editLoc = span.location
                    diff = marker.utf16.count - span.length
                    next.replaceCharacters(in: span, with: marker)
                } else {
                    continue
                }
                if editLoc <= adjustedTargetEnd { adjustedTargetEnd += diff }
                for i in adjustedCuts.indices where editLoc <= adjustedCuts[i].location {
                    adjustedCuts[i].location += diff
                }
            }
        }
        var removedBeforeTarget = 0
        let firstFieldOffset = movable[0].start - cuts[0].location
        if adjustedTargetEnd > adjustedCuts.last!.location {
            next.replaceCharacters(in: NSRange(location: adjustedTargetEnd, length: 0), with: insert)
            for cut in adjustedCuts.reversed() {
                next.replaceCharacters(in: cut, with: "")
                removedBeforeTarget += cut.length
            }
        } else {
            for cut in adjustedCuts.reversed() {
                next.replaceCharacters(in: cut, with: "")
                if cut.location < adjustedTargetEnd { removedBeforeTarget += cut.length }
            }
            let at = max(0, min(next.length, adjustedTargetEnd - removedBeforeTarget))
            next.replaceCharacters(in: NSRange(location: at, length: 0), with: insert)
        }
        var cleaned = next as String
        while cleaned.contains("\n\n\n") { cleaned = cleaned.replacingOccurrences(of: "\n\n\n", with: "\n\n") }
        let caret = max(0, min(cleaned.utf16.count, (adjustedTargetEnd - removedBeforeTarget) + 2 + firstFieldOffset))
        draft = cleaned
        selectionFromSlides = true
        selection = NSRange(location: caret, length: 0)
        viewedSlide = target
        tidyPageMarkers()
        pickedObject = nil
        pickedLines = []
        formatEpoch += 1
        message = movable.count == 1 ? "已移到第 \(target + 1) 頁 · ⌘Z 復原" : "已將 \(movable.count) 個物件移到第 \(target + 1) 頁 · ⌘Z 復原"
    }

    /// Move one or more objects from `page` onto a brand new slide inserted right after `page`.
    package func moveObjectsToNewSlide(_ fields: [SlideBlock], from page: Int,
                                       placements: [Int: CGRect]? = nil, document expected: UUID) {
        guard canWrite, expected == document, slidePlan.pages.indices.contains(page) else { return }
        let movable = fields
            .filter { b in
                b.length > 0 && !b.heading && !b.fixed
                    && slidePlan.pages[page].contains(where: { $0.line == b.line && $0.start == b.start })
            }
            .sorted { $0.start < $1.start }
        guard !movable.isEmpty, let pageEnd = endOfSlide(page) else { return }
        let source = draft as NSString
        var texts: [String] = []
        var cuts: [NSRange] = []
        for field in movable {
            var cut = source.lineRange(for: NSRange(location: field.source, length: max(0, field.end - field.source)))
            var text = source.substring(with: cut).trimmingCharacters(in: .newlines)
            if let drop = placements?[field.line] {
                text = relocatedText(field, raw: text, to: drop)
            }
            if NSMaxRange(cut) < source.length {
                let next = source.lineRange(for: NSRange(location: NSMaxRange(cut), length: 0))
                if source.substring(with: next).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { cut.length += next.length }
            }
            texts.append(text)
            cuts.append(cut)
        }
        let needsClosingBreak = page + 1 < slidePlan.pages.count && !nextSlideHasBreak(after: pageEnd, in: source)
        let insert = "\n\n<!-- can:page -->\n\n" + texts.joined(separator: "\n\n") + (needsClosingBreak ? "\n\n<!-- can:page -->" : "")
        var next = source.replacingCharacters(in: NSRange(location: pageEnd, length: 0), with: insert) as NSString
        var removed = 0
        for cut in cuts.reversed() {
            next = next.replacingCharacters(in: cut, with: "") as NSString
            removed += cut.length
        }
        var cleaned = next as String
        while cleaned.contains("\n\n\n") { cleaned = cleaned.replacingOccurrences(of: "\n\n\n", with: "\n\n") }
        let markerEnd = max(0, min(cleaned.utf16.count, pageEnd - removed + "\n\n<!-- can:page -->\n\n".utf16.count))
        draft = cleaned
        selectionFromSlides = true
        selection = NSRange(location: markerEnd, length: 0)
        viewedSlide = min(page + 1, max(0, slidePlan.pages.count - 1))
        tidyPageMarkers()
        pickedObject = nil
        pickedLines = []
        formatEpoch += 1
        message = "已移到新投影片（第 \(page + 2) 頁）· ⌘Z 復原"
    }

    /// Whether the next non-empty line after `offset` already starts a slide of its own.
    private func nextSlideHasBreak(after offset: Int, in source: NSString) -> Bool {
        guard offset < source.length else { return true }
        var pos = offset
        while pos < source.length {
            let r = source.lineRange(for: NSRange(location: pos, length: 0))
            let line = source.substring(with: r).trimmingCharacters(in: .whitespacesAndNewlines)
            if !line.isEmpty && !line.hasPrefix("<!-- can:p ") && line != Self.ownNotesLine {
                return line.hasPrefix("# ") || line.hasPrefix("## ") || line == "---" || line == "::pagebreak" || line == "<!-- can:page -->"
            }
            pos = NSMaxRange(r)
        }
        return true
    }

    /// The picture fitted inside its automatic box, or its placed rectangle, in slide points.
    func fittedRect(_ block: SlideBlock) -> CGRect {
        let box = CGRect(x: block.x, y: block.y, width: block.width, height: block.height)
        guard !block.placed, let size = block.imagePath.flatMap({ media.image($0) })?.size,
              size.width > 0, size.height > 0 else { return box }
        let w = min(box.width, box.height * size.width / size.height), h = w * size.height / size.width
        return CGRect(x: box.midX - w / 2, y: box.midY - h / 2, width: w, height: h)
    }

    /// Placing an object takes it out of the flow, which could pull later lines onto its slide.
    /// Keep every slide that started before by adding a hidden break where one would vanish.
    /// Only for edits that keep the line count, so line numbers still match.
    func keepPages(_ before: SlidePlan) {
        let starts = Set(slidePlan.pages.compactMap { $0.first?.line })
        let lines = Set(before.pages.dropFirst().compactMap { $0.first?.line }).subtracting(starts)
        // Offsets from the current plan: the edit may have changed the length of earlier lines.
        let lost = slidePlan.pages.joined().filter { lines.contains($0.line) }
        guard !lost.isEmpty else { return }
        let source = draft as NSString
        var next = source as String
        for block in lost.sorted(by: { $0.source > $1.source }) {
            guard block.source <= next.utf16.count,
                  let at = Range(NSRange(location: block.source, length: 0), in: next)?.lowerBound else { continue }
            next.insert(contentsOf: "<!-- can:page -->\n\n", at: at)
        }
        let shift = lost.filter { $0.source <= selection.location }.count * "<!-- can:page -->\n\n".utf16.count
        draft = next
        selection = NSRange(location: min(draft.utf16.count, selection.location + shift), length: selection.length)
    }

    /// Remove hidden slide breaks that no longer separate anything: at the start, before a heading,
    /// before another break, or at the end. Keeps the draft free of leftovers after moves.
    func tidyPageMarkers() {
        let marker = "<!-- can:page -->"
        guard draft.contains(marker) else { return }
        var lines = draft.components(separatedBy: "\n")
        func nextText(after i: Int) -> String? {
            lines[(i + 1)...].map { $0.trimmingCharacters(in: .whitespaces) }.first { !$0.isEmpty }
        }
        var removed = false
        var i = 0
        var seenContent = false
        while i < lines.count {
            let line = lines[i].trimmingCharacters(in: .whitespacesAndNewlines)
            if line == marker {
                let next = nextText(after: i)
                if !seenContent || next == nil || next!.hasPrefix("# ") || next!.hasPrefix("## ") || next == "---" || next == marker {
                    lines.remove(at: i)
                    if i < lines.count, lines[i].trimmingCharacters(in: .whitespaces).isEmpty { lines.remove(at: i) }
                    removed = true
                    continue
                }
            } else if !line.isEmpty, !line.hasPrefix("<!-- can:style ") {
                seenContent = true
            }
            i += 1
        }
        guard removed else { return }
        let caret = selection.location
        draft = lines.joined(separator: "\n")
        selection = NSRange(location: min(caret, draft.utf16.count), length: 0)
    }

    // MARK: Whole slides: order, copies, removal

    /// Each slide's stretch of the paper: from the end of the slide before (its break markers and
    /// blank lines with it) to the end of its own last line. Empty when the slides are not in
    /// paper order.
    func slideRanges() -> [NSRange] {
        let source = draft as NSString
        var out: [NSRange] = []
        for (i, page) in slidePlan.pages.enumerated() {
            guard let first = page.min(by: { $0.source < $1.source }), let last = page.max(by: { $0.end < $1.end }),
                  last.end <= source.length else { return [] }
            var end = NSMaxRange(source.lineRange(for: NSRange(location: last.end, length: 0)))
            while end > last.end, let c = Unicode.Scalar(source.character(at: end - 1)), c == "\n" || c == "\r" { end -= 1 }
            // Keep a trailing `<!-- can:notes=own -->` attached to the slide it belongs to.
            var scan = NSMaxRange(source.lineRange(for: NSRange(location: min(end, source.length), length: 0)))
            while scan < source.length {
                let lr = source.lineRange(for: NSRange(location: scan, length: 0))
                let trimmed = source.substring(with: lr).trimmingCharacters(in: .whitespacesAndNewlines)
                if trimmed.isEmpty {
                    scan = NSMaxRange(lr)
                    continue
                }
                if trimmed == Self.ownNotesLine {
                    var flagEnd = NSMaxRange(lr)
                    while flagEnd > lr.location, let c = Unicode.Scalar(source.character(at: flagEnd - 1)), c == "\n" || c == "\r" { flagEnd -= 1 }
                    end = flagEnd
                    scan = NSMaxRange(lr)
                    continue
                }
                break
            }
            let from = i == 0 ? source.lineRange(for: NSRange(location: first.source, length: 0)).location : NSMaxRange(out[i - 1])
            guard end >= from, first.source >= from else { return [] }
            out.append(NSRange(location: from, length: end - from))
        }
        return out
    }

    /// A slide's text, starting a slide wherever it goes: a heading, or a hidden break.
    private static func asSlide(_ chunk: String, first: Bool) -> String {
        var lines = chunk.trimmingCharacters(in: .newlines).components(separatedBy: "\n")
        let opening = lines.firstIndex { line in
            let t = line.trimmingCharacters(in: .whitespaces)
            return !t.isEmpty && !t.hasPrefix("<!-- can:p ")
        }
        let head = opening.map { lines[$0].trimmingCharacters(in: .whitespaces) } ?? ""
        let breaks = head == "<!-- can:page -->" || head == "---" || head == "::pagebreak"
        if first {
            // The first slide needs no break of its own.
            if let opening, head == "<!-- can:page -->" {
                lines.remove(at: opening)
                while lines.first?.trimmingCharacters(in: .whitespaces).isEmpty == true { lines.removeFirst() }
            }
            return lines.joined(separator: "\n")
        }
        if breaks || head.hasPrefix("# ") || head.hasPrefix("## ") { return lines.joined(separator: "\n") }
        return "<!-- can:page -->\n\n" + lines.joined(separator: "\n")
    }

    /// Put the slides back together in a new order (or with one more or one less), as one edit.
    private func rebuildSlides(_ change: (inout [String]) -> Void, caretSlide: Int, message text: String) -> Bool {
        guard canWrite else { return false }
        let ranges = slideRanges()
        guard !ranges.isEmpty else { error = "投影片的順序和 Word 不一致，無法整張搬動。"; return false }
        let source = draft as NSString
        let head = source.substring(to: ranges[0].location)
        let tail = source.substring(from: NSMaxRange(ranges[ranges.count - 1]))
        var chunks = ranges.map { source.substring(with: $0) }
        change(&chunks)
        let body = chunks.enumerated().map { Self.asSlide($1, first: $0 == 0) }.joined(separator: "\n\n")
        pickedObject = nil
        pickedLines = []
        draft = head + body + tail
        // The caret on the slide that was moved or made, so it is the one in view.
        let pages = slidePlan.pages
        viewedSlide = min(max(0, caretSlide), max(0, pages.count - 1))
        if pages.indices.contains(caretSlide), let first = pages[caretSlide].min(by: { $0.source < $1.source }) {
            selection = NSRange(location: first.start, length: 0)
        } else {
            selection = NSRange(location: min(selection.location, draft.utf16.count), length: 0)
        }
        formatEpoch += 1
        message = text
        return true
    }

    /// Move a whole slide to another place among the slides.
    @discardableResult
    package func moveSlide(_ from: Int, to: Int) -> Bool {
        let count = slidePlan.pages.count
        guard (0..<count).contains(from), (0..<count).contains(to), from != to else { return false }
        return rebuildSlides({ chunks in
            let moved = chunks.remove(at: from)
            chunks.insert(moved, at: to)
        }, caretSlide: to, message: "已把第 \(from + 1) 張移到第 \(to + 1) 張 · Word 裡的段落順序也跟著改 · ⌘Z 復原")
    }

    /// A copy of a slide right after it. Its Word paragraphs are copied in the paper too.
    @discardableResult
    package func duplicateSlide(_ page: Int) -> Bool {
        guard slidePlan.pages.indices.contains(page) else { return false }
        return rebuildSlides({ chunks in chunks.insert(chunks[page], at: page + 1) },
                             caretSlide: page + 1, message: "已複製第 \(page + 1) 張 · Word 裡也多了一份這些段落 · ⌘Z 復原")
    }

    /// Remove a whole slide, with its Word paragraphs.
    @discardableResult
    package func deleteSlide(_ page: Int) -> Bool {
        guard slidePlan.pages.indices.contains(page) else { return false }
        return rebuildSlides({ chunks in chunks.remove(at: page) },
                             caretSlide: max(0, page - 1), message: "已刪除第 \(page + 1) 張，連同 Word 裡的這些段落 · ⌘Z 復原")
    }

    /// Show a slide: the caret goes to its start, so Word and Slides both show it.
    package func goToSlide(_ page: Int) {
        guard slidePlan.pages.indices.contains(page), let first = slidePlan.pages[page].min(by: { $0.source < $1.source }) else { return }
        pickedObject = nil
        pickedLines = []
        viewedSlide = page
        selection = NSRange(location: first.start, length: 0)
    }

    /// Insert a new slide right after `page` (`page == -1` inserts before the first slide).
    /// By default (`heading == false`), inserts a slide-only page (`<!-- can:page -->` + slide text
    /// box) so the paper's Word structure is untouched; `heading == true` inserts a `##` section.
    package func insertSlide(after page: Int, heading: Bool = false, document expected: UUID) {
        guard canWrite, expected == document else { return }
        let count = slidePlan.pages.count
        if count == 0 || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let body = heading ? "# 新投影片" : "<!-- can:only 52,44,856,70 新投影片 -->"
            draft = body
            selection = NSRange(location: draft.utf16.count, length: 0)
            formatEpoch += 1
            message = "已新增第 1 張投影片"
            return
        }
        let source = draft as NSString
        if page < 0 {
            let content = heading ? "## 新投影片" : "<!-- can:only 52,44,856,70 新投影片 -->"
            let needsBreak = !nextSlideHasBreak(after: 0, in: source)
            let prefix = content + (needsBreak ? "\n\n<!-- can:page -->\n\n" : "\n\n")
            draft = prefix + draft
            selection = NSRange(location: 0, length: 0)
            if !heading, let box = slidePlan.pages.first?.first(where: { $0.only }) {
                pick(page: 0, line: box.line, extend: false)
            }
            viewedSlide = 0
            formatEpoch += 1
            message = "已在最前面插入新投影片 · ⌘Z 復原"
            return
        }
        let clamped = min(page, count - 1)
        let at = endOfSlide(clamped) ?? source.length
        let needsClosingBreak = clamped + 1 < count && !nextSlideHasBreak(after: at, in: source)
        let content = heading ? "## 新投影片" : "<!-- can:only 52,44,856,70 新投影片 -->"
        let head = heading ? "\n\n" : "\n\n<!-- can:page -->\n\n"
        let tail = needsClosingBreak ? "\n\n<!-- can:page -->" : ""
        let insert = head + content + tail
        let contentStart = at + head.utf16.count
        var next = source.replacingCharacters(in: NSRange(location: at, length: 0), with: insert)
        while next.contains("\n\n\n") { next = next.replacingOccurrences(of: "\n\n\n", with: "\n\n") }
        draft = next
        let newPage = min(clamped + 1, max(0, slidePlan.pages.count - 1))
        if !heading, let box = slidePlan.pages.indices.contains(newPage)
            ? slidePlan.pages[newPage].first(where: { $0.only && abs($0.source - contentStart) <= 4 })
            : nil {
            pick(page: newPage, line: box.line, extend: false)
            selectionFromSlides = false
            selection = NSRange(location: box.source, length: 0)
        } else {
            selectionFromSlides = false
            selection = NSRange(location: min(contentStart + content.utf16.count, draft.utf16.count), length: 0)
        }
        viewedSlide = newPage
        formatEpoch += 1
        message = heading
            ? "已在第 \(newPage + 1) 頁插入章節投影片 · ⌘Z 復原"
            : "已在第 \(newPage + 1) 頁插入新投影片 · ⌘Z 復原"
    }

    package func appendSlide() {
        guard canWrite else { return }
        if slidePlan.pages.isEmpty {
            draft = "# 新投影片"
            selection = NSRange(location: draft.utf16.count, length: 0)
            return
        }
        insertSlide(after: slidePlan.pages.count - 1, heading: true, document: document)
    }

    package func formatParagraph(_ prefix: String) {
        guard canWrite, selection.location <= draft.utf16.count else { return }
        let source = draft as NSString
        let line = source.lineRange(for: NSRange(location: selection.location, length: 0))
        let value = source.substring(with: line)
        guard !value.hasPrefix("![") else { return }
        let old = ["### ", "## ", "# ", "- ", "> "].first(where: { value.hasPrefix($0) }) ?? Self.numberPrefix(value) ?? ""
        let next = old == prefix ? "" : prefix
        let span = NSRange(location: line.location, length: old.utf16.count)
        draft = source.replacingCharacters(in: span, with: next)
        selection = NSRange(location: max(line.location,selection.location - span.length) + next.utf16.count, length: 0)
    }
}

/// Keynote-style editing of whole slide objects: copy, cut, paste and delete the one selected.
extension DemoWorkspace {
    /// The object's block in the current plan, if the selection still names it.
    private func liveObject() -> (page: Int, block: SlideBlock)? {
        guard let picked = pickedObject, picked.document == document,
              slidePlan.pages.indices.contains(picked.page),
              let block = slidePlan.pages[picked.page].first(where: { $0.line == picked.line }),
              block.length > 0 else { return nil }
        return (picked.page, block)
    }

    /// The whole paragraph (it may run over several lines), with its line breaks.
    private func objectRange(_ block: SlideBlock) -> NSRange {
        let source = draft as NSString
        return source.lineRange(for: NSRange(location: block.source, length: max(0, min(block.end, source.length) - block.source)))
    }

    package var canEditObject: Bool { canWrite && liveObject() != nil }

    /// Format words on a slide: the selection of the box being edited, or the whole of the boxes
    /// picked on a slide while Word does not have the caret. One rule, the format bar's: a box that
    /// shows the paper's words is formatted in the paper (Word and the slide change together); only
    /// a box with words of its own (rewritten, condensed, or only on the slide) keeps the format
    /// itself. `word` is the same command for the paper. False when the command is for the paper.
    func slideFormat(_ style: SlideStyle, word: () -> Void, _ change: (String, NSRange) -> (String, NSRange)) -> Bool {
        // Typing in a table's cell on a slide: that cell's words, in the paper.
        if canWrite, !paperFormat, !fanning, let at = tableCellEditing {
            if let table = slidePlan.pages.joined().first(where: { $0.line == at.line && $0.role == "table" }),
               let words = tableCell(table, row: at.row, column: at.column), words.length > 0 {
                onPaper(words, word)
            }
            return true
        }
        // Picked tables: every cell's words, in the paper, where a table's words live.
        if canWrite, !paperFormat, !fanning, let tables = pickedTables {
            let others = slideTargets
            for line in tables {
                guard let table = slidePlan.pages.joined().first(where: { $0.line == line && $0.role == "table" }) else { continue }
                for words in tableCells(table) { onPaper(words, word) }
            }
            guard let (page, blocks) = others else { return true }
            return slideFormat(page, blocks, style, word: word, change)
        }
        guard canWrite, !paperFormat, let (page, blocks) = slideTargets else { return false }
        return slideFormat(page, blocks, style, word: word, change)
    }

    /// The tables picked on a slide (not while typing in a box or cell), the last in the paper first.
    private var pickedTables: [Int]? {
        guard !((NSApp as NSApplication?)?.keyWindow?.firstResponder is NSTextView), let (_, first) = liveObject(),
              selection.location >= first.source, selection.location <= first.end else { return nil }
        let tables = (pickedBlocks.count > 1 ? pickedBlocks : [first]).filter { $0.role == "table" }.sorted { $0.start > $1.start }
        return tables.isEmpty ? nil : tables.map(\.line)
    }

    private func slideFormat(_ page: Int, _ blocks: [SlideBlock], _ style: SlideStyle, word: () -> Void, _ change: (String, NSRange) -> (String, NSRange)) -> Bool {
        // In the box being edited: the selected words, as they are shown.
        if let editor = (NSApp as NSApplication?)?.keyWindow?.firstResponder as? any SlideWordsEditor {
            let picked = editor.selectedRange()
            var inPaper = false
            if picked.length > 0, let live = blocks.first, Self.paperWords(live),
               let range = Self.sourceRange(live, picked, plain: editor.string) {
                onPaper(range, word)
                inPaper = true
            }
            // Shown at once in the box; saved to the slide only when the paper could not take it.
            ownFormat = picked.length > 0 && !inPaper
            editor.apply(style)
            ownFormat = false
            return true
        }
        for b in blocks.sorted(by: { $0.start > $1.start }) {
            guard let live = slidePlan.pages[page].first(where: { $0.line == b.line }) else { continue }
            if Self.paperWords(live) {
                onPaper(NSRange(location: live.start, length: live.length), word)
                continue
            }
            let words = slideWords(live)
            let (text, _) = change(words, NSRange(location: 0, length: (words as NSString).length))
            editSlide(live, value: text, page: page, document: document)
        }
        return true
    }

    /// Run a paper format command on a range of the paper, as if Word had that selection.
    private func onPaper(_ range: NSRange, _ word: () -> Void) {
        let (wasFanning, wasPaper) = (fanning, paperFormat)
        (fanning, paperFormat) = (true, true)
        defer { (fanning, paperFormat) = (wasFanning, wasPaper) }
        let keep = selection
        selection = range
        word()
        // The caret stays where the writer had it in Word, moved by what the command added.
        let grown = draft.utf16.count
        selection = NSMaxRange(keep) <= grown ? keep : NSRange(location: grown, length: 0)
    }

    /// Whether a text box shows the paper's own words (not rewritten, condensed, or slide-only).
    static func paperWords(_ b: SlideBlock) -> Bool { b.slideText && !b.condensed && !b.rewritten }

    /// The paper range of words picked in a box that shows the paper's words: `picked` counts in the
    /// box's plain text, the marks say where each formatted piece sits in the Markdown. Nil when the
    /// pieces do not spell the box's text.
    static func sourceRange(_ b: SlideBlock, _ picked: NSRange, plain: String) -> NSRange? {
        let source = b.text as NSString
        let marks = b.marks.sorted { $0.at < $1.at }
        if marks.isEmpty {
            guard source as String == plain, NSMaxRange(picked) <= source.length else { return nil }
            return NSRange(location: b.start + picked.location, length: picked.length)
        }
        guard marks.allSatisfy({ $0.at + $0.len <= source.length }),
              marks.map({ source.substring(with: NSRange(location: $0.at, length: $0.len)) }).joined() == plain else { return nil }
        func at(_ p: Int, end: Bool) -> Int {
            var run = 0
            for m in marks {
                if p < run + m.len || (end && p == run + m.len) { return m.at + p - run }
                run += m.len
            }
            return marks.last.map { $0.at + $0.len } ?? 0
        }
        let low = at(picked.location, end: false), high = at(NSMaxRange(picked), end: true)
        return high > low ? NSRange(location: b.start + low, length: high - low) : nil
    }

    package enum Arrange { case left, centerX, right, top, centerY, bottom, spreadX, spreadY }

    /// The picked objects lined up with each other (one alone: with the slide), or spread evenly.
    package func arrangePicked(_ how: Arrange) {
        let blocks = pickedBlocks.filter { !$0.fixed && !$0.notes && !$0.background }
        guard canWrite, !blocks.isEmpty else { return }
        let rects = blocks.map(drawnRect)
        let bounds = blocks.count == 1 ? CGRect(x: 0, y: 0, width: 960, height: 540)
            : rects.dropFirst().reduce(rects[0]) { $0.union($1) }
        var out = Array(zip(blocks, rects))
        switch how {
        case .left: out = out.map { ($0.0, CGRect(origin: CGPoint(x: bounds.minX, y: $0.1.minY), size: $0.1.size)) }
        case .centerX: out = out.map { ($0.0, CGRect(origin: CGPoint(x: bounds.midX - $0.1.width / 2, y: $0.1.minY), size: $0.1.size)) }
        case .right: out = out.map { ($0.0, CGRect(origin: CGPoint(x: bounds.maxX - $0.1.width, y: $0.1.minY), size: $0.1.size)) }
        case .top: out = out.map { ($0.0, CGRect(origin: CGPoint(x: $0.1.minX, y: bounds.minY), size: $0.1.size)) }
        case .centerY: out = out.map { ($0.0, CGRect(origin: CGPoint(x: $0.1.minX, y: bounds.midY - $0.1.height / 2), size: $0.1.size)) }
        case .bottom: out = out.map { ($0.0, CGRect(origin: CGPoint(x: $0.1.minX, y: bounds.maxY - $0.1.height), size: $0.1.size)) }
        case .spreadX, .spreadY:
            guard out.count >= 3 else { return }
            let across = how == .spreadX
            out.sort { across ? $0.1.minX < $1.1.minX : $0.1.minY < $1.1.minY }
            let total = out.reduce(0) { $0 + (across ? $1.1.width : $1.1.height) }
            let gap = ((across ? bounds.width : bounds.height) - total) / CGFloat(out.count - 1)
            var at = across ? bounds.minX : bounds.minY
            out = out.map { b, r in
                defer { at += (across ? r.width : r.height) + gap }
                return (b, across ? CGRect(x: at, y: r.minY, width: r.width, height: r.height)
                                  : CGRect(x: r.minX, y: at, width: r.width, height: r.height))
            }
        }
        let keep = pickedLines.union(pickedObject.map { [$0.line] } ?? [])
        placeObjects(out.map { ($0.0, Optional($0.1)) }, document: document)
        // The objects stay picked (their lines do not change).
        if let picked = pickedObject { pick(page: picked.page, lines: Array(keep)) }
        message = how == .spreadX || how == .spreadY ? "已平均分布 · ⌘Z 復原" : "已對齊 · ⌘Z 復原"
    }

    package func copyObject() {
        guard let (_, block) = liveObject() else { return }
        let blocks = pickedBlocks.count > 1 ? pickedBlocks.sorted { $0.start < $1.start } : [block]
        let text = blocks.map { (draft as NSString).substring(with: objectRange($0)).trimmingCharacters(in: .newlines) }
            .joined(separator: "\n\n")
        pasteboard.clearContents()
        pasteboard.setString(text, forType: .string)
        message = "已複製物件"
    }

    package func deleteObject() {
        guard canWrite, let (_, block) = liveObject() else { return }
        let removable = { (b: SlideBlock) in !b.fixed || b.role == "image" || b.role == "table" }
        let blocks = (pickedBlocks.count > 1 ? pickedBlocks : [block]).filter(removable)
        guard !blocks.isEmpty else { return }
        let source = NSMutableString(string: draft)
        var first = source.length
        // From the end, so earlier offsets stay valid; all in one edit, one undo step.
        for b in blocks.sorted(by: { $0.start > $1.start }) {
            var cut = objectRange(b)
            // Take one neighbouring blank line so paragraphs stay separated by exactly one.
            if NSMaxRange(cut) < source.length {
                let next = source.lineRange(for: NSRange(location: NSMaxRange(cut), length: 0))
                if source.substring(with: next).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { cut.length += next.length }
            }
            source.replaceCharacters(in: cut, with: "")
            first = cut.location
        }
        pickedObject = nil
        pickedLines = []
        draft = source as String
        selection = NSRange(location: min(first, draft.utf16.count), length: 0)
        tidyPageMarkers()
        formatEpoch += 1
        message = "已刪除物件 · ⌘Z 復原"
    }

    package func cutObject() {
        copyObject()
        deleteObject()
    }

    /// Paste text or pictures as new objects after the selected one, or at the end of the slide
    /// in view. A placed copy lands a little below and to the right, as in Keynote.
    package func pasteObject() {
        guard canWrite else { return }
        let board = pasteboard
        let page = liveObject()?.page ?? currentSlide
        if let urls = board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL], !urls.isEmpty {
            dropImages(urls, page: page, at: CGPoint(x: 480, y: 270))
            return
        }
        guard var text = board.string(forType: .string)?.trimmingCharacters(in: .newlines), !text.isEmpty else { return }
        if let regex = try? NSRegularExpression(pattern: "can:(\\d+),(\\d+),(\\d+),(\\d+)"),
           let m = regex.firstMatch(in: text, range: NSRange(location: 0, length: text.utf16.count)) {
            let n = (1...4).map { Int((text as NSString).substring(with: m.range(at: $0))) ?? 0 }
            let x = min(n[0] + 20, max(0, 960 - n[2])), y = min(n[1] + 20, max(0, 540 - n[3]))
            text = (text as NSString).replacingCharacters(in: m.range, with: "can:\(x),\(y),\(n[2]),\(n[3])")
        }
        let source = draft as NSString
        let anchor = liveObject()?.block ?? (slidePlan.pages.indices.contains(page) ? slidePlan.pages[page].last : nil)
        var at = source.length
        if let anchor {
            at = NSMaxRange(objectRange(anchor))
            while at > 0, let c = Unicode.Scalar(source.character(at: at - 1)), c == "\n" || c == "\r" { at -= 1 }
        }
        let insert = (at == 0 ? "" : "\n\n") + text
        draft = source.replacingCharacters(in: NSRange(location: at, length: 0), with: insert)
        selection = NSRange(location: at + insert.utf16.count, length: 0)
        let start = at + insert.utf16.count - text.utf16.count
        pickedObject = nil
        for (p, blocks) in slidePlan.pages.enumerated() {
            if let block = blocks.first(where: { $0.source == start }) {
                pickedObject = PickedObject(document: document, page: p, line: block.line)
            }
        }
        formatEpoch += 1
        message = "已貼上 · ⌘Z 復原"
    }
}

package struct PickedObject: Equatable {
    package let document: UUID
    package let page: Int
    package let line: Int
}

/// How tall a slide's words are, in slide points, measured once for each text, look and width:
/// every slide's boxes are asked for each time it is drawn, and setting the type is most of that.
enum TextHeights {
    private struct Key: Hashable {
        let runs: [SlideSpan]
        let size: CGFloat, width: CGFloat
        let heading: Bool
        let look: SlideTheme
    }
    nonisolated(unsafe) private static var known: [Key: CGFloat] = [:]
    private static let lock = NSLock()

    package static func height(_ runs: [SlideSpan], size: CGFloat, heading: Bool, look: SlideTheme, width: CGFloat) -> CGFloat {
        let key = Key(runs: runs, size: size, width: width, heading: heading, look: look)
        if let h = lock.withLock({ known[key] }) { return h }
        let h = richSlideText(runs, size: size, heading: heading, look: look)
            .boundingRect(with: CGSize(width: width, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading]).height
        lock.withLock {
            if known.count > 20000 { known = [:] }
            known[key] = h
        }
        return h
    }
}
