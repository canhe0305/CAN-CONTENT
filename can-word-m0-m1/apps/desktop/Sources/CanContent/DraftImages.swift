import AppKit
import ImageIO
import Observation
import UniformTypeIdentifiers

/// Each open revision owns its temporary files. Only a successful save makes new images durable.
@MainActor @Observable
final class DraftImages {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("can-drop-" + UUID().uuidString)
    var pending: [String] = []
    var projection: ManagedProjection?
    private var local = Set<String>()
    private let cache = NSCache<NSString,NSImage>()

    init() { cache.totalCostLimit = 32 * 1024 * 1024 }
    deinit { try? FileManager.default.removeItem(at: root) }

    func committed(_ paths: [String]) {
        let saved = Set(paths)
        pending.removeAll { saved.contains($0) }
    }

    static func path(_ value: String) -> String? {
        guard let p = parts(value)?.path, p.hasPrefix("assets/"), !p.contains("\\"), !p.contains(":"),
              !p.split(separator:"/").contains("..") else { return nil }
        return p
    }

    /// `![alt](path)` or `![alt](path "can:x,y,w,h")`; the same rule as can_conversion::image.
    static func parts(_ value: String) -> (alt: String, path: String, place: [Int]?)? {
        guard value.hasPrefix("!["), value.hasSuffix(")"), let r = value.range(of: "](") else { return nil }
        let alt = String(value[value.index(value.startIndex, offsetBy: 2)..<r.lowerBound])
        let rest = value[r.upperBound...].dropLast()
        guard let space = rest.firstIndex(of: " ") else { return (alt, String(rest), nil) }
        let title = rest[rest.index(after: space)...]
        guard title.hasPrefix("\"can:"), title.hasSuffix("\"") else { return nil }
        let numbers = title.dropFirst(5).dropLast().split(separator: ",").compactMap { Int($0) }
        guard numbers.count == 4 else { return nil }
        return (alt, String(rest[..<space]), numbers)
    }

    static func line(alt: String, path: String, place: [Int]?) -> String {
        guard let p = place, p.count == 4 else { return "![\(alt)](\(path))" }
        return "![\(alt)](\(path) \"can:\(p[0]),\(p[1]),\(p[2]),\(p[3])\")"
    }

    func image(_ path: String) -> NSImage? {
        if let existing = cache.object(forKey: path as NSString) { return existing }
        guard let base = local.contains(path) ? root : projection?.markdownURL.deletingLastPathComponent(),
              let source = CGImageSourceCreateWithURL(base.appendingPathComponent(path) as CFURL, nil),
              let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceThumbnailMaxPixelSize: 640,
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true
              ] as CFDictionary) else { return nil }
        let thumb = NSImage(cgImage:cg,size:NSSize(width:cg.width,height:cg.height))
        cache.setObject(thumb,forKey:path as NSString,cost:cg.bytesPerRow * cg.height)
        return thumb
    }

    static func normalize(_ data: Data) throws -> Data {
        guard data.count <= 64*1024*1024,
              let src = CGImageSourceCreateWithData(data as CFData,nil),
              CGImageSourceGetCount(src) == 1,
              let meta = CGImageSourceCopyPropertiesAtIndex(src,0,nil) as? [CFString:Any],
              let width = meta[kCGImagePropertyPixelWidth] as? Int,
              let height = meta[kCGImagePropertyPixelHeight] as? Int,
              height > 0, width > 0, width <= 40_000_000 / height,
              let bitmap = CGImageSourceCreateThumbnailAtIndex(src,0,[
                kCGImageSourceThumbnailMaxPixelSize:max(width,height),
                kCGImageSourceCreateThumbnailFromImageAlways:true,
                kCGImageSourceCreateThumbnailWithTransform:true
              ] as CFDictionary) else {
            throw DemoError.engine(code:"image",message:"請選擇可讀取的單張圖片，最多 4,000 萬像素及 64 MiB。")
        }
        let data = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1,nil) else {
            throw DemoError.invalidResponse
        }
        CGImageDestinationAddImage(dest, bitmap,nil)
        guard CGImageDestinationFinalize(dest), data.length <= 64*1024*1024 else {
            throw DemoError.engine(code:"image",message:"轉換後的 PNG 大於 64 MiB，請縮小圖片。")
        }
        return data as Data
    }

    func stage(_ data: Data, name: String) throws -> String {
        let path = "assets/" + UUID().uuidString.lowercased() + ".png"
        let url = root.appendingPathComponent(path)
        try FileManager.default.createDirectory(at:url.deletingLastPathComponent(),withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        let png = try Self.normalize(data)
        try png.write(to:url,options:.withoutOverwriting)
        local.insert(path)
        pending.append(path)
        let alt=String(name.prefix(60)).map { "[]()|\\\n\r\t".contains($0) ? " " : $0 }
        return "![\(String(alt))](\(path))"
    }

    func stage(_ file: URL) throws -> String {
        let info = try file.resourceValues(forKeys:[.isRegularFileKey,.fileSizeKey,.isSymbolicLinkKey])
        guard info.isRegularFile == true, info.isSymbolicLink != true, (info.fileSize ?? Int.max) <= 64*1024*1024 else {
            throw DemoError.engine(code:"image",message:"請選擇 64 MiB 以內的本機圖片檔案。")
        }
        return try stage(Data(contentsOf:file,options:.mappedIfSafe),name:file.deletingPathExtension().lastPathComponent)
    }
}

