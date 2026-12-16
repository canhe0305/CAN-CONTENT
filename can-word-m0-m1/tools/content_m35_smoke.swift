import AppKit
import PDFKit

@main
struct SlidesSmoke {
    @MainActor static func main() async throws {
        let fm = FileManager.default
        let folder = fm.temporaryDirectory.appendingPathComponent("can-slides-" + UUID().uuidString)
        try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: folder) }
        let engine = ContentEngine(workspace: folder.appendingPathComponent("workspace"))
        let model = DemoWorkspace(engine: engine)
        await model.start()
        let id = model.document
        func check(_ ok: Bool, _ step: String) throws {
            if !ok { throw DemoError.engine(code: "smoke", message: step + (model.error ?? "")) }
        }
        let blank = model.slidePlan.fields(0)
        model.editSlide(blank[0],value:"森林🌳",page:0,document:id)
        try check(model.draft == "# 森林🌳" && model.slidePlan.fields(0).count == 1,"new title stays clean without body placeholder")
        model.draft += "\n邊界"
        try check(model.draft == "# 森林🌳\n邊界","new body")
        model.draft += "\n\n## 夜間\n\n- 設施\n"
        let list = model.slidePlan.pages[1][1]
        model.editSlide(list,value:"路燈",page:1,document:id)
        // Words changed on a slide stay on the slide: the paper keeps its text.
        let lamp = model.slidePlan.pages[1][1]
        try check(model.draft.hasPrefix("# 森林🌳\n邊界\n\n## 夜間\n\n- 設施 <!-- can:point~") && lamp.runs.map(\.text).joined() == "路燈"
                  && lamp.rewritten && model.activeSlide == 1,"slide words, paper unchanged")
        model.writeBack(lamp, document: id)
        try check(model.draft == "# 森林🌳\n邊界\n\n## 夜間\n\n- 路燈\n","write back to Word")
        model.editSlide(list,value:"錯誤",page:1,document:UUID())
        try check(!model.draft.contains("錯誤"),"old document")
        model.formatParagraph("- ")
        try check(model.slidePlan.pages[1][1].role == "body","list toggle")
        let png = URL(fileURLWithPath:"docs/spec-v0.3/reference-v0.1/example/assets/work.png")
        model.insertImages([png,png])
        try check(model.slidePlan.pages.count == 2 && model.slidePlan.pages[1].filter({ $0.role == "image" }).count == 2,"two pictures share the slide")
        // Free placement: drag a picture to a new rectangle, then store and reopen it.
        let picture = model.slidePlan.pages[1].last!
        let neighbour = model.slidePlan.pages[1].first(where:{ $0.role == "image" && $0.line != picture.line })!
        let neighbourBox = model.fittedRect(neighbour).integral
        model.placeObject(picture,at:CGRect(x:610.4,y:-15,width:300,height:200),document:id)
        let placed = model.slidePlan.pages[1].first(where:{ $0.line == picture.line })!
        try check(placed.placed && (placed.x,placed.y,placed.width,placed.height) == (610,0,300,200),"place image (kept on the slide)")
        try check(model.slidePlan.pages.count == 2,"placing keeps the slides")
        // As in Keynote, the other picture stays where it was (pinned), rather than taking the space.
        let pinned = model.slidePlan.pages[1].first(where:{ $0.line == neighbour.line })!
        try check(pinned.placed && abs(pinned.x - neighbourBox.minX) <= 1 && abs(pinned.width - neighbourBox.width) <= 1,"the other picture stays in place")
        model.placeObject(placed,at:CGRect(x:5000,y:5000,width:300,height:200),document:id)
        let clamped = model.slidePlan.pages[1].first(where:{ $0.line == picture.line })!
        try check(clamped.x == 660 && clamped.y == 340,"keep the whole picture on the slide")
        model.placeObject(clamped,at:CGRect(x:600,y:40,width:300,height:200),document:UUID())
        try check(model.slidePlan.pages[1].first(where:{ $0.line == picture.line })!.x == 660,"stale document cannot move")
        // Several pictures on one slide: drop two, and move an automatic picture onto a slide with one.
        let slides = model.slidePlan.pages.count
        model.dropImages([png,png],page:0,at:CGPoint(x:480,y:300))
        try check(model.slidePlan.pages.count == slides && model.slidePlan.pages[0].filter({ $0.role == "image" && $0.placed }).count == 2,"drop two pictures on one slide")
        // (The other picture on slide 2 was pinned in place when the first one was moved.)
        let lone = model.slidePlan.pages[1].first(where:{ $0.role == "image" && $0.x != 660 })!
        model.moveObject(lone,from:1,by:-1,document:id)
        try check(model.slidePlan.pages[0].filter({ $0.role == "image" }).count == 3 && model.slidePlan.pages[0].allSatisfy({ $0.role != "image" || $0.placed }),"move picture onto a slide with pictures")
        // Text boxes: place, keep the marker out of the slide text, edit, reset.
        let item = model.slidePlan.pages[1].first(where:{ $0.role == "body" || $0.role == "list" })!
        model.placeObject(item,at:CGRect(x:100,y:420,width:300,height:40),document:id)
        let free = model.slidePlan.pages[1].first(where:{ $0.line == item.line })!
        try check(free.placed && free.x == 100 && free.text == item.text && model.draft.contains(item.text + " <!-- can:100,420,300,40 -->"),"place text")
        model.editSlide(free,value:"改字",page:1,document:id)
        let edited = model.slidePlan.pages[1].first(where:{ $0.line == item.line })!
        try check(edited.runs.map(\.text).joined() == "改字" && edited.text == item.text && edited.placed && edited.x == 100,"edit placed text on the slide")
        model.placeObject(edited,at:nil,document:id)
        try check(!model.slidePlan.pages[1].first(where:{ $0.line == item.line })!.placed,"reset text")
        model.placeObject(model.slidePlan.pages[1].first(where:{ $0.line == item.line })!,at:CGRect(x:100,y:420,width:300,height:40),document:id)
        // Move between slides: the line travels, its position comes along, headings stay.
        let pagesBefore = model.slidePlan.pages.count
        let mover = model.slidePlan.pages[1].first(where:{ $0.placed && $0.role != "image" && !$0.heading })!
        model.moveObject(mover,from:1,by:-1,document:id)
        try check(model.slidePlan.pages.count == pagesBefore && model.slidePlan.pages[0].contains(where:{ $0.runs.map(\.text).joined() == "改字" && $0.placed }),"move to previous slide")
        try check(!model.draft.contains("\n\n\n"),"single blank line after move")
        let back = model.slidePlan.pages[0].first(where:{ $0.runs.map(\.text).joined() == "改字" })!
        model.moveObject(back,from:0,by:1,document:id)
        try check(model.slidePlan.pages[1].contains(where:{ $0.runs.map(\.text).joined() == "改字" }),"move to next slide")
        // Leftover hidden breaks are removed after moves.
        model.draft += "\n\n<!-- can:page -->\n"
        model.moveObject(model.slidePlan.pages[1].first(where:{ $0.runs.map(\.text).joined() == "改字" })!,from:1,by:-1,document:id)
        try check(!model.draft.contains("<!-- can:page -->"),"tidy hidden breaks")
        model.moveObject(model.slidePlan.pages[0].first(where:{ $0.runs.map(\.text).joined() == "改字" })!,from:0,by:1,document:id)
        let heading = model.slidePlan.pages[1][0]
        let fixed = model.draft
        model.moveObject(heading,from:1,by:-1,document:id)
        try check(model.draft == fixed,"headings stay")
        // Shared formatting: whole paragraph without a selection, selection, numbering, style sizes.
        let para = model.slidePlan.pages[0].first(where:{ $0.role == "body" })!
        model.selection = NSRange(location: para.start, length: 0)
        model.toggleInline("**")
        try check(model.draft.contains("**邊界**") && model.slidePlan.pages[0].contains(where:{ $0.text == "**邊界**" }),"bold paragraph")
        model.selection = NSRange(location: para.start + 2, length: 0)
        model.toggleInline("**")
        try check(!model.draft.contains("**邊界**") && model.draft.contains("邊界"),"unbold paragraph")
        model.selection = NSRange(location: para.start + 1, length: 1)
        model.toggleInline("*")
        try check(model.draft.contains("邊*界*"),"italic selection")
        model.selection = NSRange(location: para.start, length: 0)
        model.toggleNumbered()
        try check(model.slidePlan.pages[0].contains(where:{ $0.role == "number" && $0.number == 1 }),"numbered")
        model.changeSize(0, by: 8)
        model.changeSize(2, by: 5)
        try check(model.slidePlan.style == [48, 29, 24] && model.draft.hasSuffix("<!-- can:style h1=48 h2=29 body=24 -->\n"),"style sizes")
        try check(model.slidePlan.pages[0][0].size == 48,"slide uses style")
        let original = model.draft
        try check(await model.save(),"save")
        let saved = model.snapshot!.revision.id
        let out = folder.appendingPathComponent("test.pptx")
        try engine.exportSlides(revision:saved,to:out,rebuild:false)
        try engine.exportDOCX(revision:saved,to:folder.appendingPathComponent("test.docx"))
        try engine.importFile(out,branch:"roundtrip")
        let read = try engine.inspect(branch:"roundtrip").snapshot.text
        try check(read.contains("改字") && read.contains("森林🌳") && SlidePlan.read(read).pages.count == SlidePlan.read(original).pages.count,"pptx roundtrip")
        try check(read.contains("\"can:660,340,300,200\")") && SlidePlan.read(read).pages[1].contains(where:{ $0.role == "image" && $0.placed }),"placed image roundtrip")
        try check(read.contains("改字 <!-- can:100,420,300,46 -->"),"placed text roundtrip (grown for 24 pt text)")
        try check(read.contains("1. 邊*界*") && read.contains("<!-- can:style h1=48 h2=29 body=24 -->"),"formatting roundtrip")
        // Imported deck: a text edit patches the original, a structural edit rebuilds automatically.
        let deck = DemoWorkspace(engine:engine)
        await deck.start()
        await deck.switchBranch("roundtrip")
        try check(deck.branch == "roundtrip","open imported deck")
        let firstText = deck.slidePlan.pages.joined().first(where:{ $0.role == "body" || $0.role == "list" })!
        deck.editSlide(firstText,value:"原地修改",page:deck.slidePlan.page(at:firstText.start),document:deck.document)
        try check(await deck.save(),"save imported edit")
        let kept = try engine.exportSlides(revision:deck.snapshot!.revision.id,to:folder.appendingPathComponent("kept.pptx"),rebuild:false)
        try check(kept.mode == "preserve","patch imported deck: \(kept.mode) \(kept.reason ?? "")")
        deck.draft += "\n\n## 新增一頁\n"
        try check(await deck.save(),"save structural edit")
        let rebuilt = try engine.exportSlides(revision:deck.snapshot!.revision.id,to:folder.appendingPathComponent("rebuilt.pptx"),rebuild:false)
        try check(rebuilt.mode == "rebuilt" && rebuilt.reason != nil,"automatic rebuild")
        await deck.switchBranch(model.branch)
        let copy = DemoWorkspace(engine:engine)
        await copy.start()
        try check(copy.draft == original && copy.slidePlan.pages.count == SlidePlan.read(original).pages.count,"reopen")
        model.draft = "# 🌳\r\n\r\n- 初稿"
        model.editSlide(model.slidePlan.pages[0][1],value:"修改",page:0,document:model.document)
        try check(model.draft.hasPrefix("# 🌳\r\n\r\n- 初稿 <!-- can:point~") && model.slidePlan.pages[0][1].runs.map(\.text).joined() == "修改","CRLF")
        model.draft = ""
        model.editSlide(model.slidePlan.fields(0)[1],value:"直接輸入",page:0,document:model.document)
        try check(model.slidePlan.pages[0][0].text == "直接輸入","body first")
        model.appendSlide()
        try check(model.activeSlide == 1,"append")
        // Word and Slides read the same Markdown: marks, Word headings 3–6, tables, page breaks.
        model.draft = "# 甲\n\n### 小節\n\n~~刪~~ <u>底</u> x<sup>2</sup> [連結](https://example.org)\n\n| 欄 | 值 |\n| --- | --- |\n| 1 | 2 |\n\n::pagebreak\n\n第一行\n第二行\n\n## 乙\n\n文"
        let all = model.slidePlan.pages.flatMap { $0 }
        try check(model.slidePlan.warning == nil && model.slidePlan.pages.count == 3,"Word page break")
        try check(all[1].role == "h3" && all[1].level == 3 && all[1].bold && !all[1].heading,"Word heading 3")
        let marks = all[2].runs
        try check(marks.contains(where:{ $0.strike && $0.text == "刪" }) && marks.contains(where:{ $0.underline && $0.text == "底" })
                  && marks.contains(where:{ $0.sup && $0.text == "2" }) && marks.contains(where:{ $0.link == "https://example.org" }),"Word marks on the slide")
        let table = all.first(where:{ $0.role == "table" })!
        try check(table.fixed && table.cells.count == 2 && table.cells[1][1].first?.text == "2","table on the slide")
        let draftBefore = model.draft
        model.placeObject(table,at:CGRect(x:10,y:10,width:200,height:80),document:model.document)
        try check(model.draft == draftBefore,"tables change in Word")
        // A paragraph over two lines is one object and moves as one.
        let two = model.slidePlan.pages[1].first(where:{ $0.text == "第一行\n第二行" })!
        model.moveObject(two,from:1,by:1,document:model.document)
        try check(model.slidePlan.pages.last!.contains(where:{ $0.text == "第一行\n第二行" }) && model.draft.hasSuffix("文\n\n第一行\n第二行"),"move a two-line paragraph")
        // Formatting commands write Markdown CAN WORD reads; each toggles back off.
        model.draft = "# 甲\n\n文字"
        func select(_ word: String) { model.selection = (model.draft as NSString).range(of: word) }
        select("文字"); model.toggleInline("~~")
        try check(model.draft.hasSuffix("~~文字~~") && model.slidePlan.pages[0][1].runs.first?.strike == true,"strikethrough")
        model.toggleInline("~~")
        try check(model.draft.hasSuffix("\n文字"),"strikethrough off")
        select("文字"); model.toggleWrap("<u>","</u>")
        try check(model.slidePlan.pages[0][1].runs.first?.underline == true,"underline")
        model.toggleWrap("<u>","</u>")
        select("文字"); model.toggleScript("sup"); model.toggleScript("sub")
        try check(model.draft.hasSuffix("<sub>文字</sub>") && model.slidePlan.pages[0][1].runs.first?.sub == true,"subscript replaces superscript")
        model.toggleScript("sub")
        select("文字"); model.setColor("A24930"); model.setColor("466890")
        try check(model.draft.hasSuffix("<span style=\"color:#466890\">文字</span>") && model.slidePlan.pages[0][1].runs.first?.color == 0x466890,"recolour without nesting")
        model.setColor(nil)
        try check(model.draft.hasSuffix("\n文字"),"remove colour")
        select("文字"); model.toggleLink()
        try check(model.draft.hasSuffix("[文字](https://)") && (model.draft as NSString).substring(with: model.selection) == "https://","link ready for its address")
        model.selection = (model.draft as NSString).range(of: "[文字](https://)"); model.toggleLink()
        try check(model.draft.hasSuffix("\n文字"),"link off")
        // The Word view gets where the marks sit, so it styles what Word and the slides show.
        model.draft = "# 甲\n\n有 **粗** 字"
        let marked = model.slidePlan.pages[0][1]
        let bold = marked.marks.first(where:{ $0.style.bold })!
        try check((marked.text as NSString).substring(with: NSRange(location: bold.at, length: bold.len)) == "粗","marks for the Word view")
        // One undo history for typing, formatting and slide objects; objects copy, paste and delete.
        while model.undo.groupingLevel > 0 { model.undo.endUndoGrouping() }
        model.undo.groupsByEvent = false
        func step(_ change: () -> Void) { model.undo.beginUndoGrouping(); change(); model.undo.endUndoGrouping() }
        step { model.draft = "# 甲\n\n乙\n\n丙" }
        model.undo.removeAllActions()
        step { model.selection = (model.draft as NSString).range(of: "乙"); model.toggleInline("**") }
        try check(model.draft == "# 甲\n\n**乙**\n\n丙","format before undo")
        model.undo.undo()
        try check(model.draft == "# 甲\n\n乙\n\n丙","undo a format command")
        model.undo.redo()
        try check(model.draft == "# 甲\n\n**乙**\n\n丙","redo it")
        model.undo.undo()
        model.pasteboard = NSPasteboard(name: NSPasteboard.Name("can-smoke-" + UUID().uuidString))
        func pick(_ text: String) {
            let block = model.slidePlan.pages[0].first { $0.text == text }!
            model.pickedObject = PickedObject(document: model.document, page: 0, line: block.line)
        }
        pick("乙"); model.copyObject()
        try check(model.pasteboard.string(forType: .string) == "乙","copy an object")
        step { model.deleteObject() }
        try check(model.draft == "# 甲\n\n丙","delete an object")
        model.undo.undo()
        try check(model.draft == "# 甲\n\n乙\n\n丙","undo a delete")
        pick("丙"); step { model.pasteObject() }
        try check(model.draft == "# 甲\n\n乙\n\n丙\n\n乙" && model.pickedObject?.line == model.slidePlan.pages[0].last?.line,"paste after the selected object")
        model.pasteboard.clearContents(); model.pasteboard.setString("移 <!-- can:100,100,200,50 -->", forType: .string)
        step { model.pasteObject() }
        try check(model.draft.hasSuffix("移 <!-- can:120,120,200,50 -->"),"a placed copy lands offset")
        // Thesis commands: footnotes numbered in order, their text at the end; quotes; contents.
        step { model.draft = "# 甲\n\n乙" }
        model.selection = NSRange(location: model.draft.utf16.count, length: 0)
        step { model.insertFootnote() }
        try check(model.draft == "# 甲\n\n乙[^1]\n\n[^1]: " && model.selection.location == model.draft.utf16.count,"footnote and its text")
        step { model.draft += "註一" }
        model.selection = NSRange(location: 10, length: 0)
        step { model.insertFootnote() }
        try check(model.draft.contains("乙[^1][^2]") && model.draft.hasSuffix("[^1]: 註一\n\n[^2]: "),"second footnote numbered")
        step { model.draft += "註二" }
        try check(model.slidePlan.warning == nil && model.slidePlan.pages[0][1].runs.contains { $0.sup && $0.text.hasSuffix("2") },"footnotes read as Word reads them")
        model.selection = NSRange(location: 5, length: 0)
        step { model.formatParagraph("> ") }
        try check(model.draft.hasPrefix("# 甲\n\n> 乙") && model.slidePlan.pages[0][1].role == "quote","quote block")
        model.selection = NSRange(location: 5, length: 0)
        step { model.insertContents() }
        try check(model.draft.hasPrefix("# 甲\n\n::toc\n\n> 乙") && model.slidePlan.warning == nil,"table of contents")
        // Captions and tables.
        step { model.draft = "# 甲\n\n乙" }
        model.selection = NSRange(location: 6, length: 0)
        step { model.insertCaption("圖") }
        try check(model.draft == "# 甲\n\n乙\n\n圖：" && model.selection.location == model.draft.utf16.count,"figure caption")
        step { model.insertTable() }
        try check(model.draft.hasSuffix("圖：\n\n| 欄 1 | 欄 2 | 欄 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n")
                  && (model.draft as NSString).substring(with: model.selection) == "欄 1","insert table")
        try check(model.slidePlan.warning == nil,"table reads as a table")
        try check(model.moveCell(forward: true) && (model.draft as NSString).substring(with: model.selection) == "欄 2","tab to next cell")
        _ = model.moveCell(forward: true); _ = model.moveCell(forward: true)
        try check(model.table(at: model.selection.location)?.row == 2 && model.selection.length == 0,"tab skips the border row")
        step { model.addTableColumn() }
        try check(model.draft.contains("| 欄 1 | 欄 |") || model.draft.contains("| 欄 1 | 欄 2 | 欄 3 |"),"column added")
        let columns = DemoWorkspace.pipes((model.draft as NSString).substring(with: model.table(at: model.selection.location)!.rows[1])).count - 1
        try check(columns == 4 && model.draft.contains("| --- | --- | --- | --- |"),"column in every row")
        step { model.deleteTableColumn() }
        try check(model.draft.contains("| 欄 1 | 欄 2 | 欄 3 |\n| --- | --- | --- |\n"),"column deleted")
        let before = model.table(at: model.selection.location)!.rows.count
        step { model.addTableRow() }
        try check(model.table(at: model.selection.location)!.rows.count == before + 1,"row added")
        step { model.deleteTableRow() }
        try check(model.table(at: model.selection.location)!.rows.count == before,"row deleted")
        // Tab in the last cell adds a row.
        let t = model.table(at: model.selection.location)!
        model.selection = model.cell(t.rows, t.rows.count - 1, 2)!
        step { _ = model.moveCell(forward: true) }
        try check(model.table(at: model.selection.location)!.rows.count == before + 1,"tab adds a row")
        // Paragraph and page settings, highlight, clear formatting.
        step { model.draft = "# 甲\n\n第一段\n\n第二段" }
        model.selection = NSRange(location: 7, length: 0)
        step { model.align("center") }
        try check(model.draft == "# 甲\n\n<!-- can:p align=center -->\n第一段\n\n第二段","centre a paragraph")
        model.selection = NSRange(location: (model.draft as NSString).range(of: "第一段").location + 1, length: 0)
        step { model.lineSpacing(1.5) }
        try check(model.draft.contains("<!-- can:p align=center;line=360 -->\n第一段"),"line spacing joins the settings")
        step { model.align("left") }
        step { model.lineSpacing(1) }
        try check(model.draft == "# 甲\n\n第一段\n\n第二段","settings go when back to defaults")
        model.selection = NSRange(location: 5, length: 8)
        step { model.toggleFirstLineIndent() }
        try check(model.draft.components(separatedBy: "<!-- can:p first=480 -->").count == 3,"indent every selected paragraph")
        try check(model.slidePlan.warning == nil && model.slidePlan.pages[0].count == 3,"settings stay out of the slides")
        step { model.setLayout("paper", "b5") }
        step { model.setLayout("numbers", "on") }
        try check(model.draft.hasSuffix("\n\n<!-- can:layout paper=b5 numbers=on -->\n") && model.layoutSetting("paper") == "b5","page settings line")
        step { model.setLayout("paper", nil) }
        step { model.setLayout("numbers", nil) }
        try check(!model.draft.contains("can:layout"),"page settings line goes")
        step { model.draft = "# 甲\n\n**粗** *斜* <u>底</u> <mark>亮</mark> <span style=\"color:#A24930\">紅</span> [連](https://a.b)" }
        model.selection = NSRange(location: 8, length: 0)
        step { model.clearFormatting() }
        try check(model.draft == "# 甲\n\n粗 斜 底 亮 紅 [連](https://a.b)","clear formatting keeps links")
        model.selection = NSRange(location: 5, length: 1)
        step { model.toggleWrap("<mark>", "</mark>") }
        try check(model.draft.hasPrefix("# 甲\n\n<mark>粗</mark>") && model.slidePlan.pages[0][1].runs.contains { $0.highlight == 0xFFFF00 },"highlight")
        // Outline: headings, jumping, moving sections with their subheadings, levels, word count.
        step { model.draft = "# 論文\n\n## 一 **緒論**\n\n文一\n\n### 小節\n\n文二\n\n## 二 方法\n\n文三\n\n<!-- can:layout numbers=on -->\n" }
        var items = model.outline
        try check(items.map(\.title) == ["論文", "一 緒論", "小節", "二 方法"] && items.map(\.level) == [1, 2, 3, 2],"outline headings")
        model.jump(to: items[3])
        try check(model.selection.location == items[3].location + 3 && model.outlineJump?.location == items[3].location,"jump to a heading")
        try check(model.currentHeading(in: items) == items[3],"current heading")
        step { model.moveSection(items[3], up: true) }
        try check(model.draft == "# 論文\n\n## 二 方法\n\n文三\n\n## 一 **緒論**\n\n文一\n\n### 小節\n\n文二\n\n<!-- can:layout numbers=on -->\n","move a section up, the settings line stays last")
        items = model.outline
        step { model.moveSection(items[1], up: false) }
        try check(model.draft == "# 論文\n\n## 一 **緒論**\n\n文一\n\n### 小節\n\n文二\n\n## 二 方法\n\n文三\n\n<!-- can:layout numbers=on -->\n","and back down")
        items = model.outline
        step { model.changeLevel(items[2], by: -1) }
        try check(model.draft.contains("\n## 小節\n"),"promote a heading")
        try check(DemoWorkspace.wordCount(of: "# 論文 **重點**\n\nHello world，[連結](https://a.b)\n\n<!-- can:layout numbers=on -->") == 8,"word count")
        // A paragraph over two lines moves as one box; its marker goes after the last line.
        step { model.draft = "# 段落\n\n第一行文字\n第二行文字\n\n下一段\n" }
        let lines = model.slidePlan.pages[0].first(where:{ $0.text.hasPrefix("第一行") })!
        step { model.placeObject(lines,at:CGRect(x:80,y:300,width:500,height:80),document:model.document) }
        try check(model.draft.contains("\n第一行文字\n第二行文字 <!-- can:80,300,500,80 -->\n\n"),"place multi-line paragraph")
        try check(model.slidePlan.pages[0].contains(where:{ $0.placed && $0.x == 80 && $0.text.hasPrefix("第一行") }),"multi-line paragraph is placed")
        // The caret at the end of a box over two lines (as after editing it on a slide): bold takes the whole box.
        let box = model.slidePlan.pages[0].first(where:{ $0.text.hasPrefix("第一行") })!
        model.selection = NSRange(location: box.end, length: 0)
        step { model.toggleInline("**") }
        try check(model.draft.contains("**第一行文字\n第二行文字** <!-- can:80,300,500,80 -->"),"bold a multi-line box from its end")
        // Condense a slide: a paragraph kept in Word only goes to the speaker notes, and comes back.
        step { model.draft = "# 題目\n\n重點\n\n完整的論證。\n" }
        let long = model.slidePlan.fields(0).first(where:{ $0.text == "完整的論證。" })!
        step { model.keepInWord(long, true, document: model.document) }
        try check(model.draft == "# 題目\n\n重點\n\n完整的論證。 <!-- can:notes -->\n","keep a paragraph in Word only")
        try check(!model.slidePlan.fields(0).contains(where:{ $0.text == "完整的論證。" }) && model.slidePlan.notes(0).map(\.text) == ["完整的論證。"],"notes leave the slide")
        let note = model.slidePlan.notes(0)[0]
        step { model.keepInWord(note, false, document: model.document) }
        try check(model.draft == "# 題目\n\n重點\n\n完整的論證。\n" && model.slidePlan.notes(0).isEmpty,"put a note back on the slide")
        model.undo.undo()
        try check(model.draft.hasSuffix("完整的論證。 <!-- can:notes -->\n"),"undo puts it back in the notes")
        // Keynote-style placing: moving one object pins the rest of its slide, in one undo step.
        step { model.draft = "# 題\n\n甲\n\n乙\n\n丙\n" }
        let first = model.slidePlan.pages[0].first(where:{ $0.text == "甲" })!
        let restBefore = model.slidePlan.pages[0].filter { $0.text == "乙" || $0.text == "丙" }.map { CGRect(x: $0.x, y: $0.y, width: $0.width, height: $0.height) }
        step { model.placeObject(first, at: CGRect(x: 500, y: 300, width: 300, height: 60), document: model.document) }
        let rest = model.slidePlan.pages[0].filter { $0.text == "乙" || $0.text == "丙" }
        try check(rest.allSatisfy(\.placed) && rest.map { CGRect(x: $0.x, y: $0.y, width: $0.width, height: $0.height).origin } == restBefore.map(\.origin),"moving one object leaves the others in place")
        model.undo.undo()
        try check(model.draft == "# 題\n\n甲\n\n乙\n\n丙\n","one undo step restores the slide")
        // Several picked: format, nudge and delete act on all of them.
        let pair = model.slidePlan.pages[0].filter { $0.text == "乙" || $0.text == "丙" }.map(\.line)
        model.pick(page: 0, lines: pair)
        step { model.toggleInline("**") }
        // Formatting picked boxes that show the paper's words formats them in the paper (one rule).
        let boldBoxes = model.slidePlan.pages[0].filter { pair.contains($0.line) }
        try check(boldBoxes.allSatisfy { !$0.rewritten && $0.runs.allSatisfy(\.bold) } && model.draft.contains("\n**乙**")
                  && model.draft.contains("\n**丙**") && !model.draft.contains("**甲**") && !model.draft.contains("can:point"),"bold every picked object, in Word and on the slide")
        step { model.nudge(dx: 10, dy: 0) }
        let nudged = model.slidePlan.pages[0].filter { pair.contains($0.line) }
        try check(nudged.count == 2 && nudged.allSatisfy { $0.placed && $0.x == 62 },"nudge picked objects")
        model.pick(page: 0, lines: pair)
        step { model.deleteObject() }
        try check(!model.draft.contains("乙") && !model.draft.contains("丙") && model.draft.contains("甲"),"delete every picked object")
        // Condensing: a long paragraph shows one sentence; the paper never changes.
        let longText = "第一句說明研究問題的背景與重要性。第二句提出本文的主要論點與方法，並交代材料來源。第三句補充細節與限制，讓論證更完整也更清楚，最後回到結論與後續章節的安排，並列出可以繼續研究的方向。"
        step { model.draft = "# 題\n\n\(longText)\n" }
        var cpara = model.slidePlan.pages[0].first(where:{ $0.role == "body" })!
        try check(cpara.condensed && cpara.runs.map(\.text).joined() == "第一句說明研究問題的背景與重要性。" && !cpara.full.map(\.text).joined().contains("第一句") && cpara.full.map(\.text).joined().contains("第二句"),"long paragraph condensed without duplicating canvas sentence in notes")
        step { model.setPoint(cpara, .sentence(1), document: model.document) }
        cpara = model.slidePlan.pages[0].first(where:{ $0.role == "body" })!
        try check(cpara.runs.map(\.text).joined().hasPrefix("第二句") && model.draft.contains(longText + " <!-- can:point=1 -->"),"another sentence")
        step { model.editSlide(cpara, value: "我的要點", page: 0, document: model.document) }
        cpara = model.slidePlan.pages[0].first(where:{ $0.role == "body" })!
        try check(cpara.runs.map(\.text).joined() == "我的要點" && cpara.point?.own == true && model.draft.contains(longText),"own words, paper unchanged")
        step { model.placeObject(cpara, at: CGRect(x: 100, y: 200, width: 400, height: 60), document: model.document) }
        cpara = model.slidePlan.pages[0].first(where:{ $0.role == "body" })!
        try check(cpara.placed && cpara.point?.own == true && model.pointText(cpara) == "我的要點","placing keeps the choice")
        step { model.setPoint(cpara, .full, document: model.document) }
        cpara = model.slidePlan.pages[0].first(where:{ $0.role == "body" })!
        try check(!cpara.condensed && cpara.point?.off == true && cpara.placed,"whole paragraph on request")
        // Word text changed after the slide's words were written: the slide says so.
        step { model.setPoint(cpara, .auto, document: model.document) }
        cpara = model.slidePlan.pages[0].first(where:{ $0.role == "body" && !$0.only })!
        step { model.editSlide(cpara, value: "新寫法", page: 0, document: model.document) }
        step { model.draft = model.draft.replacingOccurrences(of: "第一句說明", with: "第一句改寫說明") }
        cpara = model.slidePlan.pages[0].first(where:{ $0.role == "body" && !$0.only })!
        try check(cpara.rewritten && cpara.point?.stale == true && cpara.runs.map(\.text).joined() == "新寫法","Word changed under the slide's words")
        // Slide-only text boxes and presenter's notes.
        var boxLine: Int?
        step { boxLine = model.addTextBox(page: 0, document: model.document) }
        var sbox = model.slidePlan.pages[0].first(where:{ $0.only && !$0.notes })!
        try check(sbox.line == boxLine && sbox.placed && sbox.text == "新文字" && model.slideEditRequest == sbox.line,"add a text sbox")
        step { model.editSlide(sbox, value: "只在\n投影片 -->", page: 0, document: model.document) }
        sbox = model.slidePlan.pages[0].first(where:{ $0.only && !$0.notes })!
        try check(sbox.text == "只在<br>投影片 →" && sbox.runs.map(\.text).joined() == "只在\n投影片 →","box text: a line break, never the comment's end")
        step { model.placeObject(sbox, at: CGRect(x: 600, y: 400, width: 300, height: 50), document: model.document) }
        sbox = model.slidePlan.pages[0].first(where:{ $0.only && !$0.notes })!
        try check((sbox.x, sbox.y, sbox.width) == (600, 400, 300) && sbox.text == "只在<br>投影片 →","move a text sbox")
        step { model.addPrompt(page: 0, text: "這裡停一下", document: model.document) }
        try check(model.slidePlan.notes(0).contains { $0.only && $0.text == "這裡停一下" },"presenter's note")
        step { model.noteToSlide("第二句提出本文的主要論點與方法。", page: 0, document: model.document) }
        try check(model.slidePlan.pages[0].filter { $0.only && !$0.notes }.count == 2,"sentence from the notes onto the slide")
        try check(model.slidePlan.pages.count == 1,"all on one slide")
        // Typing on a slide keeps spaces; a box fits its text and shrinks with it; notes edit the paper.
        step { model.draft = "# 題\n\n原本的一段文字。 <!-- can:100,100,400,300 -->\n\n<!-- can:note 提示 -->\n" }
        var typed = model.slidePlan.pages[0][1]
        try check(typed.height < 100,"a placed box fits its text")
        step { model.editSlide(typed, value: "新 ", page: 0, document: model.document) }
        typed = model.slidePlan.pages[0][1]
        try check(model.slideWords(typed) == "新 ","a typed space stays")
        step { model.editSlide(model.slidePlan.notes(0)[0], value: "提示 ", page: 0, document: model.document) }
        try check(model.slideWords(model.slidePlan.notes(0)[0]) == "提示 ","a space in a prompt stays")
        step { model.editPaper(typed, value: "論文改了。", document: model.document) }
        try check(model.draft.contains("論文改了。 <!-- can:point~") && model.slidePlan.pages[0][1].point?.stale == true,"notes edit the paper")
        // Speaker-notes splitting, deduplication, English sentences, and caret box split.
        let enCaption = "Figure 2. CAN CONTENT, an experimental software project investigating digital content (2026)."
        let enLong = "My early research, e.g. with Dr. Smith, was published in 2023. Studying Art and Science broadened this inquiry into technical systems.\nThe first concerns software and knowledge organisation across documents and slides."
        step { model.draft = "# Visual\n\n\(enLong)\n\n\(enCaption)\n" }
        let capBlock = model.slidePlan.pages[0].first(where: { $0.text == enCaption })!
        try check(!capBlock.condensed && capBlock.runs.map(\.text).joined() == enCaption, "Figure 2. caption is not truncated")
        let enBlock = model.slidePlan.pages[0].first(where: { $0.text == enLong })!
        let enShown = enBlock.runs.map(\.text).joined()
        let enRest = enBlock.full.map(\.text).joined()
        try check(enBlock.condensed && enShown.hasSuffix("published in 2023.") && !enRest.contains("published in 2023") && DemoWorkspace.splitSentences(enRest).count == 2, "English sentences split cleanly with no canvas/notes duplication")
        // Promote one sentence from condensed notes onto the slide: zero duplication, order preserved.
        step { model.splitSentenceToSlide(enBlock, sentence: "The first concerns software and knowledge organisation across documents and slides.", page: 0, document: model.document) }
        let fieldsAfterSplit = model.slidePlan.fields(0).map { $0.runs.map(\.text).joined() }
        let notesAfterSplit = model.slidePlan.notes(0).map { $0.runs.map(\.text).joined() }
        try check(fieldsAfterSplit.contains(where: { $0.hasSuffix("published in 2023.") })
                  && fieldsAfterSplit.contains(where: { $0.hasPrefix("The first concerns") })
                  && notesAfterSplit.count == 1 && notesAfterSplit[0].hasPrefix("Studying Art and Science")
                  && !notesAfterSplit[0].contains("The first concerns"), "split sentence from condensed notes to canvas without duplication")
        // Blank lines in editPaper split a Word-only note into separate notes.
        let wordNote = model.slidePlan.notes(0)[0]
        step { model.editPaper(wordNote, value: "Note part A.\n\nNote part B.", document: model.document) }
        try check(model.slidePlan.notes(0).map(\.text) == ["Note part A.", "Note part B."], "blank line in notes editor splits into separate notes")
        // Split multi-line paragraph by line breaks, and split box at caret into two boxes or to notes.
        step { model.draft = "# Split\n\nLine one.\nLine two.\n" }
        let twoLine = model.slidePlan.fields(0).first(where: { $0.role == "body" })!
        step { model.splitParagraph(twoLine, mode: .lines, page: 0, document: model.document) }
        try check(model.slidePlan.fields(0).filter { $0.role == "body" }.map(\.text) == ["Line one.", "Line two."], "split paragraph by line breaks")
        let boxOne = model.slidePlan.fields(0).first(where: { $0.text == "Line one." })!
        step { model.splitSlideBox(boxOne, left: "Line", right: "one.", restToNotes: true, page: 0, document: model.document) }
        try check(model.slidePlan.fields(0).contains(where: { $0.text == "Line" }) && model.slidePlan.notes(0).map(\.text) == ["one."], "split slide box at caret into canvas + notes")
        // Insert slide at any position (in order, before footer/layout) and multi-object cross-slide move.
        step { model.draft = "# 第一張\n\n甲段\n\n乙段\n\n## 第二張\n\n丙段\n\n## 第三張\n\n丁段\n\n<!-- can:layout numbers=on -->\n" }
        try check(model.slidePlan.pages.count == 3, "three initial slides")
        step { model.insertSlide(after: 0, heading: false, document: model.document) }
        try check(model.slidePlan.pages.count == 4
                  && model.slidePlan.fields(1).contains(where: { $0.only && $0.text == "新投影片" })
                  && model.slidePlan.fields(2).contains(where: { $0.text == "第二張" })
                  && model.draft.hasSuffix("<!-- can:layout numbers=on -->\n"), "insert new slide after slide 1 in order")
        step { model.insertSlide(after: -1, heading: false, document: model.document) }
        try check(model.slidePlan.pages.count == 5 && model.slidePlan.fields(0).contains(where: { $0.only && $0.text == "新投影片" }), "insert new slide before slide 1")
        let pairMove = model.slidePlan.fields(1).filter { $0.text == "甲段" || $0.text == "乙段" }
        step { model.moveObjects(pairMove, from: 1, to: 3, document: model.document) }
        try check(model.slidePlan.fields(3).contains(where: { $0.text == "甲段" })
                  && model.slidePlan.fields(3).contains(where: { $0.text == "乙段" })
                  && !model.slidePlan.fields(1).contains(where: { $0.text == "甲段" || $0.text == "乙段" }), "move multiple objects across non-adjacent slides")
        let toNew = model.slidePlan.fields(3).filter { $0.text == "乙段" }
        step { model.moveObjectsToNewSlide(toNew, from: 3, document: model.document) }
        try check(model.slidePlan.pages.count == 6 && model.slidePlan.fields(4).map(\.text) == ["乙段"], "move object to a new slide right after")
        // Continuous canvas drop: dropped object lands at its exact drop coordinate while existing
        // automatic objects on the destination slide stay pinned without overlap.
        step { model.draft = "# 第一張\n\n移動塊 <!-- can:52,44,400,50 -->\n\n## 第二張\n\n既有第一行\n" }
        let movingBlock = model.slidePlan.fields(0).first(where: { $0.text == "移動塊" })!
        let dropRect = CGRect(x: 200, y: 320, width: 400, height: 50)
        step { model.moveObjects([movingBlock], from: 0, to: 1, placements: [movingBlock.line: dropRect], document: model.document) }
        let landed = model.slidePlan.fields(1).first(where: { $0.text == "移動塊" })!
        let stayed = model.slidePlan.fields(1).first(where: { $0.text == "既有第一行" })!
        try check(landed.placed && Int(landed.x) == 200 && Int(landed.y) == 320 && stayed.placed && Int(stayed.y) < 300,
                  "canvas drag drop lands at exact coordinates without overlapping destination text")
        // An old theme line is no longer read: the slides take colours from the text and shapes.
        step { model.draft = "# 題\n\n文\n\n<!-- can:theme bg=173B31 ink=EEF3EF title=F3D27A head=serif font=sans -->\n" }
        try check(model.slidePlan.look == .plain && model.slidePlan.pages.joined().count == 2,"old theme ignored")
        // Shapes: added where nothing is, recoloured, layered, moved; a background per slide.
        step { model.draft = "# 題\n\n文\n" }
        step { model.addShape(page: 0, ellipse: false, document: model.document) }
        var shapes = model.slidePlan.pages[0].filter { $0.shape != nil }
        try check(shapes.count == 1 && model.pickedObject?.line == shapes[0].line && shapes[0].layer == 1,"shape added and picked")
        try check(!model.slidePlan.pages[0].filter { $0.shape == nil }.contains { model.fittedRect($0).intersects(model.fittedRect(shapes[0])) },"new shape off the text")
        step { model.setShapes(shapes, document: model.document) { $0.fill = 0x5473FA; $0.ellipse = true } }
        step { model.addShape(page: 0, ellipse: false, fill: 0xFF3D8F, document: model.document) }
        shapes = model.slidePlan.pages[0].filter { $0.shape != nil }
        try check(shapes.count == 2 && shapes[0].shape == SlideShape(fill: 0x5473FA, ellipse: true) && model.draft.contains(",5473FA,ellipse -->"),"shape recoloured")
        let top = shapes[1]
        try check(model.canShiftLayer(top, by: -1, page: 0) && !model.canShiftLayer(top, by: 1, page: 0),"layer bounds")
        step { model.shiftLayer(top, by: -1, page: 0, document: model.document) }
        shapes = model.slidePlan.pages[0].filter { $0.shape != nil }
        try check(shapes[0].shape?.fill == 0xFF3D8F && model.pickedObject?.line == shapes[0].line,"shape moved one layer down")
        step { model.setShapes([shapes[0]], document: model.document) { $0.front = true } }
        try check(model.slidePlan.pages[0].first { $0.shape?.fill == 0xFF3D8F }?.layer == 3,"shape over the text")
        let oval = model.slidePlan.pages[0].first { $0.shape?.fill == 0x5473FA }!
        step { model.placeObjects([(oval, CGRect(x: 30, y: 300, width: 120, height: 80))], document: model.document) }
        try check(model.draft.contains("<!-- can:shape 30,300,120,80,5473FA,ellipse -->"),"shape moved and resized")
        step { model.setBackground(page: 0, fill: 0xFAE040, document: model.document) }
        try check(model.slidePlan.pages[0].contains { $0.background && $0.shape?.fill == 0xFAE040 && $0.layer == 0 },"slide background")
        step { model.setBackground(page: 0, fill: 0x121214, document: model.document) }
        try check(model.slidePlan.pages[0].filter(\.background).count == 1 && model.draft.contains("0,0,960,540,121214"),"background recoloured")
        step { model.setBackground(page: 0, fill: nil, document: model.document) }
        try check(!model.slidePlan.pages[0].contains(where: \.background) && model.slidePlan.pages[0].filter { $0.shape != nil }.count == 2,"background removed")
        // Text boxes land where nothing is.
        step { model.draft = "# 題\n\n文\n" }
        for _ in 0..<3 { step { model.addTextBox(page: 0, edit: false, document: model.document) } }
        let boxes = model.slidePlan.pages[0].map { model.fittedRect($0) }
        try check(boxes.count == 5 && !boxes.enumerated().contains { i, a in boxes.enumerated().contains { j, b in i < j && a.intersects(b) } },"new boxes never overlap")
        // Words in their own size, in Word and on the slide.
        step { model.draft = "# 題\n\n大字與小字\n"; model.selection = NSRange(location: 5, length: 2) }
        step { model.setFontSize(28) }
        try check(model.draft.contains(#"<span style="font-size:28pt">大字</span>"#) && model.slidePlan.pages[0][1].spans.first?.size == 28,"own font size")
        try check(model.pickedFontSize == 28 && model.slidePlan.pages[0][1].marks.contains { $0.style.size == 28 },"size of the selection")
        step { model.stepFontSize(1) }
        try check(model.draft.contains(#"<span style="font-size:32pt">大字</span>"#) && !model.draft.contains("28pt"),"one size larger replaces it")
        step { model.setFontSize(nil) }
        try check(model.draft == "# 題\n\n大字與小字\n","paragraph size again")
        // Slide-side font sizing stays slide-only (`can:size=N`), never distorts Word 12pt text or spawns notes.
        step { model.draft = "# 題\n\n本研究將日常軟件視為一種具有歷史性與制度性的數字基礎設施。\n\n<span style=\"font-size:18pt\">研究旨在理解日常數字基礎設施的形成條件與影響。</span>\n" }
        let slideBoxA = model.slidePlan.pages[0][1]
        let slideBoxB = model.slidePlan.pages[0][2]
        model.pick(page: 0, lines: [slideBoxA.line])
        step { model.setFontSize(24) }
        try check(model.draft.contains("<!-- can:size=24 -->") && !model.draft.contains("<span style=\"font-size:24pt\">")
                  && !model.draft.contains("can:point") && model.slidePlan.pages[0][1].size == 24
                  && model.slidePlan.pages[0][1].full.isEmpty && model.pickedFontSize == 24, "slide font size stays slide-only")
        model.pick(page: 0, lines: [slideBoxB.line])
        step { model.setFontSize(24) }
        try check(model.slidePlan.pages[0][2].size == 24 && model.slidePlan.pages[0][2].runs.allSatisfy { $0.size == nil }
                  && model.pickedFontSize == 24, "slide font size overrides uniform Word size consistently")
        step { model.placeObject(model.slidePlan.pages[0][1], at: CGRect(x: 40, y: 120, width: 860, height: 60), document: model.document) }
        try check(model.slidePlan.pages[0][1].size == 24 && model.draft.contains("<!-- can:size=24 -->"), "moving preserves slide font size")
        // Minor slide wording tweak does not duplicate the full paragraph into speaker notes.
        step { model.editSlide(model.slidePlan.pages[0][1], value: "本內容將日常軟件視為一種具有歷史性與制度性的數字基礎設施。", page: 0, document: model.document) }
        try check(model.slidePlan.pages[0][1].rewritten && model.slidePlan.pages[0][1].full.isEmpty, "minor slide wording tweak does not duplicate into notes")
        model.pick(page: 0, line: nil, extend: false)
        // A typeface and a highlight of their own; the yellow mark is replaced, not nested.
        step { model.draft = "# 題\n\n大字與小字\n"; model.selection = NSRange(location: 5, length: 2); model.setFont("Songti TC") }
        try check(model.draft.contains(#"<span style="font-family:Songti TC">大字</span>"#) && model.slidePlan.pages[0][1].spans.first?.font == "Songti TC","own typeface")
        step { model.setFont(nil) }
        step { model.selection = NSRange(location: 7, length: 1); model.toggleWrap("<mark>", "</mark>") }
        step { model.setHighlight("8CC7FF") }
        try check(model.draft.contains(#"<span style="background-color:#8CC7FF">與</span>"#) && !model.draft.contains("<mark>")
                  && model.slidePlan.pages[0][1].spans.contains { $0.highlight == 0x8CC7FF },"highlight colour replaces the mark")
        step { model.setHighlight(nil) }
        try check(model.draft == "# 題\n\n大字與小字\n","highlight removed")
        // One rule for format: a box that shows the paper's words is formatted in the paper.
        step { model.draft = "# 題\n\n**大**字與小字\n" }
        var fbox = model.slidePlan.pages[0][1]
        model.pick(page: 0, lines: [fbox.line])
        step { model.setColor("A24930") }
        try check(model.draft.contains(#"<span style="color:#A24930">"#) && !model.draft.contains("can:point")
                  && model.slidePlan.pages[0][1].runs.allSatisfy { $0.color == 0xA24930 } && !model.slidePlan.pages[0][1].rewritten,"slide colour goes to Word")
        step { model.setColor(nil) }
        try check(model.draft == "# 題\n\n**大**字與小字\n","and comes off in Word")
        fbox = model.slidePlan.pages[0][1]
        let some = DemoWorkspace.sourceRange(fbox, NSRange(location: 0, length: 2), plain: "大字與小字")
        try check(some.map { (model.draft as NSString).substring(with: $0) } == "大**字","picked words found in the Markdown")
        model.editSlide(fbox, value: "<span style=\"color:#A24930\">大字與小字</span>", plain: "大字與小字", page: 0, document: model.document)
        try check(model.draft == "# 題\n\n**大**字與小字\n","a format-only save from the box does not split the slide off")
        // Words of the slide's own keep their format on the slide.
        step { model.setPoint(fbox, .own("自己的話"), document: model.document) }
        model.pick(page: 0, lines: [model.slidePlan.pages[0][1].line])
        step { model.setColor("466890") }
        try check(model.draft.hasPrefix("# 題\n\n**大**字與小字") && model.slidePlan.pages[0][1].runs.contains { $0.color == 0x466890 },"own words keep the format on the slide")
        model.pick(page: 0, lines: [])
        step { model.draft = "# 題\n\n大字與小字\n" }
        // New objects on a slide of several: no slide appears or vanishes.
        step { model.draft = "# 一\n\n甲 <!-- can:notes -->\n\n## 二\n\n乙\n\n## 三\n\n丙\n" }
        for kind in ShapeKind.allCases { step { model.addShape(page: 0, kind: kind, document: model.document) } }
        step { model.addTextBox(page: 1, edit: false, document: model.document) }
        step { model.setBackground(page: 2, fill: 0xF4F3F0, document: model.document) }
        try check(model.slidePlan.pages.count == 3 && model.slidePlan.pages[0].filter { $0.shape != nil }.count == 5
                  && !model.draft.contains("can:page") && model.slidePlan.pages[2].contains(where: \.background),"objects stay on their slide")
        // Shapes of every kind; a straight line stays one point thick when moved.
        step { model.draft = "# 題\n\n文\n" }
        for kind in ShapeKind.allCases { step { model.addShape(page: 0, kind: kind, document: model.document) } }
        try check(model.draft.contains(",round -->") && model.draft.contains(",line -->") && model.draft.contains(",arrow -->"),"shape kinds")
        let arrowBox = model.slidePlan.pages[0].first { $0.shape?.arrow == true }!
        try check(arrowBox.height == 1 && model.drawnRect(arrowBox).height == DemoWorkspace.lineRoom,"a line drawn with room to pick it")
        step { model.placeObjects([(arrowBox, model.drawnRect(arrowBox).offsetBy(dx: 10, dy: 20))], document: model.document) }
        let movedArrow = model.slidePlan.pages[0].first { $0.shape?.arrow == true }!
        try check(movedArrow.height == 1 && movedArrow.y == arrowBox.y + 20,"a moved line stays straight")
        step { model.setShapes([movedArrow], document: model.document) { $0.back = true; $0.weight = 6; $0.alpha = 40 } }
        try check(model.draft.contains(",arrow,back,weight=6,alpha=40 -->"),"arrow back, weight, opacity")
        let roundBox = model.slidePlan.pages[0].first { $0.shape?.round == true }!
        step { model.setShapes([roundBox], document: model.document) { $0.stroke = 0x121214; $0.weight = 2 } }
        try check(model.slidePlan.pages[0].contains { $0.shape?.stroke == 0x121214 && $0.shape?.weight == 2 },"border")
        // Lining up picked objects with each other, and spreading them.
        step { model.draft = "# 題\n\n<!-- can:only 100,100,200,50 甲 -->\n\n<!-- can:only 300,200,100,50 乙 -->\n\n<!-- can:only 600,300,150,50 丙 -->\n" }
        model.pick(page: 0, lines: model.slidePlan.pages[0].filter(\.only).map(\.line))
        step { model.arrangePicked(.left) }
        let lined = model.slidePlan.pages[0].filter(\.only)
        try check(lined.count == 3 && lined.allSatisfy { $0.x == 100 } && model.pickedBlocks.count == 3,"align left, still picked")
        step { model.arrangePicked(.bottom) }
        let bottoms = model.slidePlan.pages[0].filter(\.only).map { model.drawnRect($0).maxY }
        try check(Set(bottoms.map { Int($0.rounded()) }).count == 1,"align bottom")
        step { model.draft = "# 題\n\n<!-- can:only 100,100,200,50 甲 -->\n\n<!-- can:only 330,200,100,50 乙 -->\n\n<!-- can:only 600,300,150,50 丙 -->\n" }
        model.pick(page: 0, lines: model.slidePlan.pages[0].filter(\.only).map(\.line))
        step { model.arrangePicked(.spreadX) }
        let spread = model.slidePlan.pages[0].filter(\.only).map(model.drawnRect).sorted { $0.minX < $1.minX }
        try check(abs((spread[1].minX - spread[0].maxX) - (spread[2].minX - spread[1].maxX)) < 1.5,"spread evenly")
        model.pick(page: 0, lines: [])
        // Whole slides: move, copy, remove; Word follows.
        step { model.draft = "# 一\n\n甲\n\n## 二\n\n乙\n\n<!-- can:page -->\n\n丙\n\n<!-- can:layout numbers=on -->\n" }
        try check(model.slidePlan.pages.count == 3,"three slides")
        step { _ = model.moveSlide(2, to: 0) }
        try check(model.draft == "丙\n\n# 一\n\n甲\n\n## 二\n\n乙\n\n<!-- can:layout numbers=on -->\n" && model.activeSlide == 0,"move the last slide first")
        step { _ = model.moveSlide(0, to: 2) }
        try check(model.slidePlan.pages.count == 3 && model.slidePlan.pages[2].contains { $0.text == "丙" } && model.draft.contains("乙\n\n<!-- can:page -->\n\n丙"),"and back last, with a break")
        step { _ = model.duplicateSlide(1) }
        try check(model.slidePlan.pages.count == 4 && model.draft.components(separatedBy: "## 二").count == 3 && model.activeSlide == 2,"copy a slide")
        step { _ = model.deleteSlide(2) }
        try check(model.slidePlan.pages.count == 3 && model.draft.components(separatedBy: "## 二").count == 2,"remove a slide")
        model.undo.undo()
        try check(model.slidePlan.pages.count == 4,"one undo brings it back")
        model.goToSlide(3)
        try check(model.activeSlide == 3,"go to a slide")
        // Playing: keys move through the slides; the notes are there.
        let show = ShowState(page: 0, count: 3)
        var ended = false
        show.onEnd = { ended = true }
        show.next(); show.next(); show.next()
        try check(show.page == 2 && ended,"play to the end")
        show.previous()
        try check(show.page == 1,"back one")
        step { model.draft = "# 題\n\n只在 Word 的話 <!-- can:notes -->\n\n<!-- can:note 記得停一下 -->\n" }
        model.showSlidesNow()
        try check(speakerNotes(model, page: 0) == ["只在 Word 的話", "記得停一下"],"speaker notes for the presenter")
        step { model.draft = "# 題\n\n大字與小字\n" }
        // A page break: Word starts a new page, the slides a new slide.
        step { model.selection = NSRange(location: 6, length: 0); model.insertPageBreak(); model.draft += "後文\n" }
        try check(model.draft.contains("大字與小字\n\n::pagebreak\n\n") && model.slidePlan.pages.count == 2,"page break")
        // While typing the plan is made on another thread; asking for it before then makes it at once.
        var heard = 0
        model.planned = { heard += 1 }
        model.undo.beginUndoGrouping(); model.typing = true; model.draft += "\n打字中\n"; model.typing = false; model.undo.endUndoGrouping()
        try check(!model.planReady && model.slidePlan.pages.joined().contains { $0.text == "打字中" } && model.planReady,"a plan asked for while typing")
        model.undo.beginUndoGrouping(); model.typing = true; model.draft += "\n再打\n"; model.typing = false; model.undo.endUndoGrouping()
        for _ in 0..<100 where !model.planReady { try await Task.sleep(for: .milliseconds(10)) }
        try check(model.planReady && heard == 1 && model.slidePlan.pages.joined().contains { $0.text == "再打" },"a plan made in the background")
        model.planned = nil
        step { model.draft = model.draft.replacingOccurrences(of: "\n打字中\n\n再打\n", with: "") }
        // Themes: a theme file reads back as the user's own; a broken one is refused; presets stay.
do {
    let store = ThemeStore.shared
    let mine = ThemeStore.data(.neon).flatMap { store.read($0) }
    try check(mine != nil, "theme file reads back")
    if let mine {
        try check(mine.id != Theme.neon.id && mine.word == Theme.neon.word && !store.isPreset(mine) && store.theme.id == mine.id, "imported theme")
        var bad = mine; bad.ink = "zz"
        try check(store.read(ThemeStore.data(bad)!) == nil, "a broken theme is refused")
        store.delete(mine)
        try check(store.theme.id == Theme.print.id && !store.all.contains { $0.id == mine.id } && Theme.presets.count == 4, "theme delete")
    }
}

// Header, footer and page numbers: hidden lines Word, the page view and the PDF read.
        step { model.setPageWords("header", "我的論文"); model.setPageWords("footer", "學校") }
        step { model.setLayout("numbers", "right"); model.setLayout("numstyle", "page"); model.setLayout("numstart", "3") }
        try check(model.pageWords("header") == "我的論文" && model.draft.contains("<!-- can:header 我的論文 -->")
                  && model.draft.contains("<!-- can:footer 學校 -->") && model.slidePlan.pages.count == 2
                  && !model.slidePlan.pages.joined().contains { $0.text.contains("我的論文") },"header and footer stay off the slides")
        step { model.draft += "\n<!-- can:only 500,100,300,60 只在投影片 -->\n" }
        let pdfData = PaperPrint.pdf(model)
        if let out = ProcessInfo.processInfo.environment["CAN_PDF_OUT"] { try? pdfData?.write(to: URL(fileURLWithPath: out)) }
        let pdfText = pdfData.flatMap { PDFDocument(data: $0) }
        try check(pdfText?.pageCount == 2,"a PDF page for each page (\(pdfText?.pageCount ?? -1))")
        let pageOne = pdfText?.page(at: 0)?.string ?? ""
        let pageTwo = pdfText?.page(at: 1)?.string ?? ""
        try check(pageOne.contains("與") && pageOne.contains("我的論文") && pageOne.contains("學校") && pageOne.contains("第 3 頁")
                  && pageTwo.contains("後") && pageTwo.contains("第 4 頁") && !pageOne.contains("pagebreak")
                  && !(pageOne + pageTwo).contains("只在投影片") && !(pageOne + pageTwo).contains("can:"),"the PDF has the paper only: \(pageOne) | \(pageTwo)")
        let mediaBox = pdfText?.page(at: 0)?.bounds(for: .mediaBox) ?? .zero
        try check(abs(mediaBox.width - 595.3) < 1 && abs(mediaBox.height - 841.9) < 1,"A4 PDF pages (\(mediaBox))")
        step { model.setPageWords("header", nil); model.setPageWords("footer", ""); model.setLayout("numbers", nil); model.setLayout("numstyle", nil); model.setLayout("numstart", nil) }
        try check(!model.draft.contains("can:header") && !model.draft.contains("can:footer") && !model.draft.contains("can:layout"),"remove header, footer and numbers")
        // Citations: APA entries make their citations; the list sits under 參考文獻, in order.
        try check(DemoWorkspace.citation("王小明、李大華（2020）。研究。出版社。") == "（王小明、李大華，2020）"
                  && DemoWorkspace.citation("Smith, J., Lee, K., & Chen, M. (2019). T. J.") == "(Smith et al., 2019)"
                  && DemoWorkspace.citation("Smith, J., & Lee, K. (2020, May). T.") == "(Smith & Lee, 2020)"
                  && DemoWorkspace.citation("World Health Organization. (2021). R.") == "(World Health Organization, 2021)","citations from APA entries")
        step { model.draft = "# 題\n\n正文\n\n[^1]: 註\n\n<!-- can:layout numbers=on -->\n"; model.selection = NSRange(location: 7, length: 0) }
        var cited = ""
        step {
            cited = model.addReference(DemoWorkspace.NewSource(authors: "李大華", year: "2018", title: "方法", source: "出版社")) ?? ""
            model.addReference(DemoWorkspace.NewSource(authors: "Smith, J.; Lee, K.", year: "2020", title: "Title", source: "Journal, 1(2), 3–4"))
            model.addReference(DemoWorkspace.NewSource(authors: "王小明", year: "2019", title: "研究", source: "期刊"))
        }
        step { model.selection = NSRange(location: 7, length: 0); model.cite(cited) }
        try check(cited == "（李大華，2018）" && model.draft.hasPrefix("# 題\n\n正文（李大華，2018）\n\n## 參考文獻\n\n")
                  && model.references().map(\.citation) == ["（王小明，2019）", "（李大華，2018）", "(Smith & Lee, 2020)"]
                  && model.draft.contains("Smith, J., & Lee, K. (2020). Title. Journal, 1(2), 3–4.")
                  && model.draft.contains("<!-- can:p left=480;hang=480 -->\n王小明（2019）。研究。期刊。")
                  && model.draft.hasSuffix("\n\n[^1]: 註\n\n<!-- can:layout numbers=on -->\n"),"add sources in order: \(model.draft)")
        // Cross-references: they read as the caption's number, in the slides, Word and the PDF.
        step { model.draft = "# 題\n\n圖：架構\n\n圖：研究流程\n\n表：樣本\n\n如下\n"; model.selection = NSRange(location: model.draft.utf16.count - 1, length: 0) }
        try check(model.captionTargets().map { "\($0.label)\($0.number)\($0.words)" } == ["圖1架構", "圖2研究流程", "表1樣本"],"caption targets")
        step { model.insertCrossReference("圖", "研究流程") }
        try check(model.draft.hasSuffix("如下[[圖：研究流程]]\n") && model.slidePlan.pages.joined().contains { $0.runs.map(\.text).joined() == "如下圖 2" },"cross-reference on the slide")
        let refPDF = PaperPrint.pdf(model).flatMap { PDFDocument(data: $0) }?.string ?? ""
        try check(refPDF.contains("2") && !refPDF.contains("[[") && !refPDF.contains("研究流程]]"),"cross-reference in the PDF: \(refPDF)")
        // Alignment on the slide only: the paper's text and its own alignment stay.
        step { model.draft = "# 題\n\n文字\n\n<!-- can:only 500,100,300,60 框 -->\n" }
        let alignBoxes = model.slidePlan.pages[0].filter { $0.text == "文字" || $0.text == "框" }
        step { model.setSlideAlign(alignBoxes, "center", document: model.document) }
        let centred = model.slidePlan.pages[0].filter { $0.text == "文字" || $0.text == "框" }
        try check(centred.count == 2 && centred.allSatisfy { $0.align == "center" } && model.draft.hasPrefix("# 題\n\n文字 <!-- can:align=center -->")
                  && model.draft.contains(",center 框 -->"),"centre on the slide only")
        step { model.placeObjects([(centred[0], CGRect(x: 40, y: 200, width: 400, height: 60))], document: model.document) }
        try check(model.slidePlan.pages[0].first { $0.text == "文字" }?.align == "center","moving keeps the alignment")
        step { model.setSlideAlign(model.slidePlan.pages[0].filter { $0.text == "文字" || $0.text == "框" }, "left", document: model.document) }
        try check(!model.draft.contains("can:align") && model.draft.contains("can:only 500,100,300,38 框"),"left again removes the mark")
        // The slide editor: part of the words in bold, saved back as Markdown.
        let editorView = SlideTextView()
        let plainRun = SlideSpan(text: "一粗二")
        editorView.textStorage?.setAttributedString(NSAttributedString(string: plainRun.text, attributes: slideAttributes(plainRun, size: 20, heading: false, look: .plain, align: .natural)))
        editorView.setSelectedRange(NSRange(location: 1, length: 1))
        editorView.apply(.bold)
        editorView.setSelectedRange(NSRange(location: 2, length: 1))
        editorView.apply(.underline)
        try check(SlideSpan.markup(editorView.runs) == "一**粗**<u>二</u>","bold and underline part of a slide box")
        editorView.setSelectedRange(NSRange(location: 1, length: 1))
        editorView.apply(.bold)
        try check(SlideSpan.markup(editorView.runs) == "一粗<u>二</u>","bold again takes it off")
        try check(SlideSpan.markup([SlideSpan(text: "上\n下")]) == "上\n下","lines stay lines")
        // Splitting on a placed slide must keep split paragraphs stacked below the title (never jump to y=44),
        // and moving one of the split pieces must keep every piece at its intended coordinates.
        step {
            model.draft = "## 摘要 <!-- can:52,44,856,50 -->\n\n第一句探討既有的媒介分類如何轉化為規則。第二句討論數位辦公環境作為第一個研究對象。 <!-- can:52,160,856,80 -->\n"
        }
        let placedSplitTarget = model.slidePlan.pages[0].first { $0.role == "body" }!
        step { model.splitParagraph(placedSplitTarget, mode: .sentences, page: 0, document: model.document) }
        let splitBodies = model.slidePlan.pages[0].filter { $0.role == "body" }
        try check(splitBodies.count == 2 && splitBodies.allSatisfy(\.placed)
                  && splitBodies[0].y >= 150 && splitBodies[1].y > splitBodies[0].y,
                  "split paragraphs on a placed slide stay stacked instead of jumping to y=44: \(splitBodies.map { ($0.y, $0.placed) })")
        let moveSecond = splitBodies[1]
        let movedTargetRect = CGRect(x: 90, y: 310, width: min(600, moveSecond.width), height: 48)
        step { model.placeObjects([(moveSecond, movedTargetRect)], document: model.document) }
        let afterSplitMove = model.slidePlan.pages[0].filter { $0.role == "body" }
        try check(afterSplitMove.count == 2 && afterSplitMove[0].y >= 150
                  && abs(afterSplitMove[1].x - 90) <= 2 && abs(afterSplitMove[1].y - 310) <= 2,
                  "moving a split paragraph keeps it at target coordinates without jumping to top: \(afterSplitMove.map { ($0.x, $0.y) })")
        // Current slide tracks the viewed slide when scrolling Slides independently of Word caret.
        step { model.draft = "# P1\n\nA\n\n## P2\n\nB\n\n## P3\n\nC\n\n## P4\n\nD\n\n## P5\n\nE\n"; model.selection = NSRange(location: 14, length: 0) }
        try check(model.activeSlide == 1 && model.currentSlide == 1,"Word caret starts on slide 2")
        model.viewedSlide = 4
        try check(model.activeSlide == 1 && model.currentSlide == 4,"viewedSlide overrides currentSlide to slide 5 without moving Word caret")
        step { model.insertSlide(after: model.currentSlide, heading: false, document: model.document) }
        try check(model.slidePlan.pages.count == 6 && model.currentSlide == 5
                  && model.slidePlan.pages[4].first?.text == "P5" && model.slidePlan.pages[5].first?.only == true,
                  "inserting after viewed slide 5 adds slide 6 right after P5: count=\(model.slidePlan.pages.count) current=\(model.currentSlide)")
        // Per-slide own-notes mode: hides all Word-derived notes on that slide only, keeps custom prompts and Word text, survives slide reorder, and toggles back.
        let ownLong = "第一句說明研究背景與動機，並交代基本脈絡與歷史條件。第二句補充方法論與案例分析，讓後續論證有具體的參照基礎，並延伸討論數位媒介與知識分類之間的制度關係與實踐差異。"
        step { model.draft = "# 第一頁\n\n\(ownLong)\n\n只在文稿的一段 <!-- can:notes -->\n\n## 第二頁\n\n\(ownLong)\n" }
        try check(!model.slides.ownNotes(0) && model.slides.hasWordNotes(0) && NoteLine.lines(model, 0).count == 2,"word-derived notes show before own-notes mode")
        step { model.setOwnNotes(0, true, document: model.document) }
        try check(model.slides.ownNotes(0) && !model.slides.ownNotes(1)
                  && NoteLine.lines(model, 0).isEmpty && speakerNotes(model, page: 0).isEmpty
                  && !NoteLine.lines(model, 1).isEmpty && model.draft.contains("只在文稿的一段"),
                  "own-notes hides Word-derived notes on page 0 only without deleting Word text")
        step { model.addPrompt(page: 0, text: "自己寫的講稿第一行\n第二行", document: model.document) }
        try check(NoteLine.lines(model, 0).map(\.text) == ["自己寫的講稿第一行\n第二行"]
                  && speakerNotes(model, page: 0) == ["自己寫的講稿第一行\n第二行"],
                  "custom prompt shows cleanly in own-notes mode with line breaks")
        var reordered = false
        step { reordered = model.moveSlide(0, to: 1) }
        try check(reordered && !model.slides.ownNotes(0) && model.slides.ownNotes(1),
                  "own-notes flag moves with its slide when reordering")
        step { model.setOwnNotes(1, false, document: model.document) }
        try check(!model.slides.ownNotes(1) && NoteLine.lines(model, 1).count == 3,
                  "restoring Word notes brings back Word-derived notes alongside custom prompt")
        // Paper files: .cantent packages with content.md, assets/ and history/.
        let home = FileManager.default.temporaryDirectory.appendingPathComponent("cantent-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: home) }
        let src = home.appendingPathComponent("src", isDirectory: true)
        try FileManager.default.createDirectory(at: src.appendingPathComponent("assets"), withIntermediateDirectories: true)
        let dot = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 2, pixelsHigh: 2, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
                                   isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        try dot.representation(using: .png, properties: [:])!.write(to: src.appendingPathComponent("assets/a.png"))
        let paperText = "# 題目\n\n![圖](assets/a.png)\n"
        try paperText.write(to: src.appendingPathComponent("paper.md"), atomically: true, encoding: .utf8)
        let pkg = home.appendingPathComponent("論文.cantent")
        try Cantent.create(at: pkg, from: src.appendingPathComponent("paper.md"))
        let md = { try String(contentsOf: Cantent.markdown(pkg), encoding: .utf8) }
        try check(Cantent.isPackage(pkg) && (try md()) == paperText
                  && FileManager.default.fileExists(atPath: pkg.appendingPathComponent("assets/a.png").path),"a paper file holds content.md and its pictures")
        let paper = DemoWorkspace(engine: ContentEngine(workspace: home.appendingPathComponent("unused")), files: true)
        await paper.openPackage(pkg, asking: false)
        try check(paper.package?.path == pkg.path && paper.draft == paperText && !paper.dirty,"open a paper file")
        paper.undo.beginUndoGrouping(); paper.draft += "\n新的一段\n"; paper.undo.endUndoGrouping()
        try check(await paper.save(),"save in a paper file")
        try check((try md()) == paperText + "\n新的一段\n","saving writes content.md")
        // Written outside the app: the next open keeps it as an unsaved draft.
        try "# 外面改的\n".write(to: Cantent.markdown(pkg), atomically: true, encoding: .utf8)
        let outside = DemoWorkspace(engine: ContentEngine(workspace: home.appendingPathComponent("unused2")), files: true)
        await outside.openPackage(pkg, asking: false)
        try check(outside.draft == "# 外面改的\n" && outside.dirty && outside.snapshot?.text == paperText + "\n新的一段\n","an edit made outside is loaded as a draft")
        outside.undo.beginUndoGrouping(); outside.draft = outside.snapshot!.text; outside.undo.endUndoGrouping()
        await outside.renamePackage("改名")
        let renamed = home.appendingPathComponent("改名.cantent")
        try check(outside.package?.path == renamed.path && Cantent.isPackage(renamed) && !FileManager.default.fileExists(atPath: pkg.path)
                  && outside.draft == paperText + "\n新的一段\n" && !outside.dirty,"rename a paper file")
        // The outside edit was discarded: content.md shows the paper again.
        try check((try String(contentsOf: Cantent.markdown(renamed), encoding: .utf8)) == paperText + "\n新的一段\n","a discarded outside edit is not offered again")
        // The old shared workspace: each paper becomes a file; empty ones are left out.
        let oldEngine = ContentEngine(workspace: home.appendingPathComponent("old", isDirectory: true))
        try oldEngine.createWorkspace()
        try oldEngine.importText("# 甲文\n\n內容\n", branch: "main")
        try oldEngine.blank(branch: "empty")
        try oldEngine.importText("乙\n", branch: "b")
        let moved = try Cantent.migrate(oldEngine, names: ["b": "乙的名字"], last: "b", into: home.appendingPathComponent("moved"))
        try check(moved.map(\.lastPathComponent) == ["乙的名字.cantent", "甲文.cantent"]
                  && (try String(contentsOf: Cantent.markdown(moved[1]), encoding: .utf8)) == "# 甲文\n\n內容\n","move the old workspace into files")
        print("OK · dual editing, Unicode, CRLF, list, stale document, multi-image flow, free image and text placement, moving between slides, bold, italic, numbering, style sizes, several pictures per slide, automatic rebuild, save, reopen, DOCX, PPTX readback, new slide, Word marks, headings 3–6, tables, page breaks, multi-line paragraphs, strikethrough, underline, scripts, colour, links, Word view marks, undo across views, object copy, paste and delete, footnotes, quotes, contents, captions, tables, paragraph and page settings, highlight, clear formatting, outline, multi-line sbox placement and formatting, speaker notes, pinned slides, multiple selection, condensing, slide-only text")
    }
}
