import AppKit
import SwiftUI

struct SlidesPane: View {
    @Bindable var model: DemoWorkspace

    var body: some View {
        let count = max(1, model.slides.pages.count)
        let active = model.activeSlide
        let picked = model.pickedObject
        let pickedLines = model.pickedLines
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                FormTag("SLIDES", pink)
                Text(String(format: "%02d / %02d", model.activeSlide + 1, count)).font(mono(10.5)).foregroundStyle(muted)
                Spacer()
                let noSlides = !model.canEdit || model.slides.pages.isEmpty
                Menu {
                    ForEach(shapeColours, id: \.1) { name, rgb in
                        Button { model.setBackground(page: model.activeSlide, fill: rgb, document: model.document) } label: {
                            Label { Text(name) } icon: { Image(nsImage: swatch(String(format: "%06X", rgb))) }
                        }
                    }
                    Divider()
                    Button("移除背景") { model.setBackground(page: model.activeSlide, fill: nil, document: model.document) }
                        .disabled(!(model.slides.pages.indices.contains(model.activeSlide)
                                    && model.slides.pages[model.activeSlide].contains(where: \.background)))
                } label: { Text("背景").font(.system(size: 12, weight: .medium)) }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().tint(ink).disabled(noSlides)
                .help("這一頁的背景色（只在投影片，論文不受影響）")
                Menu {
                    Button("矩形") { model.addShape(page: model.activeSlide, ellipse: false, document: model.document) }
                    Button("圓形") { model.addShape(page: model.activeSlide, ellipse: true, document: model.document) }
                } label: { Text("形狀").font(.system(size: 12, weight: .medium)) }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().tint(ink).disabled(noSlides)
                .help("在這一頁加入色塊，可改顏色與圖層（只在投影片）")
                Button("文字框") {
                    model.addTextBox(page: model.activeSlide, document: model.document)
                }.buttonStyle(ChromeButton()).disabled(!model.canEdit || model.slides.pages.isEmpty)
                    .help("在目前這頁新增一個只在投影片上的文字框（不進論文）")
                Button("圖片") { chooseImages() }
                    .buttonStyle(ChromeButton()).disabled(!model.canEdit)
                    .help("在目前這頁加入圖片")
                Rectangle().fill(rule).frame(width: 1, height: 14)
                Button("+ 投影片") { model.appendSlide() }
                    .buttonStyle(ChromeButton()).disabled(!model.canEdit)
                    .help("在最後新增一張投影片")
            }.padding(.leading, 16).padding(.trailing, 10).frame(height: 32).background(paper)
            rule.frame(height: 1)
            if let warning = model.slides.warning {
                Label(warning, systemImage: "exclamationmark.triangle").font(.caption)
                    .foregroundStyle(.orange).padding(.top, 10)
            }
            ScrollViewReader { reader in
                ScrollView {
                    LazyVStack(spacing: 22) {
                        ForEach(0..<count, id: \.self) { page in
                            SlideCard(model: model, page: page, document: model.document, active: page == active,
                                      picked: picked?.page == page && picked?.document == model.document
                                        ? pickedLines.union([picked!.line]) : [])
                                .id(page)
                        }
                    }
                    // Wide windows (Slides only) keep slides at a comfortable size, centred.
                    .frame(maxWidth: 1040).padding(20).frame(maxWidth: .infinity)
                }
                .onChange(of: model.activeSlide) { _, next in
                    // Follow the Word caret, not a click on a slide that is already in view.
                    if model.selectionFromSlides { model.selectionFromSlides = false; return }
                    reader.scrollTo(next, anchor: .top)
                }
                .onChange(of: model.document) { _, _ in reader.scrollTo(model.activeSlide, anchor: .top) }
            }
            .background(FieldGrid(ground: slidesGround))
        }
    }

    private func chooseImages() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.png, .jpeg, .heic, .tiff]
        panel.allowsMultipleSelection = true
        panel.prompt = "加入投影片"
        guard panel.runModal() == .OK, !panel.urls.isEmpty else { return }
        if model.slides.pages.isEmpty { model.insertImages(panel.urls) }
        else { model.dropImages(panel.urls, page: model.activeSlide, at: CGPoint(x: 480, y: 290)) }
    }
}

private struct SlideCard: View {
    @Bindable var model: DemoWorkspace
    let page: Int
    let document: UUID
    /// Passed in rather than read here, so typing redraws one header, not every slide.
    let active: Bool
    /// The objects picked on this slide: passed in so a click elsewhere redraws only the slides
    /// whose selection changes.
    let picked: Set<Int>
    @State private var hovering = false
    @State private var width: CGFloat = 960
    /// Double-click edits text in place.
    @State private var editing: Int?
    @FocusState private var focused: Int?
    /// A move under way: the objects, and how far they have gone, in slide points.
    @State private var moving: Set<Int> = []
    @State private var offset: CGSize?
    /// Alignment guides the move snapped to, in slide points.
    @State private var guideX: CGFloat?
    @State private var guideY: CGFloat?
    /// A drag around objects on the empty slide, to pick them all.
    @State private var marquee: CGRect?

    private func measure(_ value: CGFloat) {
        if abs(value - width) > 0.5 { DispatchQueue.main.async { width = value } }
    }

    @State private var prompt = ""
    @State private var addingPrompt = false
    /// The note being edited, by its line.
    @State private var noteEditing: Int?

    var body: some View {
        let notes = model.slides.notes(page)
        let condensed = model.slides.fields(page).filter(\.condensed)
        VStack(alignment: .leading, spacing: 0) {
            slide
            notesArea(notes, condensed)
        }
    }

