import Foundation

struct Cell: Hashable, Sendable {
    let row: Int
    let col: Int
    static func column(_ index: Int) -> String {
        var n = index + 1
        var label = ""
        while n > 0 {
            n -= 1
            label = String(UnicodeScalar(65 + n % 26)!) + label
            n /= 26
        }
        return label
    }
    var label: String { Self.column(col) + String(row + 1) }
}

struct BoxPosition: Codable, Equatable, Identifiable, Sendable {
    let row, col, page, x, y: Int
    var id: Cell { Cell(row: row, col: col) }

    init(_ cell: Cell, page: Int, x: Int, y: Int) {
        row = cell.row
        col = cell.col
        self.page = page
        self.x = min(900, max(0, x))
        self.y = min(720, max(0, y))
    }

    static func slot(_ index: Int) -> (x: Int, y: Int) {
        (60 + 780 * (index % 2), 30 + 220 * ((index % 8) / 2))
    }
}

struct SheetLayout: Decodable, Sendable {
    let version: Int
    let items: [BoxPosition]
}

struct SheetCommit: Decodable, Sendable {
    let revision: Revision
    let version: Int
}

/// Delimiters belong to the source. Merely entering a view never rewrites them.
struct FreeSheet: Sendable {
    private struct Row: Sendable {
        var fields: [String]
        var ending: String
        var header: Int?
        var separator = ""
        // Keep typed spaces while the editor owns a Markdown field.
        var edited: [Int: (original: String, value: String)] = [:]
        var raw: String {
            if header != nil { return "|" + fields.joined(separator: "|") + "|" + separator + ending }
            return fields.joined(separator: "\t") + ending
        }
        var pipes: [String]? {
            guard fields.count == 1, let line = fields.first, line.count >= 2,
                  line.first == "|", line.last == "|", !line.contains("\\|"), !line.contains("`") else { return nil }
            return line.dropFirst().dropLast().split(separator: "|", omittingEmptySubsequences: false).map(String.init)
        }
    }
    private var rows: [Row] = []
    private var newline = "\n"
    var height: Int { rows.count }
    var width: Int { rows.lazy.map { $0.fields.count }.max() ?? 1 }
    var text: String { rows.map(\.raw).joined() }
    var nextRow: Int { rows.last?.fields == [""] && rows.last?.header == nil ? height - 1 : height }

    init(_ text: String, markdown: Bool = true) {
        var lines: [Row] = []
        var start = text.startIndex
        func line(_ part: Substring, _ ending: String) -> Row {
            Row(fields: part.components(separatedBy: "\t"), ending: ending)
        }
        for index in text.indices {
            let char = text[index]
            if char == "\n" || char == "\r\n" || char == "\r" {
                lines.append(line(text[start..<index], String(char)))
                start = text.index(after: index)
            }
        }
        newline = lines.first?.ending ?? "\n"
        lines.append(line(text[start...], ""))
        guard markdown, text.contains("|") else { rows = lines; return }
        var i = 0
        while i < lines.count {
            guard i + 1 < lines.count, let names = lines[i].pipes, let rule = lines[i + 1].pipes,
                  names.count == rule.count, !names.isEmpty,
                  rule.allSatisfy({ $0.trimmingCharacters(in: .whitespaces)
                      .range(of: "^:?-{3,}:?$", options: .regularExpression) != nil }) else {
                rows.append(lines[i])
                i += 1
                continue
            }
            let h = rows.count
            rows.append(Row(fields: names, ending: lines[i + 1].ending, header: h,
                            separator: lines[i].ending + lines[i + 1].fields[0]))
            i += 2
            while i < lines.count, let data = lines[i].pipes, data.count == names.count {
                rows.append(Row(fields: data, ending: lines[i].ending, header: h))
                i += 1
            }
        }
    }

