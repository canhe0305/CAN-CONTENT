import Foundation
import CanContentKit

/// Markdown tables edited as tables: the row and column commands of the Word view.
extension DemoWorkspace {
    /// The UTF-16 offsets of a row's cell borders (`|` not escaped as `\|`).
    package static func pipes(_ line: String) -> [Int] {
        var out: [Int] = []
        var escaped = false
        for (i, unit) in line.utf16.enumerated() {
            if unit == 0x5C { escaped.toggle(); continue }
            if unit == 0x7C, !escaped { out.append(i) }
            escaped = false
        }
        return out
    }

    /// `| --- | :-: |`: the row under a table's header.
    package static func isDelimiterRow(_ line: String) -> Bool {
        let t = line.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.hasPrefix("|"), t.contains("-") else { return false }
        return t.allSatisfy { "|-: ".contains($0) }
    }

    /// The table holding `location`: its row lines (the delimiter row included, second),
    /// the caret's row and its column.
    func table(at location: Int) -> (rows: [NSRange], row: Int, column: Int)? {
        let text = draft as NSString
        guard location <= text.length, text.length > 0 else { return nil }
        func line(_ at: Int) -> NSRange { text.lineRange(for: NSRange(location: min(at, text.length), length: 0)) }
        func isRow(_ r: NSRange) -> Bool { r.length > 0 && text.substring(with: r).hasPrefix("|") }
        var here = line(location)
        if location == text.length, location > 0, text.character(at: location - 1) == 10 { return nil }
        guard isRow(here) else { return nil }
        while here.location > 0, isRow(line(here.location - 1)) { here = line(here.location - 1) }
        var rows = [here]
        while NSMaxRange(rows.last!) < text.length, isRow(line(NSMaxRange(rows.last!))) { rows.append(line(NSMaxRange(rows.last!))) }
        guard rows.count >= 2, Self.isDelimiterRow(text.substring(with: rows[1])) else { return nil }
        guard let row = rows.firstIndex(where: { NSLocationInRange(location, $0) || location == NSMaxRange($0) && $0 == rows.last }) else { return nil }
        let pipes = Self.pipes(text.substring(with: rows[row]))
        let offset = location - rows[row].location
        let column = max(0, min(pipes.count - 2, (pipes.lastIndex(where: { $0 < offset }) ?? 0)))
        return (rows, row, column)
    }

    /// The text range of a cell's content (inside its padding) and the range between its borders.
    func cell(_ rows: [NSRange], _ row: Int, _ column: Int) -> NSRange? {
        let text = draft as NSString
        guard rows.indices.contains(row) else { return nil }
        let line = text.substring(with: rows[row])
        let pipes = Self.pipes(line)
        guard column + 1 < pipes.count else { return nil }
        let inner = NSRange(location: pipes[column] + 1, length: pipes[column + 1] - pipes[column] - 1)
        let content = (line as NSString).substring(with: inner)
        let lead = content.prefix(while: { $0 == " " }).utf16.count
        let trimmed = content.trimmingCharacters(in: .whitespaces).utf16.count
        let at = trimmed == 0 ? min(1, inner.length) : lead
        return NSRange(location: rows[row].location + inner.location + at, length: trimmed)
    }

    package func insertTable() {
        guard canWrite, selection.location <= draft.utf16.count else { return }
        let source = draft as NSString
        let line = source.lineRange(for: NSRange(location: selection.location, length: 0))
        let at = source.substring(with: line).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? line.location : NSMaxRange(line)
        let before = source.substring(to: at)
        let lead = before.isEmpty || before.hasSuffix("\n\n") ? "" : before.hasSuffix("\n") ? "\n" : "\n\n"
        let body = "| 欄 1 | 欄 2 | 欄 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |"
        let rest = source.substring(from: at)
        let tail = rest.isEmpty ? "\n" : rest.hasPrefix("\n\n") ? "" : rest.hasPrefix("\n") ? "\n" : "\n\n"
        draft = source.replacingCharacters(in: NSRange(location: at, length: 0), with: lead + body + tail)
        selection = NSRange(location: at + lead.utf16.count + 2, length: 3)
        formatEpoch += 1
        message = "已插入表格 · Tab 移到下一格，最後一格按 Tab 新增一列"
    }