    /// The slide's speaker notes: the whole of each condensed paragraph, paragraphs kept in Word
    /// only, and the presenter's own notes. Any of them can be put on the slide as a text box.
    private func notesArea(_ notes: [SlideBlock], _ condensed: [SlideBlock]) -> some View {
        let empty = notes.isEmpty && condensed.isEmpty
        return VStack(alignment: .leading, spacing: 8) {
            if !empty {
                Text("講者備註").font(mono(10, .medium)).tracking(0.6).foregroundStyle(muted)
            }
            ForEach(condensed) { b in
                noteRow(b.full.map(\.text).joined(), tag: "全文", block: b) {
                    Button("投影片顯示全文") { model.setPoint(b, .full, document: document) }
                    Button("在 Word 中選取") { select(b) }
                }
            }
            ForEach(notes) { b in
                if b.only {
                    noteRow(b.text, tag: "提示", block: b) {
                        Button("刪除提示") { model.pick(page: page, line: b.line, extend: false); model.deleteObject() }
                    }
                } else {
                    noteRow(b.runs.map(\.text).joined(), tag: "只在 Word", block: b) {
                        Button("整段放回投影片") { model.keepInWord(b, false, document: document) }
                        Button("在 Word 中選取") { select(b) }
                    }
                }
            }
            if addingPrompt {
                HStack(spacing: 6) {
                    TextField("寫給自己的提示，只出現在講者備註…", text: $prompt)
                        .textFieldStyle(.roundedBorder).font(.system(size: 12))
                        .onSubmit(addPrompt)
                    Button("加入", action: addPrompt).disabled(prompt.trimmingCharacters(in: .whitespaces).isEmpty)
                    Button("取消") { addingPrompt = false; prompt = "" }.buttonStyle(.plain).foregroundStyle(muted)
                }
            } else if model.canWrite && document == model.document {
                Button { addingPrompt = true } label: {
                    Text("+ 講者提示").font(mono(10.5))
                }.buttonStyle(.plain).foregroundStyle(muted)
                    .help("寫一句只給自己看的提示，匯出時放進 PowerPoint／Keynote 的講者備註")
            }
        }
        .padding(.horizontal, 14).padding(.vertical, empty && !addingPrompt ? 6 : 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(paper.opacity(empty ? 0.6 : 0.92))
        .overlay(Rectangle().stroke(rule, lineWidth: 1).allowsHitTesting(false))
    }

    /// Sentences of a paragraph, ending at 。！？!?；.
    static func sentences(_ text: String) -> [String] {
        var out: [String] = [], current = ""
        for c in text {
            current.append(c)
            if "。！？!?；".contains(c) {
                let t = current.trimmingCharacters(in: .whitespacesAndNewlines)
                if !t.isEmpty { out.append(t) }
                current = ""
            }
        }
        let t = current.trimmingCharacters(in: .whitespacesAndNewlines)
        if !t.isEmpty { out.append(t) }
        return out
    }

    private func addPrompt() {
        model.addPrompt(page: page, text: prompt, document: document)
        prompt = ""
        addingPrompt = false
    }

    private func select(_ b: SlideBlock) {
        model.selectionFromSlides = true
        model.selection = NSRange(location: b.start, length: b.length)
    }

    private func noteRow<M: View>(_ text: String, tag: String, block: SlideBlock, @ViewBuilder menu: () -> M) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Text(tag).font(mono(9, .medium)).foregroundStyle(tag == "只在 Word" ? muted : signal)
                .padding(.horizontal, 5).padding(.vertical, 1)
                .overlay(Rectangle().stroke(tag == "只在 Word" ? muted.opacity(0.5) : signal.opacity(0.6), lineWidth: 0.8)).padding(.top, 2)
            if noteEditing == block.line {
                VStack(alignment: .leading, spacing: 4) {
                    TextEditor(text: Binding(
                        get: { liveNote(block).map(noteSource) ?? noteSource(block) },
                        set: { value in
                            guard let live = liveNote(block) else { return }
                            if live.only { model.editSlide(live, value: value, page: page, document: document) }
                            else { model.editPaper(live, value: value, document: document) }
                        }))
                        .font(.system(size: 12))
                        .scrollContentBackground(.hidden)
                        .frame(minHeight: 44, maxHeight: 160)
                        .padding(4)
                        .background(Rectangle().fill(Color.white))
                        .overlay(Rectangle().stroke(signal.opacity(0.6)))
                        .onExitCommand { noteEditing = nil }
                    HStack {
                        Text(block.only ? "只在講者備註" : "改的是論文原文；投影片跟著更新")
                            .font(.system(size: 10)).foregroundStyle(muted)
                        Spacer()
                        Button("完成") { noteEditing = nil }.controlSize(.small)
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
            } else if block.only {
                Text(text).font(.system(size: 12)).foregroundStyle(ink.opacity(0.75))
                    .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                // A sentence at a time: point at one and put it on the slide.
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(Array(Self.sentences(text).enumerated()), id: \.offset) { _, sentence in
                        SentenceRow(text: sentence, enabled: model.canWrite) {
                            model.noteToSlide(sentence, page: page, document: document)
                        }
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }
            if noteEditing != block.line {
                Button { noteEditing = block.line } label: { Image(systemName: "pencil") }
                    .buttonStyle(.borderless).foregroundStyle(muted).disabled(!model.canEdit)
                    .help(block.only ? "編輯提示" : "編輯這段（改的是論文原文）")
            }
            Menu { menu() } label: { Image(systemName: "ellipsis") }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
        }
        .contentShape(Rectangle())
        .onTapGesture(count: 2) { if model.canWrite { noteEditing = block.line } }
    }

    /// The note's block in the current plan.
    private func liveNote(_ b: SlideBlock) -> SlideBlock? {
        guard model.slides.pages.indices.contains(page) else { return nil }
        return model.slides.pages[page].first { $0.line == b.line }
    }

    /// The text a note is edited as: Markdown for Word text, the comment's words for a prompt.
    private func noteSource(_ b: SlideBlock) -> String {
        b.only ? DemoWorkspace.commentText(b.text) : b.text
    }

    /// Where each object is drawn, in slide points. Text is as tall as its words, measured here,
    /// so its box fits it.
    private func rect(_ b: SlideBlock) -> CGRect {
        if b.role == "image" { return fitted(b, b.imagePath.flatMap { model.media.image($0) }?.size) }
        var r = CGRect(x: b.x, y: b.y, width: b.width, height: b.height)
        if b.shape == nil, b.role != "table", b.length > 0 {
            let indent: CGFloat = b.role == "list" ? b.size + 4 : b.role == "number" ? b.size * 1.6 + 4 : 0
            let words = richSlideText(b.runs, size: b.size, heading: b.bold, look: model.slides.look)
                .boundingRect(with: CGSize(width: max(20, b.width - indent), height: .greatestFiniteMagnitude),
                              options: [.usesLineFragmentOrigin, .usesFontLeading])
            r.size.height = min(max(ceil(words.height) + 8, b.size * 1.3), max(20, 540 - r.minY))
        }
        return r
    }

    private var slide: some View {
        let blocks = model.slides.fields(page)
        let rects = Dictionary(blocks.map { ($0.line, rect($0)) }, uniquingKeysWith: { a, _ in a })
        // Drawn in layers; the background is the slide itself, not an object to pick.
        let backdrop = blocks.last(where: \.background)?.shape?.fill
        let layered = blocks.enumerated().filter { !$0.element.background }
            .sorted { ($0.element.layer, $0.offset) < ($1.element.layer, $1.offset) }.map(\.element)
        // When the plan brings the moved objects to their new place, the live offset ends.
        let placement = blocks.map { "\($0.line):\(Int($0.x)),\(Int($0.y)),\(Int($0.width))" }.joined(separator: ";")
        return Color(nsColor: slideColor(backdrop ?? model.slides.look.bg)).aspectRatio(16.0 / 9.0, contentMode: .fit)
            .contentShape(Rectangle())
            .gesture(marqueeGesture(blocks, rects))
            .simultaneousGesture(SpatialTapGesture(count: 2).onEnded { tap in
                // Double-click on the empty slide: a new text box there.
                guard model.canWrite, document == model.document, !model.slides.pages.isEmpty else { return }
                let k = 960 / max(1, width)
                let x = min(max(0, tap.location.x * k - 150), 660), y = min(max(0, tap.location.y * k - 25), 480)
                model.addTextBox(page: page, at: CGRect(x: x, y: y, width: 300, height: 50), document: document)
            })
            .overlay {
                GeometryReader { proxy in
                    let scale = proxy.size.width / 960
                    let _ = measure(proxy.size.width)
                    ZStack(alignment: .topLeading) {
                        ForEach(layered) { field in
                            let picture = field.role == "image"
                            let base = rects[field.line] ?? .zero
                            let shift = moving.contains(field.line) ? offset : nil
                            FreeObject(model: model, block: field, page: page, document: document, scale: scale,
                                       base: shift.map { base.offsetBy(dx: $0.width, dy: $0.height) } ?? base,
                                       picture: picture, shape: field.shape != nil, picked: picked.contains(field.line), alone: picked.count == 1,
                                       moving: shift != nil, editing: $editing,
                                       press: { extend in press(field, extend: extend) },
                                       release: { moved, extend in release(field, moved: moved, extend: extend) },
                                       move: { t in moveBy(t, blocks: blocks, rects: rects) },
                                       finish: { finishMove(blocks: blocks, rects: rects) }) { _ in
                                if let shape = field.shape {
                                    let fill = Color(nsColor: slideColor(shape.fill))
                                    if shape.ellipse { Ellipse().fill(fill) } else { Rectangle().fill(fill) }
                                } else if picture {
                                    if let image = field.imagePath.flatMap({ model.media.image($0) }) {
                                        Image(nsImage: image).resizable().interpolation(.medium)
                                    } else {
                                        Label("圖片未載入", systemImage: "photo").foregroundStyle(muted)
                                            .frame(maxWidth: .infinity, maxHeight: .infinity).background(shell)
                                    }
                                } else if field.role == "table" {
                                    SlideTable(block: field, scale: scale)
                                } else {
                                    object(field, scale: scale)
                                }
                            }
                        }
                        guides(scale: scale)
                        if picked.count >= 1, editing == nil, moving.isEmpty, model.canWrite, document == model.document {
                            let chosen = blocks.filter { picked.contains($0.line) }
                            if let box = Self.union(chosen.compactMap { rects[$0.line] }) {
                                ObjectBar(model: model, blocks: chosen, page: page, document: document,
                                          edit: { editing = $0 })
                                    .fixedSize()
                                    .alignmentGuide(.leading) { _ in -box.minX * scale }
                                    .alignmentGuide(.top) { d in
                                        // Above the object, or below it near the top of the slide.
                                        box.minY * scale > d.height + 8 ? -(box.minY * scale - d.height - 6) : -(box.maxY * scale + 6)
                                    }
                            }
                        }
                    }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    // Drags are measured on the slide, not on the object that moves under the pointer.
                    .coordinateSpace(name: "slide")
                }
            }
            .clipped()
            .overlay(alignment: .bottomTrailing) {
                Text(String(format: "%02d",page + 1)).font(.system(size: 10, design: .monospaced))
                    .foregroundStyle(muted).padding(10).allowsHitTesting(false)
            }
            .overlay(Rectangle().stroke(hovering ? green : active ? green.opacity(0.55) : rule,
                                        lineWidth: hovering ? 2 : 1).allowsHitTesting(false))
            .dropDestination(for: URL.self) { urls, location in
                guard model.canWrite, document == model.document, !urls.isEmpty, urls.allSatisfy(\.isFileURL) else { return false }
                // Pictures land where they are dropped, all on this slide.
                let scale = 960 / max(1, width)
                model.dropImages(urls, page: page, at: CGPoint(x: location.x * scale, y: location.y * scale))
                return true
            } isTargeted: { hovering = $0 }
            .onExitCommand { editing = nil; focused = nil; model.pick(page: page, line: nil, extend: false) }
            .onChange(of: placement) { _, _ in moving = []; offset = nil }
            .onChange(of: model.formatEpoch) { _, _ in editing = nil; focused = nil }
            .onChange(of: model.slideEditRequest) { _, line in
                // A new text box: edit it at once, its sample words selected to type over.
                guard let line, blocks.contains(where: { $0.line == line }) else { return }
                model.slideEditRequest = nil
                editing = line
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                    NSApp.sendAction(#selector(NSResponder.selectAll(_:)), to: nil, from: nil)
                }
            }
            .onChange(of: editing) { _, line in
                model.slideEditing = line.map { (page, $0) }
                guard let line, let block = blocks.first(where: { $0.line == line }) else { return }
                // An empty field takes focus once it appears; a box being edited takes it itself.
                if block.length == 0 { DispatchQueue.main.async { focused = line }; return }
                let caret = NSRange(location: block.end, length: 0)
                if document == model.document, model.selection != caret { model.selectionFromSlides = true; model.selection = caret }
            }
            .onChange(of: focused) { _, line in
                guard let line else { editing = nil; return }
                guard let block = blocks.first(where: { $0.line == line }), document == model.document else { return }
                // The caret at the end of the box: the format bar then applies to the whole box.
                let caret = NSRange(location: block.end, length: 0)
                if model.selection != caret { model.selectionFromSlides = true; model.selection = caret }
            }
    }

    static func union(_ rects: [CGRect]) -> CGRect? {
        rects.isEmpty ? nil : rects.dropFirst().reduce(rects[0]) { $0.union($1) }
    }

    /// The guides a move snapped to, and the rectangle of a drag around objects.
    @ViewBuilder private func guides(scale: CGFloat) -> some View {
        let tint = Color(red: 0.93, green: 0.30, blue: 0.45)
        if let x = guideX {
            Rectangle().fill(tint).frame(width: 1, height: 540 * scale).offset(x: x * scale).allowsHitTesting(false)
        }
        if let y = guideY {
            Rectangle().fill(tint).frame(width: 960 * scale, height: 1).offset(y: y * scale).allowsHitTesting(false)
        }
        if let m = marquee {
            Rectangle().fill(green.opacity(0.08)).overlay(Rectangle().stroke(green.opacity(0.7), lineWidth: 1))
                .frame(width: m.width, height: m.height).offset(x: m.minX, y: m.minY).allowsHitTesting(false)
        }
    }

    /// Pressing an object picks it at once (no wait for a double-click). In a group already
    /// picked it keeps the group, so the group can be dragged; Shift or ⌘ adds or removes it.
    private func press(_ field: SlideBlock, extend: Bool) {
        if editing != field.line { editing = nil }
        // Keys now go to the slide objects (arrows, Delete), not to the Word text beside them.
        if let window = NSApp.keyWindow, window.firstResponder is NSTextView { window.makeFirstResponder(nil) }
        if extend || !picked.contains(field.line) || picked.count == 1 {
            model.pick(page: page, line: field.line, extend: extend)
        }
    }

    /// A click (no move) on one of several picked objects picks it alone.
    private func release(_ field: SlideBlock, moved: Bool, extend: Bool) {
        if !moved, !extend, picked.count > 1, picked.contains(field.line) {
            model.pick(page: page, line: field.line, extend: false)
        }
    }

    /// Move the picked objects with the pointer, snapping their edges and centres to the slide's
    /// centre and margins and to the other objects; ⌘ held moves freely.
    private func moveBy(_ t: CGSize, blocks: [SlideBlock], rects: [Int: CGRect]) {
        guard model.canWrite else { return }
        if moving.isEmpty {
            moving = Set(blocks.filter { (model.pickedLines.contains($0.line) || model.pickedObject?.line == $0.line)
                                         && $0.length > 0 && !$0.fixed }.map(\.line))
            guard !moving.isEmpty else { return }
        }
        let group = moving.compactMap { rects[$0] }.reduce(CGRect.null) { $0.union($1) }
        guard !group.isNull else { return }
        var dx = min(max(t.width, -group.minX), 960 - group.maxX), dy = t.height
        guideX = nil; guideY = nil
        if !NSEvent.modifierFlags.contains(.command) {
            let others = blocks.filter { !moving.contains($0.line) }.compactMap { rects[$0.line] }
            let threshold = 6 / max(0.1, width / 960)
            func snap(_ edges: [CGFloat], _ targets: [CGFloat]) -> (CGFloat, CGFloat)? {
                var best: (CGFloat, CGFloat)?
                for e in edges { for t in targets where abs(t - e) < threshold && abs(t - e) < abs(best?.0 ?? .infinity) { best = (t - e, t) } }
                return best
            }
            let xs: [CGFloat] = [480, 52, 908] + others.flatMap { [$0.minX, $0.midX, $0.maxX] }
            let ys: [CGFloat] = [270, 44, 496] + others.flatMap { [$0.minY, $0.midY, $0.maxY] }
            let moved = group.offsetBy(dx: dx, dy: dy)
            if let (d, at) = snap([moved.minX, moved.midX, moved.maxX], xs) { dx += d; guideX = at }
            if let (d, at) = snap([moved.minY, moved.midY, moved.maxY], ys) { dy += d; guideY = at }
        }
        offset = CGSize(width: dx, height: dy)
    }

    /// Drop: one edit for the whole group (one undo step). A single object let go beyond the top
    /// or bottom edge goes to the previous or next slide.
    private func finishMove(blocks: [SlideBlock], rects: [Int: CGRect]) {
        guideX = nil; guideY = nil
        guard let offset, !moving.isEmpty else { moving = []; self.offset = nil; return }
        let group = blocks.filter { moving.contains($0.line) }
        if group.count == 1, let b = group.first, let r = rects[b.line], !b.heading {
            let mid = r.midY + offset.height
            if mid > 560, page + 1 < model.slides.pages.count {
                moving = []; self.offset = nil
                model.moveObject(b, from: page, by: 1, document: document)
                return
            }
            if mid < -20, page > 0 {
                moving = []; self.offset = nil
                model.moveObject(b, from: page, by: -1, document: document)
                return
            }
        }
        model.placeObjects(group.compactMap { b in rects[b.line].map { (b, $0.offsetBy(dx: offset.width, dy: offset.height)) } },
                           document: document)
        // The new places arrive with the plan (see `placement`); this is the fallback.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { moving = []; self.offset = nil }
    }

    /// Drag on the empty slide to pick every object the rectangle touches; click to pick none.
    private func marqueeGesture(_ blocks: [SlideBlock], _ rects: [Int: CGRect]) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { value in
                guard hypot(value.translation.width, value.translation.height) > 3 else { return }
                let a = value.startLocation, b = value.location
                marquee = CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(a.x - b.x), height: abs(a.y - b.y))
            }
            .onEnded { _ in
                editing = nil; focused = nil
                guard let m = marquee else {
                    model.pick(page: page, line: nil, extend: false)
                    return
                }
                marquee = nil
                let k = 960 / max(1, width)
                let area = CGRect(x: m.minX * k, y: m.minY * k, width: m.width * k, height: m.height * k)
                model.pick(page: page, lines: blocks.filter { $0.length > 0 && (rects[$0.line].map { $0.intersects(area) } ?? false) }.map(\.line))
            }
    }