    func value(_ cell: Cell) -> String {
        guard rows.indices.contains(cell.row), rows[cell.row].fields.indices.contains(cell.col) else { return "" }
        if let input = rows[cell.row].edited[cell.col] { return input.value }
        let field = rows[cell.row].fields[cell.col]
        return rows[cell.row].header == nil ? field : field.trimmingCharacters(in: .whitespaces)
    }

    private mutating func write(_ input: String, at cell: Cell) throws {
        if value(cell).utf8.elementsEqual(input.utf8) { return }
        let existing = rows.indices.contains(cell.row)
        let followsTable = cell.row > 0 && cell.row <= rows.count && rows[cell.row - 1].header != nil
        let extend = followsTable && (!existing || rows[cell.row].fields == [""])
        if extend || (existing && rows[cell.row].header != nil) {
            guard !input.contains("|"), !input.contains("`") else { throw SheetError.markdown }
        }
        while rows.count <= cell.row {
            rows[rows.count - 1].ending = newline
            rows.append(Row(fields: [""], ending: ""))
        }
        if extend, let h = rows[cell.row - 1].header {
            rows[cell.row].header = h
            rows[cell.row].fields = Array(repeating: "  ", count: rows[h].fields.count)
        }
        if let h = rows[cell.row].header {
            while rows[h].fields.count <= cell.col {
                rows[h].separator += " --- |"
                var i = h
                while i < height && rows[i].header == h {
                    rows[i].fields.append("  ")
                    i += 1
                }
            }
            let old = rows[cell.row].edited[cell.col]?.original ?? rows[cell.row].fields[cell.col]
            let padding = old.prefix(while: \.isWhitespace).count
            let left = old.prefix(padding == old.count ? padding / 2 : padding)
            let right = old.dropFirst(left.count).reversed().prefix(while: \.isWhitespace).reversed()
            rows[cell.row].fields[cell.col] = String(left) + input + String(right)
            rows[cell.row].edited[cell.col] = (old, input)
        } else {
            while rows[cell.row].fields.count <= cell.col { rows[cell.row].fields.append("") }
            rows[cell.row].fields[cell.col] = input
        }
    }

    // A rectangular paste replaces only its destination. A final clipboard newline terminates the last row.
    mutating func put(_ input: String, at cell: Cell) throws {
        if !input.contains("\t") && !input.contains("\n") && !input.contains("\r") && !input.contains("\r\n") {
            try write(input, at: cell)
            return
        }
        var block = FreeSheet(input, markdown: false).rows
        if block.count > 1, block.last?.fields == [""] { block.removeLast() }
        var copy = self
        for (r, row) in block.enumerated() {
            for (c, field) in row.fields.enumerated() {
                try copy.write(field, at: Cell(row: cell.row + r, col: cell.col + c))
            }
        }
        self = copy
    }

    /// Reserve all manually placed boxes before flowing the remaining nonempty cells.
    func boxes(_ overrides: [Cell: BoxPosition], editing: Cell? = nil) -> [BoxPosition] {
        var fixed = [Int: [BoxPosition]]()
        var result = [BoxPosition]()
        for item in overrides.values where !value(item.id).isEmpty || item.id == editing {
            fixed[item.page, default: []].append(item)
        }
        var cursor = 0
        var ordinal = 0
        for (r, row) in rows.enumerated() {
            for c in row.fields.indices {
                let cell = Cell(row: r, col: c)
                guard !value(cell).isEmpty || cell == editing else { continue }
                cursor = max(ordinal, cursor)
                ordinal += 1
                if let item = overrides[cell] { result.append(item); continue }
                while true {
                    let page = cursor / 8
                    let (x, y) = BoxPosition.slot(cursor)
                    cursor += 1
                    if fixed[page]?.contains(where: { abs($0.x - x) < 700 && abs($0.y - y) < 180 }) == true { continue }
                    result.append(BoxPosition(cell, page: page, x: x, y: y))
                    break
                }
            }
        }
        return result
    }

    enum SheetError: LocalizedError {
        case markdown
        var errorDescription: String? { "含豎線或反引號的 Markdown 表格請在文字模式編輯。" }
    }
}