    /// A row under the caret's (under the header's border row when the caret is in the header).
    package func addTableRow() {
        guard canWrite, let t = table(at: selection.location) else { return }
        let text = draft as NSString
        let columns = Self.pipes(text.substring(with: t.rows[0])).count - 1
        let after = t.rows[max(t.row, 1)]
        let line = "|" + String(repeating: "  |", count: max(1, columns))
        let ends = text.substring(with: after).hasSuffix("\n")
        let insert = ends ? line + "\n" : "\n" + line
        draft = text.replacingCharacters(in: NSRange(location: NSMaxRange(after), length: 0), with: insert)
        selection = NSRange(location: NSMaxRange(after) + (ends ? 0 : 1) + 2, length: 0)
        formatEpoch += 1
    }

    /// A column right of the caret's, in every row.
    package func addTableColumn() {
        guard canWrite, let t = table(at: selection.location) else { return }
        editRows(t.rows) { index, line in
            let pipes = Self.pipes(line)
            guard t.column + 1 < pipes.count else { return line }
            let cell = index == 1 ? " --- |" : index == 0 ? " 欄 |" : "  |"
            return (line as NSString).replacingCharacters(in: NSRange(location: pipes[t.column + 1] + 1, length: 0), with: cell)
        }
        if let t2 = table(at: selection.location), let c = cell(t2.rows, t.row, t.column + 1) { selection = c }
    }

    package func deleteTableRow() {
        guard canWrite, let t = table(at: selection.location), t.row >= 2 else {
            message = "標題列不能刪除；刪除整個表格請選取後按刪除鍵"
            return
        }
        let text = draft as NSString
        var range = t.rows[t.row]
        if t.row == t.rows.count - 1, !text.substring(with: range).hasSuffix("\n") {
            range = NSRange(location: range.location - 1, length: range.length + 1)
        }
        draft = text.replacingCharacters(in: range, with: "")
        selection = NSRange(location: min(range.location, draft.utf16.count), length: 0)
        if let t2 = table(at: max(0, selection.location - (t.row == t.rows.count - 1 ? 1 : 0))),
           let c = cell(t2.rows, min(t.row, t2.rows.count - 1), 0) { selection = NSRange(location: c.location, length: 0) }
        formatEpoch += 1
    }

    package func deleteTableColumn() {
        guard canWrite, let t = table(at: selection.location) else { return }
        guard Self.pipes((draft as NSString).substring(with: t.rows[0])).count > 2 else {
            message = "表格至少保留一欄"
            return
        }
        editRows(t.rows) { _, line in
            let pipes = Self.pipes(line)
            guard t.column + 1 < pipes.count else { return line }
            return (line as NSString).replacingCharacters(in: NSRange(location: pipes[t.column] + 1, length: pipes[t.column + 1] - pipes[t.column]), with: "")
        }
        if let t2 = table(at: selection.location), let c = cell(t2.rows, t.row, max(0, t.column - 1)) { selection = c }
    }

    /// Rewrite each row of a table, keeping the caret's row start.
    private func editRows(_ rows: [NSRange], _ change: (Int, String) -> String) {
        let text = draft as NSString
        let whole = NSUnionRange(rows.first!, rows.last!)
        let edited = rows.enumerated().map { index, range -> String in
            var line = text.substring(with: range)
            let newline = line.hasSuffix("\n")
            if newline { line.removeLast() }
            return change(index, line) + (newline ? "\n" : "")
        }.joined()
        let caretRow = rows.firstIndex { NSLocationInRange(selection.location, $0) } ?? 0
        draft = text.replacingCharacters(in: whole, with: edited)
        let newRows = (draft as NSString).substring(with: NSRange(location: whole.location, length: edited.utf16.count))
        var start = whole.location
        for (i, line) in newRows.split(separator: "\n", omittingEmptySubsequences: false).enumerated() where i < caretRow {
            start += line.utf16.count + 1
        }
        selection = NSRange(location: start, length: 0)
        formatEpoch += 1
    }