    @ViewBuilder private func object(_ b: SlideBlock, scale: CGFloat) -> some View {
        let size = max(10, b.size * scale)
        let look = model.slides.look
        let font = Font(slideFont(b.bold ? look.head : look.font, size: size, bold: b.bold))
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            if b.role == "list" { Text("•") }
            if b.role == "number" { Text("\(b.number).").monospacedDigit() }
            if b.length == 0 {
                TextField(b.bold ? "輸入標題" : "輸入正文", text: Binding(
                    get: { model.slides.fields(page).first(where: { $0.line == b.line })?.text ?? b.text },
                    set: { model.editSlide(b, value: $0, page: page, document: document) }
                ), axis: .vertical)
                .textFieldStyle(.plain)
                .focused($focused, equals: b.line)
                .disabled(!model.canEdit)
                .accessibilityLabel("第 \(page + 1) 頁，\(b.heading ? "標題" : "正文")")
            } else if editing == b.line {
                // Return starts a new line; Esc or a click elsewhere ends the edit. Only the slide changes.
                // Formatted as on the slide: the format bar changes the selected words; Return starts a
                // new line; Esc or a click elsewhere ends the edit. Only the slide changes.
                SlideEditor(spans: b.runs, size: size, heading: b.bold, look: look, align: b.align, scale: scale, save: { value, plain in
                    model.editSlide(model.slides.fields(page).first(where: { $0.line == b.line }) ?? b, value: value, plain: plain, page: page, document: document)
                }, done: { if editing == b.line { editing = nil } })
                .accessibilityLabel("第 \(page + 1) 頁，\(b.heading ? "標題" : "正文")，只改投影片")
            } else {
                // Shown as the slide formats it; double-click to edit.
                RichLabel(spans: b.runs, size: size, heading: b.bold, look: look, align: b.align, scale: scale).allowsHitTesting(false)
            }
        }
        .font(font)
        .foregroundStyle(Color(nsColor: slideColor(b.bold ? look.title : look.ink)))
        .padding(.vertical, 3 * scale)
        .background(editing == b.line ? green.opacity(0.06) : Color.clear)
    }
}