extension DemoWorkspace {
    func loadThumbnails() async {
        guard draft.contains("!["), let id = snapshot?.revision.id, media.projection == nil else { return }
        let engine=engine, branch=branch, owner=media
        let result = await Task.detached(priority:.utility) { try? engine.projection(branch:branch, revision:id) }.value
        if media === owner { owner.projection=result }
    }

    func chooseImages() {
        guard canWrite, mode != .table, form == nil else { return }
        let panel=NSOpenPanel()
        panel.allowedContentTypes=[.png,.jpeg,.heic,.tiff]
        panel.allowsMultipleSelection=true
        panel.prompt="插入圖片"
        if panel.runModal() == .OK { insertImages(panel.urls) }
    }

    func insertImages(_ urls:[URL], point:CGPoint? = nil) {
        guard canWrite, mode != .table, form == nil, !urls.isEmpty else { return }
        do {
            guard urls.count <= 12 else { throw DemoError.engine(code:"limit",message:"每次最多插入 12 張圖片。") }
            let tags=try urls.map { try media.stage($0) }
            if mode == .canvas {
                for (n,tag) in tags.enumerated() {
                    let cell=Cell(row:sheet.nextRow,col:0)
                    let slot=BoxPosition.slot(sheet.boxes(positions).filter{$0.page == activeCanvasPage}.count)
                    let x=point.map { Int($0.x) - 350 + n*36 } ?? slot.x
                    let y=point.map { Int($0.y) - 90 + n*36 } ?? slot.y
                    editCell(cell,text:tag,position:BoxPosition(cell,page:activeCanvasPage,x:x,y:y))
                }
            } else {
                let offset=min(max(0,selection.location),draft.utf16.count)
                guard let at=Range(NSRange(location:offset,length:0),in:draft)?.lowerBound else { throw DemoError.invalidSelection }
                let block=Self.imageBlock(tags,before:String(draft[..<at].suffix(1)),after:String(draft[at...].prefix(1)))
                draft.insert(contentsOf:block,at:at)
                selection=NSRange(location:offset+block.utf16.count,length:0)
            }
            message="已插入 \(tags.count) 張圖片 · ⌘S 儲存至文稿"
        } catch { self.error=error.localizedDescription }
    }