    /// Tab in a table: the next cell's content (a new row after the last cell), or the previous.
    package func moveCell(forward: Bool) -> Bool {
        guard let t = table(at: selection.location) else { return false }
        let columns = Self.pipes((draft as NSString).substring(with: t.rows[t.row])).count - 1
        var row = t.row, column = t.column + (forward ? 1 : -1)
        if column >= columns { row += 1; column = 0 }
        if column < 0 { row -= 1; column = columns - 1 }
        if row == 1 { row += forward ? 1 : -1 }
        if row < 0 { return true }
        if row >= t.rows.count {
            guard canWrite else { return true }
            addTableRow()
            if let t2 = table(at: selection.location), let c = cell(t2.rows, row, 0) { selection = c }
            return true
        }
        if let c = cell(t.rows, row, column) { selection = c }
        return true
    }

    // MARK: Cells edited on a slide

    /// The row lines of the table starting at `start` (a slide's table block).
    private func rowsOfTable(at start: Int) -> [NSRange]? { table(at: start).map(\.rows) }

    /// The words of a cell, as the slide counts rows (0 the header, the border row left out).
    package func tableCell(_ table: SlideBlock, row: Int, column: Int) -> NSRange? {
        guard let rows = rowsOfTable(at: table.start) else { return nil }
        return cell(rows, row == 0 ? 0 : row + 1, column)
    }

    /// Every cell's words of a table, the last first, so earlier offsets hold while they change.
    func tableCells(_ table: SlideBlock) -> [NSRange] {
        guard let rows = rowsOfTable(at: table.start) else { return [] }
        let text = draft as NSString
        var out: [NSRange] = []
        for r in rows.indices where r != 1 {
            let columns = Self.pipes(text.substring(with: rows[r])).count - 1
            for c in 0..<max(0, columns) { if let words = cell(rows, r, c), words.length > 0 { out.append(words) } }
        }
        return out.sorted { $0.location > $1.location }
    }

    /// Words typed into a table cell on a slide. A table belongs to the paper, so they replace the
    /// cell's words there (Word shows them too); formatting stays on the words that stay, and words
    /// typed at the end of a formatted piece take its format.
    package func editTableCell(_ table: SlideBlock, row: Int, column: Int, plain: String, document: UUID) {
        let live = slidePlan.pages.joined().first { $0.line == table.line && $0.role == "table" } ?? table
        guard canWrite, document == self.document, let words = tableCell(live, row: row, column: column) else { return }
        let text = draft as NSString
        // The formatted pieces in this cell; the characters between them are syntax.
        let pieces = live.marks.map { NSRange(location: live.start + $0.at, length: $0.len) }
            .filter { $0.length > 0 && NSLocationInRange($0.location, words) }.sorted { $0.location < $1.location }
        let where_: [Int] = pieces.isEmpty ? Array(words.location..<NSMaxRange(words)) : pieces.flatMap { Array($0.location..<NSMaxRange($0)) }
        let old = Array((pieces.isEmpty ? text.substring(with: words) : pieces.map { text.substring(with: $0) }.joined()).utf16)
        // One line, and a `|` is a character in the cell, not a border.
        let typed = plain.replacingOccurrences(of: "\r", with: "").replacingOccurrences(of: "\n", with: " ")
            .replacingOccurrences(of: "\\|", with: "|").replacingOccurrences(of: "|", with: "\\|")
        let new = Array(typed.utf16)
        var p = 0
        while p < old.count, p < new.count, old[p] == new[p] { p += 1 }
        var s = 0
        while s < old.count - p, s < new.count - p, old[old.count - 1 - s] == new[new.count - 1 - s] { s += 1 }
        let oldEnd = old.count - s
        guard p < oldEnd || p < new.count - s else { return }
        let from: Int, to: Int
        if old.isEmpty { (from, to) = (words.location, words.location) }
        else if oldEnd > p { (from, to) = (where_[p], where_[oldEnd - 1] + 1) }
        else { from = p > 0 ? where_[p - 1] + 1 : where_[0]; to = from }
        let middle = String(decoding: new[p..<(new.count - s)], as: UTF16.self)
        draft = text.replacingCharacters(in: NSRange(location: from, length: to - from), with: middle)
    }
}