/// The buttons for the picked objects, over them: what can be done, without a menu or a shortcut.
private struct ObjectBar: View {
    @Bindable var model: DemoWorkspace
    let blocks: [SlideBlock]
    let page: Int
    let document: UUID
    let edit: (Int) -> Void

    var body: some View {
        HStack(spacing: 2) {
            let shapes = blocks.filter { $0.shape != nil }
            if !shapes.isEmpty && shapes.count == blocks.count {
                shapeControls(shapes)
            } else if blocks.count == 1, let b = blocks.first {
                if b.role != "image" && b.role != "table" && !b.fixed {
                    item("編輯", "pencil") { edit(b.line) }
                }
                if b.rewritten {
                    divider
                    if b.point?.stale == true {
                        Label("Word 已更新", systemImage: "exclamationmark.circle").foregroundStyle(.orange).padding(.horizontal, 4)
                            .help("寫這段投影片文字之後，Word 裡的原文改過了")
                    } else {
                        tag("已改寫")
                    }
                    item("還原原文", "arrow.uturn.backward") { model.setPoint(b, .auto, document: document) }
                        .help("丟掉投影片上的改寫，重新跟著 Word")
                    item("寫回 Word", "arrow.up.doc") { model.writeBack(b, document: document) }
                        .help("把投影片上的這段文字寫進論文")
                } else if let point = b.point, !b.only, b.role == "body", point.count >= 2 || point.off {
                    divider
                    // Points or the whole paragraph, side by side: the current one is filled.
                    segment("要點", on: !point.off) { if point.off { model.setPoint(b, .sentence(0), document: document) } }
                    segment("全文", on: point.off) { if !point.off { model.setPoint(b, .full, document: document) } }
                    if !point.off && point.count >= 2 {
                        item("換一句 \(point.index + 1)/\(point.count)", "arrow.triangle.2.circlepath") {
                            model.setPoint(b, .sentence((point.index + 1) % point.count), document: document)
                        }
                    }
                }
                if !b.only && !b.bold && b.role != "image" && b.role != "table" && !b.fixed {
                    divider
                    item("只留在 Word", "text.bubble") { model.keepInWord(b, true, document: document) }
                }
                if b.only { tag("只在投影片") }
            } else {
                tag("已選 \(blocks.count) 個")
            }
            let texts = blocks.filter { $0.role != "image" && $0.role != "table" && !$0.fixed && $0.length > 0 && $0.shape == nil }
            if !texts.isEmpty {
                divider
                // Alignment on the slide only; the paper keeps its own.
                let current = Set(texts.map { $0.align ?? "left" })
                ForEach([("left", "text.alignleft", "靠左"), ("center", "text.aligncenter", "置中"), ("right", "text.alignright", "靠右")], id: \.0) { value, icon, name in
                    Button { model.setSlideAlign(texts, value, document: document) } label: { Image(systemName: icon) }
                        .buttonStyle(BarButton(on: current == [value])).help("\(name)（只改投影片）")
                }
            }
            divider
            item("刪除", "trash") { model.deleteObject() }
                .disabled(blocks.allSatisfy { $0.fixed && $0.role != "image" && $0.role != "table" })
        }
        .padding(3)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(paper))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(ink, lineWidth: 1))
        .foregroundStyle(ink)
        .font(mono(10.5, .medium))
    }

    private var divider: some View { Rectangle().fill(rule).frame(width: 1, height: 16).padding(.horizontal, 2) }

    /// Colour, outline and layer of the picked shapes.
    @ViewBuilder private func shapeControls(_ shapes: [SlideBlock]) -> some View {
        let first = shapes[0].shape ?? SlideShape(fill: 0xFFFFFF)
        Menu {
            ForEach(shapeColours, id: \.1) { name, rgb in
                Button { model.setShapes(shapes, document: document) { $0.fill = rgb } } label: {
                    Label { Text(name) } icon: { Image(nsImage: swatch(String(format: "%06X", rgb))) }
                }
            }
        } label: {
            Label { Text("顏色") } icon: { Image(nsImage: swatch(String(format: "%06X", first.fill))) }.labelStyle(.titleAndIcon)
        }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().tint(ink).padding(.horizontal, 6).help("形狀的顏色")
        divider
        segment("矩形", on: !first.ellipse) { model.setShapes(shapes, document: document) { $0.ellipse = false } }
        segment("圓形", on: first.ellipse) { model.setShapes(shapes, document: document) { $0.ellipse = true } }
        divider
        // Layers: under the text or over it, then up and down among the shapes.
        segment("文字後", on: !first.front) { model.setShapes(shapes, document: document) { $0.front = false } }
            .help("放在文字和圖片後面")
        segment("文字前", on: first.front) { model.setShapes(shapes, document: document) { $0.front = true } }
            .help("蓋在文字和圖片上面")
        if shapes.count == 1, let b = shapes.first {
            item("上移一層", "square.2.layers.3d.top.filled") { model.shiftLayer(b, by: 1, page: page, document: document) }
                .disabled(!model.canShiftLayer(b, by: 1, page: page))
            item("下移一層", "square.2.layers.3d.bottom.filled") { model.shiftLayer(b, by: -1, page: page, document: document) }
                .disabled(!model.canShiftLayer(b, by: -1, page: page))
        }
    }

    private func item(_ title: String, _ icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { Label(title, systemImage: icon).labelStyle(.titleOnly) }
            .buttonStyle(BarButton(on: false))
    }

    private func segment(_ title: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(title, action: action).buttonStyle(BarButton(on: on))
    }

    private func tag(_ title: String) -> some View {
        Text(title).foregroundStyle(muted).padding(.horizontal, 6)
    }
}

