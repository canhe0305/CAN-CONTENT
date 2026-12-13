import Foundation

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
        try check(model.draft == "# 森林🌳","new title")
        model.editSlide(model.slidePlan.fields(0)[1],value:"邊界",page:0,document:id)
        try check(model.draft == "# 森林🌳\n邊界","new body")
        model.draft += "\n\n## 夜間\n\n- 設施\n"
        let list = model.slidePlan.pages[1][1]
        model.editSlide(list,value:"路燈",page:1,document:id)
        try check(model.draft == "# 森林🌳\n邊界\n\n## 夜間\n\n- 路燈\n" && model.activeSlide == 1,"reverse")
        model.editSlide(list,value:"錯誤",page:1,document:UUID())
        try check(!model.draft.contains("錯誤"),"old document")
        model.formatParagraph("- ")
        try check(model.slidePlan.pages[1][1].role == "body","list toggle")
        let png = URL(fileURLWithPath:"docs/spec-v0.3/reference-v0.1/example/assets/work.png")
        model.insertImages([png,png])
        try check(model.slidePlan.pages.count == 3 && model.slidePlan.pages[1].last?.role == "image","flow")
        // Free placement: drag a picture to a new rectangle, then store and reopen it.
        let picture = model.slidePlan.pages[1].last!
        model.placeImage(picture,at:CGRect(x:610.4,y:-15,width:300,height:200),document:id)
        let placed = model.slidePlan.pages[1].last!
        try check(placed.placed && (placed.x,placed.y,placed.width,placed.height) == (610,-15,300,200),"place image")
        try check(model.slidePlan.pages[1].first(where:{ $0.role == "list" || $0.role == "body" })?.width == 856,"text ignores placed image")
        model.placeImage(placed,at:CGRect(x:5000,y:5000,width:300,height:200),document:id)
        let clamped = model.slidePlan.pages[1].last!
        try check(clamped.x == 936 && clamped.y == 516,"keep a corner on the slide")
        model.placeImage(clamped,at:CGRect(x:600,y:40,width:300,height:200),document:UUID())
        try check(model.slidePlan.pages[1].last!.x == 936,"stale document cannot move")
        let original = model.draft
        try check(await model.save(),"save")
        let saved = model.snapshot!.revision.id
        let out = folder.appendingPathComponent("test.pptx")
        try engine.exportSlides(revision:saved,to:out,rebuild:false)
        try engine.exportDOCX(revision:saved,to:folder.appendingPathComponent("test.docx"))
        try engine.importFile(out,branch:"roundtrip")
        let read = try engine.inspect(branch:"roundtrip").snapshot.text
        try check(read.contains("路燈") && read.contains("森林🌳") && SlidePlan.read(read).pages.count == 3,"pptx roundtrip")
        try check(read.contains("\"can:936,516,300,200\")") && SlidePlan.read(read).pages[1].last!.placed,"placed image roundtrip")
        let copy = DemoWorkspace(engine:engine)
        await copy.start()
        try check(copy.draft == original && copy.slidePlan.pages.count == 3,"reopen")
        model.draft = "# 🌳\r\n\r\n- 初稿"
        model.editSlide(model.slidePlan.pages[0][1],value:"修改",page:0,document:model.document)
        try check(model.draft == "# 🌳\r\n\r\n- 修改","CRLF")
        model.draft = ""
        model.editSlide(model.slidePlan.fields(0)[1],value:"直接輸入",page:0,document:model.document)
        try check(model.slidePlan.pages[0][0].text == "直接輸入","body first")
        model.appendSlide()
        try check(model.activeSlide == 1,"append")
        print("OK · dual editing, Unicode, CRLF, list, stale document, multi-image flow, free image placement, save, reopen, DOCX, PPTX readback, new slide")
    }
}
