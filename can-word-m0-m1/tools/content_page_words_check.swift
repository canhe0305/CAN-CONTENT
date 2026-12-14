// Header, footer and page numbers as the 頁首頁尾與頁碼 panel sets them, in the three places they
// show: the page in the Word view, the PDF and the exported Word file. Each setting the panel offers
// must come out the same in all three: the words, where they sit (left, centre, right) and which
// pages carry them.
//
// sh tools/content_check_build.sh tools/content_page_words_check.swift target/page-words-check && target/page-words-check
// CAN_PAGE_OUT=<folder>: the first page of each case as the Word view draws it, as PNG.

import AppKit
import PDFKit
import SwiftUI

@main
struct PageWordsCheck {
    @MainActor static func main() async throws {
        let fm = FileManager.default
        let folder = fm.temporaryDirectory.appendingPathComponent("can-page-words-" + UUID().uuidString)
        try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: folder) }
        let model = DemoWorkspace(engine: ContentEngine(workspace: folder.appendingPathComponent("workspace")))
        await model.start()
        let out = ProcessInfo.processInfo.environment["CAN_PAGE_OUT"]
        var failed: [String] = []
        func expect(_ ok: Bool, _ what: String) {
            print((ok ? "ok   " : "FAIL ") + what)
            if !ok { failed.append(what) }
        }
        let body = (1...60).map { "第 \($0) 段：城市中的設計實踐，觀察街道與人的關係。" }.joined(separator: "\n\n")
        let mm = 72 / 25.4

        struct Case { let name: String; let header: String?; let footer: String?; let layout: [(String, String?)] }
        let cases = [
            Case(name: "header and footer, no numbers", header: "頁首字", footer: "頁尾字", layout: []),
            Case(name: "numbers centred", header: "頁首字", footer: "頁尾字", layout: [("numbers", "on")]),
            Case(name: "numbers left", header: "頁首字", footer: "頁尾字", layout: [("numbers", "left")]),
            Case(name: "numbers right", header: "頁首字", footer: "頁尾字", layout: [("numbers", "right")]),
            Case(name: "numbers only, right", header: nil, footer: nil, layout: [("numbers", "right")]),
            Case(name: "footer only, numbers left", header: nil, footer: "頁尾字", layout: [("numbers", "left")]),
            Case(name: "header left, footer right, no numbers", header: "頁首字", footer: "頁尾字", layout: [("halign", "left"), ("falign", "right")]),
            Case(name: "header right, footer left, numbers", header: "頁首字", footer: "頁尾字", layout: [("numbers", "on"), ("halign", "right"), ("falign", "left")]),
            Case(name: "cover, start 3, page style", header: "頁首字", footer: "頁尾字",
                 layout: [("numbers", "right"), ("numstyle", "page"), ("numstart", "3"), ("cover", "on")]),
        ]
        for c in cases {
            model.draft = "# 題目\n\n" + body + "\n"
            model.setPageWords("header", c.header)
            model.setPageWords("footer", c.footer)
            for (key, value) in c.layout { model.setLayout(key, value) }
            let align = c.layout.first { $0.0 == "numbers" }?.1 ?? "center"
            let side = c.layout.first { $0.0 == "falign" }?.1 ?? (align == "on" ? "center" : align)
            let headSide = c.layout.first { $0.0 == "halign" }?.1 ?? "center"
            let numbers = c.layout.contains { $0.0 == "numbers" }
            let cover = c.layout.contains { $0.0 == "cover" }
            print("== \(c.name)")
            print("   draft ends: " + model.draft.components(separatedBy: "\n").suffix(6).filter { $0.hasPrefix("<!--") }.joined(separator: " "))

            // The panel reads back what was set.
            // As PageWordsEditor reads them.
            let shownAlign = model.layoutSetting("falign") ?? (["left", "right"].contains(model.layoutSetting("numbers") ?? "") ? model.layoutSetting("numbers")! : "center")
            let shownHead = model.layoutSetting("halign") ?? "center"
            expect(model.pageWords("header") == c.header && model.pageWords("footer") == c.footer && shownAlign == side && shownHead == headSide,
                   "\(c.name): the panel reads back header \(model.pageWords("header") ?? "-"), footer \(model.pageWords("footer") ?? "-"), position \(shownAlign)")

            // PDF: where the words sit on the first pages.
            guard let data = PaperPrint.pdf(model), let pdf = PDFDocument(data: data), let first = pdf.page(at: 0) else {
                expect(false, "\(c.name): a PDF"); continue
            }
            let width = first.bounds(for: .mediaBox).width
            let height = first.bounds(for: .mediaBox).height
            func boxes(_ text: String, _ page: Int) -> [CGRect] {
                guard let p = pdf.page(at: page) else { return [] }
                return pdf.findString(text, withOptions: []).compactMap { s in s.pages.contains(p) ? s.bounds(for: p) : nil }
            }
            func place(_ r: CGRect) -> String {
                if abs(r.minX - 25 * mm) < 6 { return "left" }
                if abs(r.maxX - (width - 25 * mm)) < 6 { return "right" }
                if abs(r.midX - width / 2) < 6 { return "center" }
                return String(format: "x %.0f–%.0f of %.0f", r.minX, r.maxX, width)
            }
            let shownPage = cover ? 1 : 0
            let number = numbers ? (c.layout.contains { $0.0 == "numstyle" } ? "第 4 頁" : "\(shownPage + 1)") : nil
            if let header = c.header {
                let top = boxes(header, shownPage).filter { $0.minY > height / 2 }
                expect(top.count == 1 && place(top[0]) == headSide, "\(c.name): PDF header at the top, \(headSide) (\(top.map(place)))")
            }
            if c.footer != nil || numbers {
                let foot = [c.footer, number].compactMap { $0 }.joined(separator: "  ·  ")
                // The footer line as a whole, below the text's bottom margin.
                let parts = [c.footer, number].compactMap { $0 }.map { boxes($0, shownPage).filter { $0.maxY < 25 * mm } }
                let low = parts.allSatisfy { $0.count == 1 } ? [parts.map { $0[0] }.reduce(parts[0][0]) { $0.union($1) }] : []
                if low.isEmpty { print("   page text ends: " + (pdf.page(at: shownPage)?.string ?? "").suffix(80).replacingOccurrences(of: "\n", with: "⏎")) }
                expect(low.count == 1 && place(low[0]) == side, "\(c.name): PDF footer reads \"\(foot)\" and sits \(side) (\(low.map(place)))")
            }
            if cover {
                let coverText = pdf.page(at: 0)?.string ?? ""
                expect(!coverText.contains("頁首字") && !coverText.contains("頁尾字") && !coverText.contains("第 3 頁"), "\(c.name): PDF cover carries none of it")
            }

            // Word: the exported file's header and footer parts.
            guard await model.save(), let revision = model.snapshot?.revision.id else { expect(false, "\(c.name): saved"); continue }
            let docx = folder.appendingPathComponent("\(c.name).docx")
            try? fm.removeItem(at: docx)
            do { try model.engine.exportDOCX(revision: revision, to: docx) } catch { expect(false, "\(c.name): Word export \(error)"); continue }
            func part(_ name: String) -> String {
                let p = Process()
                p.executableURL = URL(fileURLWithPath: "/usr/bin/unzip")
                p.arguments = ["-p", docx.path, name]
                let pipe = Pipe(); p.standardOutput = pipe; p.standardError = Pipe()
                try? p.run(); p.waitUntilExit()
                return String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
            }
            let document = part("word/document.xml")
            let rels = part("word/_rels/document.xml.rels")
            func target(_ kind: String) -> String? {
                // The part the section refers to for its default header or footer.
                guard let ref = document.range(of: "<w:\(kind)Reference w:type=\"default\" r:id=\"") else { return nil }
                let id = document[ref.upperBound...].prefix { $0 != "\"" }
                guard let rel = rels.range(of: "Id=\"\(id)\"") else { return nil }
                let rest = rels[rel.upperBound...]
                guard let t = rest.range(of: "Target=\"") else { return nil }
                return "word/" + rest[t.upperBound...].prefix { $0 != "\"" }
            }
            func jc(_ xml: String) -> String { xml.range(of: "<w:jc w:val=\"").map { String(xml[$0.upperBound...].prefix { $0 != "\"" }) } ?? "left" }
            func words(_ xml: String) -> String {
                xml.components(separatedBy: "<w:t").dropFirst().map { $0.drop { $0 != ">" }.dropFirst().prefix { $0 != "<" } }.joined()
            }
            if let header = c.header {
                let xml = target("header").map(part) ?? ""
                expect(words(xml) == header && jc(xml) == headSide, "\(c.name): Word header \"\(words(xml))\", \(jc(xml))")
            } else {
                expect(target("header") == nil, "\(c.name): Word has no header")
            }
            if c.footer != nil || numbers {
                let xml = target("footer").map(part) ?? ""
                let instr = xml.contains("PAGE")
                expect(jc(xml) == (side == "center" ? "center" : side) && (c.footer.map { words(xml).contains($0) } ?? true) && instr == numbers,
                       "\(c.name): Word footer \"\(words(xml))\", \(jc(xml)), page field \(instr)")
            } else {
                expect(target("footer") == nil, "\(c.name): Word has no footer")
            }
            if cover {
                expect(document.contains("<w:titlePg/>"), "\(c.name): Word leaves the cover without them (titlePg)")
                expect(document.contains("w:start=\"3\""), "\(c.name): Word numbers from 3")
            }

            // The Word view: the first page as drawn, for looking at.
            if let out {
                try? fm.createDirectory(atPath: out, withIntermediateDirectories: true)
                let page = PDFDocument(data: data)?.page(at: shownPage)
                if let page {
                    let image = page.thumbnail(of: NSSize(width: 600, height: 850), for: .mediaBox)
                    if let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff) {
                        try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: out + "/\(c.name).png"))
                    }
                }
            }
            model.setPageWords("header", nil)
            model.setPageWords("footer", nil)
            for key in ["numbers", "numstyle", "numstart", "cover"] { model.setLayout(key, nil) }
        }
        // The panel's own controls: its 靠左／置中／靠右 for the header and for the footer, used as a click would.
        do {
            model.draft = "# 題目\n\n" + body + "\n"
            model.setPageWords("header", "頁首字")
            model.setPageWords("footer", "頁尾字")
            let window = NSWindow(contentRect: NSRect(x: -8000, y: -6000, width: 400, height: 420), styleMask: [.titled], backing: .buffered, defer: false)
            window.contentView = NSHostingView(rootView: PageWordsEditor(model: model))
            window.orderFront(nil); window.setFrameOrigin(NSPoint(x: -8000, y: -6000)); window.ignoresMouseEvents = true
            func spin() { RunLoop.main.run(until: Date().addingTimeInterval(0.4)) }
            func all(_ v: NSView) -> [NSView] { [v] + v.subviews.flatMap(all) }
            func places() -> [NSSegmentedControl] {
                // Top to bottom: the header's, then the footer's (the number style has five segments).
                all(window.contentView!).compactMap { $0 as? NSSegmentedControl }.filter { $0.segmentCount == 3 }
                    .sorted { $0.convert($0.bounds, to: nil).minY > $1.convert($1.bounds, to: nil).minY }
            }
            spin()
            print("== the panel's controls")
            for (which, segment, header, footer) in [(0, 2, "right", "center"), (1, 0, "right", "left"), (0, 0, "left", "left"), (1, 1, "left", "center")] {
                let controls = places()
                guard controls.count == 2 else { expect(false, "the panel has a 靠左／置中／靠右 for the header and the footer (\(controls.count))"); break }
                controls[which].selectedSegment = segment
                controls[which].sendAction(controls[which].action, to: controls[which].target)
                spin()
                let shown = places().map { $0.selectedSegment }
                let pdf = PaperPrint.pdf(model).flatMap { PDFDocument(data: $0) }
                let page = pdf?.page(at: 0)
                let width = page?.bounds(for: .mediaBox).width ?? 0
                func side(_ text: String, top: Bool) -> String {
                    guard let page, let r = pdf?.findString(text, withOptions: []).compactMap({ $0.pages.contains(page) ? $0.bounds(for: page) : nil })
                        .first(where: { top ? $0.minY > 700 : $0.maxY < 25 * mm }) else { return "missing" }
                    return abs(r.minX - 25 * mm) < 6 ? "left" : abs(r.maxX - (width - 25 * mm)) < 6 ? "right" : abs(r.midX - width / 2) < 6 ? "center" : "x \(Int(r.minX))"
                }
                let index = ["left": 0, "center": 1, "right": 2]
                expect(side("頁首字", top: true) == header && side("頁尾字", top: false) == footer && shown == [index[header]!, index[footer]!],
                       "panel \(which == 0 ? "頁首" : "頁尾") → \(["靠左", "置中", "靠右"][segment]): page header \(side("頁首字", top: true)), footer \(side("頁尾字", top: false)), panel shows \(shown)")
            }
            window.orderOut(nil)
            model.setPageWords("header", nil)
            model.setPageWords("footer", nil)
            for key in ["halign", "falign"] { model.setLayout(key, nil) }
        }
        // Paragraph alignment (the bar's 靠左, 置中, 靠右, 左右對齊): the page, the PDF and Word agree.
        do {
            let lines = ["LEFT words", "CENTRE words", "RIGHT words", String(repeating: "兩端對齊的一段很長的文字，", count: 8) + "最後一行"]
            model.draft = "# 對齊\n\n" + lines.joined(separator: "\n\n") + "\n"
            for (line, value) in zip(lines, ["left", "center", "right", "both"]) {
                let at = (model.draft as NSString).range(of: line).location
                model.selection = NSRange(location: at + 1, length: 0)
                model.align(value)
            }
            print("== paragraph alignment")
            print("   draft: " + model.draft.replacingOccurrences(of: "\n", with: "⏎").prefix(400))
            if let data = PaperPrint.pdf(model), let pdf = PDFDocument(data: data), let page = pdf.page(at: 0) {
                let width = page.bounds(for: .mediaBox).width
                func box(_ text: String) -> CGRect? { pdf.findString(text, withOptions: []).first?.bounds(for: page) }
                let left = box("LEFT words"), centre = box("CENTRE words"), right = box("RIGHT words")
                expect(left.map { abs($0.minX - 25 * mm) < 6 } == true, "PDF 靠左 at the left margin (\(left.map { Int($0.minX) } ?? -1))")
                expect(centre.map { abs($0.midX - width / 2) < 6 } == true, "PDF 置中 centred (\(centre.map { Int($0.midX) } ?? -1) of \(Int(width / 2)))")
                expect(right.map { abs($0.maxX - (width - 25 * mm)) < 6 } == true, "PDF 靠右 at the right margin (\(right.map { Int($0.maxX) } ?? -1) of \(Int(width - 25 * mm)))")
                if let out { try? page.thumbnail(of: NSSize(width: 600, height: 850), for: .mediaBox).tiffRepresentation.flatMap { NSBitmapImageRep(data: $0) }?
                    .representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: out + "/align.png")) }
            }
            if await model.save(), let revision = model.snapshot?.revision.id {
                let docx = folder.appendingPathComponent("align.docx")
                try? model.engine.exportDOCX(revision: revision, to: docx)
                let p = Process()
                p.executableURL = URL(fileURLWithPath: "/usr/bin/unzip")
                p.arguments = ["-p", docx.path, "word/document.xml"]
                let pipe = Pipe(); p.standardOutput = pipe; p.standardError = Pipe()
                try? p.run(); p.waitUntilExit()
                let xml = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
                func jc(_ text: String) -> String {
                    guard let r = xml.range(of: text) else { return "missing" }
                    let start = xml[..<r.lowerBound].range(of: "<w:p>", options: .backwards)?.lowerBound
                        ?? xml[..<r.lowerBound].range(of: "<w:p ", options: .backwards)?.lowerBound ?? r.lowerBound
                    let para = xml[start..<r.lowerBound]
                    return para.range(of: "<w:jc w:val=\"").map { String(para[$0.upperBound...].prefix { $0 != "\"" }) } ?? "left"
                }
                let got = [jc("LEFT words"), jc("CENTRE words"), jc("RIGHT words"), jc("最後一行")]
                expect(got == ["left", "center", "right", "both"], "Word paragraphs \(got)")
            }
        }
        // A coloured table cell: the colour reaches the Word file's cell, and the Word view hides the tag.
        do {
            model.draft = "# 表\n\n| 名稱 | 數值 |\n| --- | --- |\n| 甲乙 | 12 |\n"
            model.selection = (model.draft as NSString).range(of: "甲乙")
            model.setColor("C0392B")
            print("== table cell colour")
            let table = model.slidePlan.pages.joined().first { $0.role == "table" }
            let mark = table?.marks.first { $0.style.color == 0xC0392B }
            let marked = mark.map { (model.draft as NSString).substring(with: NSRange(location: table!.start + $0.at, length: $0.len)) }
            expect(model.draft.contains("| <span style=\"color:#C0392B\">甲乙</span> | 12 |") && marked == "甲乙",
                   "the cell's colour is marked on its words for the Word view (\(marked ?? "no mark"))")
            if await model.save(), let revision = model.snapshot?.revision.id {
                let docx = folder.appendingPathComponent("table.docx")
                try? model.engine.exportDOCX(revision: revision, to: docx)
                let p = Process()
                p.executableURL = URL(fileURLWithPath: "/usr/bin/unzip")
                p.arguments = ["-p", docx.path, "word/document.xml"]
                let pipe = Pipe(); p.standardOutput = pipe; p.standardError = Pipe()
                try? p.run(); p.waitUntilExit()
                let xml = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
                let cell = xml.range(of: "甲乙").map { String(xml[xml[..<$0.lowerBound].range(of: "<w:tc>", options: .backwards)!.lowerBound..<$0.upperBound]) } ?? ""
                expect(cell.contains("<w:color w:val=\"C0392B\"/>") && !xml.contains("span style"), "Word file: the cell's words in C0392B")
            }
        }
        print(failed.isEmpty ? "RESULT PASS" : "RESULT FAIL \(failed.count)")
        if !failed.isEmpty { exit(1) }
    }
}