private struct BarButton: ButtonStyle {
    let on: Bool
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .padding(.horizontal, 7).padding(.vertical, 4)
            .foregroundStyle(on ? Color.white : ink)
            .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(on ? pink : configuration.isPressed ? yellow : .clear))
            .contentShape(Rectangle())
    }
}

/// One sentence of the speaker notes; on hover, a button puts it on the slide.
private struct SentenceRow: View {
    let text: String
    let enabled: Bool
    let add: () -> Void
    @State private var hovering = false
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(text).font(.system(size: 12)).foregroundStyle(ink.opacity(0.75))
                .frame(maxWidth: .infinity, alignment: .leading)
            Button(action: add) {
                Text("+ 放上投影片").font(mono(10, .medium))
            }
            .buttonStyle(.borderless).foregroundStyle(green)
            .opacity(hovering && enabled ? 1 : 0).disabled(!enabled)
            .help("把這句做成投影片上的文字框（論文不變）")
        }
        .padding(.horizontal, 4).padding(.vertical, 1)
        .background(RoundedRectangle(cornerRadius: 4).fill(hovering ? green.opacity(0.07) : .clear))
        .onHover { hovering = $0 }
    }
}

/// Colours for shapes and backgrounds: the app's print colours, then quiet ones.
let shapeColours: [(String, Int)] = [
    ("粉紅", 0xFF3D8F), ("橘", 0xFF6B2B), ("黃", 0xFAE040), ("萊姆", 0xDBF547), ("綠", 0x2EB36B),
    ("天藍", 0x8CC7FF), ("藍", 0x5473FA), ("墨黑", 0x121214), ("深灰", 0x5F5F5C), ("淺灰", 0xD5D5D1),
    ("米白", 0xF4F3F0), ("白", 0xFFFFFF),
]