    /// Drop pictures onto a slide: they become placed objects around the drop point and share that slide.
    /// Placed pictures take no room in the flow, so no other slide changes.
    func dropImages(_ urls: [URL], page: Int, at point: CGPoint) {
        guard canWrite, mode != .table, form == nil, !urls.isEmpty, slidePlan.pages.indices.contains(page) || slidePlan.pages.isEmpty else { return }
        do {
            guard urls.count <= 12 else { throw DemoError.engine(code:"limit",message:"每次最多插入 12 張圖片。") }
            var lines: [String] = []
            for (n, url) in urls.enumerated() {
                let tag = try media.stage(url)
                guard let parts = DraftImages.parts(tag) else { continue }
                let size = media.image(parts.path)?.size ?? CGSize(width: 4, height: 3)
                var w = min(360, 860 / CGFloat(min(urls.count, 3))), h = w * size.height / max(1, size.width)
                if h > 300 { w *= 300 / h; h = 300 }
                let x = point.x - w / 2 + CGFloat(n) * 28, y = point.y - h / 2 + CGFloat(n) * 28
                lines.append(DraftImages.line(alt: parts.alt, path: parts.path, place: [Int(x), Int(y), Int(w), Int(h)]))
            }
            let source = draft as NSString
            var at = source.length
            if let anchor = slidePlan.pages.indices.contains(page) ? slidePlan.pages[page].last : nil {
                at = NSMaxRange(source.lineRange(for: NSRange(location: anchor.start, length: 0)))
                while at > anchor.end, let c = Unicode.Scalar(source.character(at: at - 1)), c == "\n" || c == "\r" { at -= 1 }
            }
            let block = (at == 0 ? "" : "\n\n") + lines.joined(separator: "\n\n")
            draft = source.replacingCharacters(in: NSRange(location: at, length: 0), with: block)
            selection = NSRange(location: at + block.utf16.count, length: 0)
            message = "已放上 \(lines.count) 張圖片 · ⌘S 儲存"
        } catch { self.error = error.localizedDescription }
    }

    static func rebuildReason(_ raw: String?) -> String {
        let r = raw ?? ""
        for (key, text) in [("pictures were added", "新增或更換了圖片"), ("line structure", "增刪了段落或頁面"),
                            ("position reset", "物件回到自動版式"), ("replacing a picture", "更換了圖片"),
                            ("block type", "改變了段落類型"), ("position comes from the layout", "移動了由版式決定位置的物件"),
                            ("complex text", "修改了多段落或含欄位的文字")] where r.contains(key) { return text }
        return "結構有變動"
    }

    static func imageBlock(_ tags:[String],before:String,after:String)->String {
        (before.isEmpty || before.last?.isNewline == true ? "" : "\n") + tags.joined(separator:"\n\n") +
        (after.first?.isNewline == true ? "" : "\n")
    }

    func exportCurrent(_ format:String, rebuild:Bool=false) async {
        guard !busy, snapshot != nil else { return }
        if dirty { guard await save() else {return} }
        guard let id=snapshot?.revision.id else { return }
        if format == "docx" { await exportManagedDOCX(); return }
        let folder=format=="md"
        let panel=NSSavePanel()
        let stem=String(title.prefix(60)).replacingOccurrences(of:"/",with:"-").replacingOccurrences(of:":",with:"-")
        panel.nameFieldStringValue = stem + (folder ? "-Markdown" : ".pptx")
        if folder {panel.message="儲存至新資料夾，包含 document.md 和圖片素材。"}
        else {panel.allowedContentTypes=[UTType(filenameExtension:"pptx") ?? .data]}
        guard panel.runModal() == .OK, let dest=panel.url else{return}
        let engine=engine
        if let result = await perform({ () -> ContentEngine.SlideExport? in
            if folder {try engine.exportFolder(revision:id,to:dest); return nil}
            return try engine.exportSlides(revision:id,to:dest,rebuild:rebuild)
        }) {
            message="已匯出 " + dest.lastPathComponent
            if let r = result, r.mode == "rebuilt" {
                message = "已匯出 \(dest.lastPathComponent) · 這次修改（\(Self.rebuildReason(r.reason))）無法套用在原簡報上，已改用基本版式重建。原檔仍可從「還原原始文檔副本」取回。"
            }
            NSWorkspace.shared.activateFileViewerSelecting([dest])
        }
    }
}
