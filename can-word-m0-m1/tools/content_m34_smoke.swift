import Foundation

@main
struct ImageSmoke {
    @MainActor static func main() async throws {
        let fm=FileManager.default
        let root=fm.temporaryDirectory.appendingPathComponent("can-image-test-" + UUID().uuidString)
        try fm.createDirectory(at:root,withIntermediateDirectories:true)
        defer { try? fm.removeItem(at:root) }
        let png=root.appendingPathComponent("圖 [01].png")
        let fixture=URL(fileURLWithPath:"docs/spec-v0.3/reference-v0.1/example/assets/work.png")
        try fm.copyItem(at:fixture,to:png)
        let engine=ContentEngine(workspace:root.appendingPathComponent("workspace"))
        let m=DemoWorkspace(engine:engine)
        func check(_ ok:Bool,_ step:String) throws {
            if !ok { throw DemoError.engine(code:"smoke",message:step+" · "+(m.error ?? "failed")) }
        }
        await m.start()
        try check(m.canWrite && m.draft.isEmpty,"open blank")
        m.draft="# 森林🌳\n\n## 光線\n\n邊界\n\n"
        m.selection=NSRange(location:m.draft.utf16.count,length:0)
        m.insertImages([png])
        try check(m.dirty && m.media.pending.count == 1,"insert")
        let tag=m.media.pending[0]
        try check(await m.save(),"save")
        try fm.removeItem(at:png)
        let r=m.snapshot!.revision.id
        let proj=try engine.projection(branch:"main",revision:r)
        let file=proj.markdownURL.deletingLastPathComponent().appendingPathComponent(tag)
        try check(fm.fileExists(atPath:file.path),"asset after original deleted")
        let initial=root.appendingPathComponent("test.pptx")
        try engine.exportSlides(revision:r,to:initial,rebuild:false)
        try engine.exportDOCX(revision:r,to:root.appendingPathComponent("test.docx"))
        let restored=DemoWorkspace(engine:ContentEngine(workspace:engine.workspace))
        await restored.start()
        try check(restored.draft == m.draft,"reopen")
        await restored.switchForm(.canvas)
        let cell=Cell(row:restored.sheet.nextRow,col:0)
        restored.insertImages([fixture],point:CGPoint(x:800,y:320))
        try check(restored.positions[cell]?.x==450,"canvas coordinates")
        try check(await restored.save(),"atomic canvas save")
        m.insertImages([fixture])
        try check(!(await m.save()) && m.dirty && m.media.pending.count == 1,"reject stale drop")
        let last=restored.snapshot!.revision.id
        let archive=root.appendingPathComponent("sample.canpack")
        _ = try engine.pack(to:archive)
        let other=root.appendingPathComponent("restore")
        _ = try engine.restore(archive,to:other)
        let recovered=ContentEngine(workspace:other)
        let layout=try recovered.sheetLayout(branch:"main",revision:last)
        let copy=try recovered.projection(branch:"main",revision:last)
        let folder=copy.markdownURL.deletingLastPathComponent().appendingPathComponent("assets")
        try check(try fm.contentsOfDirectory(atPath:folder.path).count == 2 && layout.items.count == 1,"restore assets + positions")
        try engine.importFile(initial,branch:"slides")
        let imported=try engine.inspect(branch:"slides").snapshot
        let originalCopy=root.appendingPathComponent("same.pptx")
        try engine.exportSlides(revision:imported.revision.id,to:originalCopy,rebuild:false)
        try check(try Data(contentsOf:initial)==Data(contentsOf:originalCopy),"unchanged PPTX")
        let edited=imported.text.replacingOccurrences(of:"光線",with:"夜間照明")
        let changed=try engine.save(branch:"slides",base:imported.revision.id,patch:ContentPatch.between(imported.text,edited)!)
        let out=root.appendingPathComponent("changed.pptx")
        try engine.exportSlides(revision:changed.id,to:out,rebuild:false)
        try engine.importFile(out,branch:"readback")
        try check(try engine.inspect(branch:"readback").snapshot.text==edited,"patch round trip")
        print("OK · blank workspace, Unicode, PNG, save, remove original, reopen, DOCX, canvas image and position, stale CAS, backup and restore, PPTX original and patch")
    }
}