/// The picture fitted inside its automatic box, or its placed rectangle.
private func fitted(_ block: SlideBlock, _ size: CGSize?) -> CGRect {
    let box = CGRect(x: block.x, y: block.y, width: block.width, height: block.height)
    guard !block.placed, let size, size.width > 0, size.height > 0 else { return box }
    let w = min(box.width, box.height * size.width / size.height), h = w * size.height / size.width
    return CGRect(x: box.midX - w / 2, y: box.midY - h / 2, width: w, height: h)
}

/// Any object on a slide behaves like a Keynote object: press to pick it (Shift or ⌘ to add it to
/// others), drag to move all picked objects, drag a handle to resize (pictures from any corner,
/// keeping their proportions; text from either side), double-click text to edit. The Markdown
/// changes only when a gesture ends.
private struct FreeObject<Content: View>: View {
    @Bindable var model: DemoWorkspace
    let block: SlideBlock
    let page: Int
    let document: UUID
    let scale: CGFloat
    let base: CGRect
    let picture: Bool
    /// A coloured shape: resized freely from its corners.
    let shape: Bool
    let picked: Bool
    /// The only object picked: it shows resize handles.
    let alone: Bool
    /// Part of a move under way (the slide moves it).
    let moving: Bool
    @Binding var editing: Int?
    let press: (Bool) -> Void
    let release: (Bool, Bool) -> Void
    let move: (CGSize) -> Void
    let finish: () -> Void
    @ViewBuilder let content: (CGSize) -> Content
    /// The rectangle while a resize is under way, in slide points.
    @State private var live: CGRect?
    @State private var hovering = false
    @State private var pressed = false
    @State private var moved = false
    @State private var extend = false
    /// The handle being dragged.
    @State private var resizing: UnitPoint?

    /// The corners (pictures) or sides (text) that resize, as unit positions on the box.
    private var handles: [UnitPoint] {
        picture || shape ? [.topLeading, .topTrailing, .bottomLeading, .bottomTrailing] : [.leading, .trailing]
    }

    var body: some View {
        let rect = live ?? base
        // Tables and Word image directives are shown here but changed in Word.
        let real = block.length > 0 && model.canWrite && !block.fixed
        let isEditing = editing == block.line
        let isPicked = picked && !isEditing
        let active = isPicked || moving || live != nil
        content(rect.size)
            .frame(width: rect.width * scale, height: rect.height * scale, alignment: .topLeading)
            .overlay {
                Rectangle()
                    .stroke(green.opacity(active ? 1 : 0.35), lineWidth: active ? 1.5 : 1)
                    .opacity(real && (active || (hovering && !isEditing)) ? 1 : 0)
                    .allowsHitTesting(false)
            }
            .overlay {
                if real && alone && isPicked && !moving {
                    // Drawn only: the object's own gesture finds the handle under the pointer.
                    GeometryReader { box in
                        ForEach(handles.indices, id: \.self) { k in
                            let h = handles[k]
                            handle().position(x: h.x * box.size.width, y: h.y * box.size.height)
                        }
                    }.allowsHitTesting(false)
                }
            }
            .overlay(alignment: .bottom) {
                if let r = live {
                    Text("\(Int(r.width.rounded())) × \(Int(r.height.rounded()))")
                        .font(.system(size: 11, weight: .medium).monospacedDigit()).foregroundStyle(.white)
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .background(Capsule().fill(green)).offset(y: 22).allowsHitTesting(false)
                }
            }
            // With handles, the area to grab reaches past the edges, where the handles are.
            .contentShape(Rectangle().inset(by: real && alone && isPicked ? -12 : 0))
            .onHover { hovering = $0 }
            .onContinuousHover(coordinateSpace: .named("slide")) { phase in
                guard real && alone && isPicked && !moving else { return }
                if case .active(let at) = phase, handle(at: at) != nil {
                    (picture || shape ? NSCursor.crosshair : NSCursor.resizeLeftRight).set()
                } else if case .active = phase {
                    NSCursor.arrow.set()
                }
            }
            .offset(x: rect.minX * scale, y: rect.minY * scale)
            .modifier(BodyDrag(enabled: !isEditing, gesture: pressAndMove(real: real)))
            .simultaneousGesture(TapGesture(count: 2).onEnded {
                guard model.canWrite, !picture, !shape, !block.fixed else { return }
                editing = block.line
            })
            .onChange(of: base) { _, _ in live = nil }
            .contextMenu {
                if block.fixed {
                    Button("在 Word 中編輯") { model.selection = NSRange(location: block.start, length: block.length) }
                } else if shape {
                    Button("上移一層") { model.shiftLayer(block, by: 1, page: page, document: document) }
                        .disabled(!model.canShiftLayer(block, by: 1, page: page))
                    Button("下移一層") { model.shiftLayer(block, by: -1, page: page, document: document) }
                        .disabled(!model.canShiftLayer(block, by: -1, page: page))
                    Button(block.shape?.front == true ? "放到文字後面" : "蓋到文字上面") {
                        model.setShapes([block], document: document) { $0.front.toggle() }
                    }
                } else if !picture {
                    Button("編輯文字") { editing = block.line }.disabled(!model.canEdit)
                    if block.rewritten {
                        Button("還原成 Word 原文") { model.setPoint(block, .auto, document: document) }
                        Button("寫回 Word") { model.writeBack(block, document: document) }
                    } else if let point = block.point, block.role == "body" {
                        if point.off {
                            Button("只顯示要點（全文進講者備註）") { model.setPoint(block, .sentence(0), document: document) }
                        } else {
                            Button("投影片顯示全文") { model.setPoint(block, .full, document: document) }
                            if point.count >= 2 {
                                Button("換一句要點") { model.setPoint(block, .sentence(point.own ? 0 : (point.index + 1) % point.count), document: document) }
                            }
                        }
                    }
                    if !block.bold && !block.only {
                        Button("只留在 Word（移到講者備註）") { model.keepInWord(block, true, document: document) }
                            .disabled(!real)
                    }
                }
                Button("複製") { if !picked { press(false) }; model.copyObject() }
                Button("剪下") { if !picked { press(false) }; model.cutObject() }
                    .disabled(!model.canEdit || (block.fixed && !picture && block.role != "table"))
                Button("刪除") { if !picked { press(false) }; model.deleteObject() }
                    .disabled(!model.canEdit || (block.fixed && !picture && block.role != "table"))
                Divider()
                Button("回到自動版式") { model.placeObject(block, at: nil, document: document) }
                    .disabled(!block.placed || !real || block.only)
                Button("整頁回到自動版式") { model.resetSlide(page, document: document) }
                    .disabled(!model.canEdit)
                Divider()
                Button("移到上一頁") { model.moveObject(block, from: page, by: -1, document: document) }
                    .disabled(!real || block.heading || page == 0)
                Button("移到下一頁") { model.moveObject(block, from: page, by: 1, document: document) }
                    .disabled(!real || block.heading || page + 1 >= model.slides.pages.count)
            }
    }

    private func handle() -> some View {
        // A small square to see, a larger area to grab.
        Rectangle().fill(.white).frame(width: 10, height: 10).overlay(Rectangle().stroke(green, lineWidth: 1.5))
            .frame(width: 24, height: 24).contentShape(Rectangle())
    }

    /// The handle at a point of the slide (in view points), if any.
    private func handle(at p: CGPoint) -> UnitPoint? {
        handles.first { h in
            let x = (base.minX + h.x * base.width) * scale, y = (base.minY + h.y * base.height) * scale
            // Text resizes from anywhere along its side.
            let dy = picture || shape ? abs(p.y - y) : (p.y >= base.minY * scale - 4 && p.y <= base.maxY * scale + 4 ? 0 : 99)
            return abs(p.x - x) <= 12 && dy <= 12
        }
    }

    /// Picks on press; a move starts after a few points, so a click never nudges anything. Pressed
    /// on a handle of the picked object, it resizes instead.
    private func pressAndMove(real: Bool) -> some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .named("slide"))
            .onChanged { value in
                if !pressed {
                    pressed = true
                    let flags = NSEvent.modifierFlags
                    extend = flags.contains(.shift) || flags.contains(.command)
                    if real && alone && picked && !moving && !extend, let h = handle(at: value.startLocation) {
                        resizing = h
                    } else {
                        press(extend)
                    }
                }
                if let h = resizing {
                    resize(h, by: value.translation)
                    return
                }
                guard real, !extend else { return }
                if moved || hypot(value.translation.width, value.translation.height) > 3 {
                    moved = true
                    move(CGSize(width: value.translation.width / scale, height: value.translation.height / scale))
                }
            }
            .onEnded { _ in
                pressed = false
                if resizing != nil {
                    resizing = nil
                    commitResize()
                    return
                }
                if moved { finish() }
                release(moved, extend)
                moved = false
            }
    }

    /// Resize from a corner or side; the opposite corner or side stays exactly where it is.
    /// Pictures follow the pointer along their diagonal, so the size changes smoothly whichever
    /// way the hand moves, and the proportions never change.
    private func resize(_ h: UnitPoint, by translation: CGSize) {
        let sx: CGFloat = h.x < 0.5 ? -1 : 1, sy: CGFloat = h.y < 0.5 ? -1 : 1
        // The fixed corner, and where the grabbed corner is now, in slide points.
        let anchor = CGPoint(x: sx < 0 ? base.maxX : base.minX, y: sy < 0 ? base.maxY : base.minY)
        let corner = CGPoint(x: (sx < 0 ? base.minX : base.maxX) + translation.width / scale,
                             y: (sy < 0 ? base.minY : base.maxY) + translation.height / scale)
        // How far out from the anchor, measured towards the grabbed corner.
        let out = CGPoint(x: sx * (corner.x - anchor.x), y: sy * (corner.y - anchor.y))
        // Room on the slide in that direction.
        let roomX = sx < 0 ? anchor.x : 960 - anchor.x, roomY = sy < 0 ? anchor.y : 540 - anchor.y
        var w = base.width, height = base.height
        if shape {
            // Any proportions, as dragged; never smaller than a fingertip.
            w = min(max(12, out.x), roomX)
            height = min(max(12, out.y), roomY)
        } else if picture {
            let W = max(1, base.width), H = max(1, base.height)
            var t = (out.x * W + out.y * H) / (W * W + H * H)
            t = min(max(t, 16 / min(W, H)), roomX / W, roomY / H)
            w = W * t
            height = H * t
        } else {
            w = min(max(40, out.x), roomX)
        }
        let x = sx < 0 ? anchor.x - w : anchor.x
        let y = picture || shape ? (sy < 0 ? anchor.y - height : anchor.y) : base.minY
        live = CGRect(x: x, y: y, width: w, height: height)
    }

    private func commitResize() {
        guard let rect = live else { return }
        model.placeObject(block, at: rect, document: document)
        // The new size arrives with the plan; until then the object keeps it.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { live = nil }
    }
}

private struct BodyDrag<G: Gesture>: ViewModifier {
    let enabled: Bool
    let gesture: G
    func body(content: Content) -> some View {
        if enabled { content.gesture(gesture) } else { content }
    }
}

/// A Word table on the slide: thin rules, the header row on a light fill.
private struct SlideTable: View {
    let block: SlideBlock
    let scale: CGFloat

    var body: some View {
        let cols = max(1, block.cells.map(\.count).max() ?? 1)
        let size = max(8, block.size * scale)
        VStack(spacing: 0) {
            ForEach(Array(block.cells.enumerated()), id: \.offset) { r, row in
                HStack(alignment: .top, spacing: 0) {
                    ForEach(0..<cols, id: \.self) { c in
                        RichLabel(spans: c < row.count ? row[c] : [], size: size, heading: false)
                            .padding(.horizontal, 5 * scale).padding(.vertical, 3 * scale)
                            .frame(maxWidth: .infinity, alignment: .topLeading)
                            .background(r == 0 ? Color(white: 0.937) : Color.white)
                            .overlay(Rectangle().stroke(Color(white: 0.8), lineWidth: 0.5))
                    }
                }
            }
        }
        .allowsHitTesting(false)
    }
}
