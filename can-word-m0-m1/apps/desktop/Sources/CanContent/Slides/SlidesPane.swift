import AppKit
import SwiftUI
import CanContentKit
import CanContentCore

package struct SlidesPane: View {
    /// The whole pane, or its bar or its slides alone (each drawn on its own while the edge beside
    /// it is dragged: `PaneLayer`).
    package enum Part { case whole, bar, body }
    @Bindable var model: DemoWorkspace
    var part = Part.whole
    package init(model: DemoWorkspace, part: Part = .whole) { (self.model, self.part) = (model, part) }
    /// The slides' size: 1 fits the pane's width.
    @AppStorage("CANSlidesZoom") private var zoom = 1.0

    package var body: some View {
        switch part {
        case .bar: bar
        case .body: slides
        case .whole: VStack(spacing: 0) { bar; slides }
        }
    }

    private var bar: some View {
        let count = max(1, model.slides.pages.count)
        // When the pane is narrower than its commands, they scroll sideways instead of spilling
        // under the document strip and past the window's edge.
        return GeometryReader { box in
            ScrollView(.horizontal, showsIndicators: false) {
                header(count).frame(minWidth: box.size.width)
            }
        }
        .frame(height: 32).background(paper)
    }

    private var slides: some View {
        VStack(spacing: 0) {
            if let warning = model.slides.warning {
                Label(warning, systemImage: "exclamationmark.triangle").font(.caption)
                    .foregroundStyle(.orange).padding(.top, 10)
            }
            SlideList(model: model)
        }
        .background(FieldGrid(ground: slidesGround))
    }

    /// The slides' size: smaller, fit the width, larger (also a pinch on the trackpad).
    private func header(_ count: Int) -> some View {
        let current = model.currentSlide
        return HStack(spacing: 12) {
            Text(String(format: "%02d / %02d", current + 1, count)).font(mono(10.5)).foregroundStyle(muted)
            zoomControls
            Spacer()
            let noSlides = !model.canEdit || model.slides.pages.isEmpty
            Menu {
                ForEach(shapeColours, id: \.1) { name, rgb in
                    Button { model.setBackground(page: current, fill: rgb, document: model.document) } label: {
                        Label { Text(name) } icon: { Image(nsImage: swatch(String(format: "%06X", rgb))) }
                    }
                }
                Divider()
                Button("移除背景") { model.setBackground(page: current, fill: nil, document: model.document) }
                    .disabled(!(model.slides.pages.indices.contains(current)
                                && model.slides.pages[current].contains(where: \.background)))
            } label: { Text("背景").font(.system(size: 12, weight: .medium)) }
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().tint(ink).disabled(noSlides)
            .help("這一頁的背景色（只在投影片，論文不受影響）")
            Menu {
                ForEach(ShapeKind.allCases, id: \.self) { kind in
                    Button(kind.name) { model.addShape(page: current, kind: kind, document: model.document) }
                }
            } label: { Text("形狀").font(.system(size: 12, weight: .medium)) }
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().tint(ink).disabled(noSlides)
            .help("在這一頁加入矩形、圓角矩形、圓形、線條或箭頭，可改顏色、框線、透明度與圖層（只在投影片）")
            Button("文字框") {
                model.addTextBox(page: current, document: model.document)
            }.buttonStyle(ChromeButton()).disabled(!model.canEdit || model.slides.pages.isEmpty)
                .help("在目前這頁新增一個只在投影片上的文字框（不進論文）")
            Button("圖片") { chooseImages() }
                .buttonStyle(ChromeButton()).disabled(!model.canEdit)
                .help("在目前這頁加入圖片")
            Color.clear.frame(width: 8, height: 1)
            HStack(spacing: 2) {
                Button("+ 投影片") {
                    model.insertSlide(after: current, heading: false, document: model.document)
                }
                .buttonStyle(ChromeButton()).disabled(!model.canEdit)
                .help("在第 \(current + 1) 頁後面插入一張新投影片（不更動 Word 論文結構）")
                Menu {
                    Button("在第 \(current + 1) 頁後面插入空白投影片") { model.insertSlide(after: current, heading: false, document: model.document) }
                    Button("在第 \(current + 1) 頁前面插入空白投影片") { model.insertSlide(after: current - 1, heading: false, document: model.document) }
                    Divider()
                    Button("在第 \(current + 1) 頁後面插入章節投影片（加 Word 標題）") { model.insertSlide(after: current, heading: true, document: model.document) }
                    Button("在最後新增投影片") { model.insertSlide(after: max(0, model.slides.pages.count - 1), heading: false, document: model.document) }
                } label: {
                    Image(systemName: "chevron.down").font(.system(size: 9, weight: .semibold)).frame(width: 14, height: 20)
                }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().tint(ink).disabled(!model.canEdit)
                .help("選擇插入新投影片的位置與類型")
            }
            Menu {
                Button("從頭放映") { SlideShow.shared.start(model, from: 0) }
                Button("從這一張放映") { SlideShow.shared.start(model, from: current) }
                Divider()
                Button("排練（講者畫面）") { SlideShow.shared.start(model, from: current, rehearse: true) }
            } label: { Label("放映", systemImage: "play.fill").labelStyle(.titleAndIcon).font(.system(size: 12, weight: .semibold)) }
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().tint(pink)
            .disabled(model.slides.pages.isEmpty)
            .help("全螢幕放映；接上第二個螢幕時，這個螢幕顯示講者畫面（目前、下一張、備註、計時）。→ 下一張、← 上一張、B 黑幕、Esc 結束")
        }.padding(.leading, 16).padding(.trailing, 10).frame(height: 32)
    }

    private var zoomControls: some View {
        HStack(spacing: 2) {
            Button { zoom = max(0.3, (zoom - 0.25).rounded(toPlaces: 2)) } label: { Image(systemName: "minus.magnifyingglass") }
                .help("縮小投影片（觸控板可捏合縮放）")
            Menu {
                ForEach([0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 3.0], id: \.self) { z in
                    Button(z == 1 ? "符合寬度" : "\(Int(z * 100))%") { zoom = z }
                }
            } label: { Text(abs(zoom - 1) < 0.01 ? "符合寬度" : "\(Int((zoom * 100).rounded()))%").font(mono(10.5, .medium)).frame(minWidth: 52) }
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
            Button { zoom = min(3, (zoom + 0.25).rounded(toPlaces: 2)) } label: { Image(systemName: "plus.magnifyingglass") }
                .help("放大投影片")
        }
        .buttonStyle(.plain).foregroundStyle(ink).tint(ink)
    }

    private func chooseImages() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.png, .jpeg, .heic, .tiff]
        panel.allowsMultipleSelection = true
        panel.prompt = "加入投影片"
        guard panel.runModal() == .OK, !panel.urls.isEmpty else { return }
        if model.slides.pages.isEmpty { model.insertImages(panel.urls) }
        else { model.dropImages(panel.urls, page: model.currentSlide, at: CGPoint(x: 480, y: 290)) }
    }
}

/// A width read by gestures and never drawn from: changing it updates nothing.
private final class DrawnWidth {
    var value: CGFloat = 960
}

/// Isolated drag state for one slide card: updated on every pointer move without forcing
/// `SlideCard.body` (or its speaker notes) to recompute.
@MainActor @Observable
private final class SlideDragState {
    var moving: Set<Int> = []
    var offset: CGSize?
    var guideX: CGFloat?
    var guideY: CGFloat?
    /// True once the objects have lifted onto `SlideColumn`'s top-level continuous canvas layer.
    var floating = false
}

struct SlideCard: View {
    @Bindable var model: DemoWorkspace
    let page: Int
    let document: UUID
    /// Passed in rather than read here, so typing redraws one header, not every slide.
    let active: Bool
    /// The objects picked on this slide: passed in so a click elsewhere redraws only the slides
    /// whose selection changes.
    let picked: Set<Int>
    /// Host column providing the continuous cross-slide floating drag layer.
    var columnRef: SlideColumnRef? = nil
    private var column: SlideColumn? { columnRef?.column }
    @State private var hovering = false
    /// How wide the slide is drawn, kept for turning clicks and drags into slide points. Held in a
    /// box, not as state, so a new width does not make the whole card again.
    @State private var drawn = DrawnWidth()
    private var width: CGFloat { drawn.value }
    /// Double-click edits text in place.
    @State private var editing: Int?
    @FocusState private var focused: Int?
    /// Isolated live drag state so dragging never invalidates `SlideCard` or `NotesArea`.
    @State private var drag = SlideDragState()
    /// A drag around objects on the empty slide, to pick them all.
    @State private var marquee: CGRect?

    private func measure(_ value: CGFloat) {
        drawn.value = value
    }

    @State private var prompt = ""
    @State private var addingPrompt = false
    /// The note being edited, by its line.
    @State private var noteEditing: Int?

    var body: some View {
        let notes = model.slides.notes(page)
        let condensed = model.slides.fields(page).filter(\.condensed)
        VStack(alignment: .leading, spacing: 0) {
            slide.overlay(alignment: .topLeading) { objectBar }
            if noteEditing == nil && !addingPrompt {
                drawnNotes(notes, condensed)
            } else {
                notesArea(notes, condensed)
            }
        }
    }

    /// The notes as AppKit draws them, while none of them is being written in.
    private func drawnNotes(_ notes: [SlideBlock], _ condensed: [SlideBlock]) -> some View {
        let lines = NoteLine.lines(model, page)
        var blocks: [Int: SlideBlock] = [:]
        for b in condensed + notes { blocks[b.line] = b }
        let condensedLines = Set(condensed.map(\.line))
        var actions = NotesView.Actions()
        actions.put = { sentence in model.noteToSlide(sentence, page: page, document: document) }
        actions.putFromLine = { line, sentence in
            if let b = blocks[line] {
                model.splitSentenceToSlide(b, sentence: sentence, page: page, document: document)
            } else {
                model.noteToSlide(sentence, page: page, document: document)
            }
        }
        actions.edit = { line in noteEditing = line }
        actions.addPrompt = { addingPrompt = true }
        actions.toggleOwnNotes = { model.setOwnNotes(page, !model.slides.ownNotes(page), document: document) }
        actions.menu = { line in
            guard let b = blocks[line] else { return [] }
            return noteMenuItems(for: b, isCondensed: condensedLines.contains(line))
        }
        actions.sentenceMenu = { line, sentence in
            guard let b = blocks[line] else { return [] }
            return [
                ("把這句拆成獨立文字框", { model.splitSentenceToSlide(b, sentence: sentence, page: page, document: document) }),
                ("在這句前面拆成兩段", { model.splitAtSentence(b, sentence: sentence, after: false, page: page, document: document) }),
                ("在這句後面拆成兩段", { model.splitAtSentence(b, sentence: sentence, after: true, page: page, document: document) }),
                ("編輯這段（改的是論文原文）", { noteEditing = b.line }),
            ]
        }
        return NotesArea(lines: lines, prompt: model.canWrite && document == model.document,
                         canWrite: model.canWrite, canEdit: model.canEdit,
                         ownNotes: model.slides.ownNotes(page), hasWordNotes: model.slides.hasWordNotes(page),
                         actions: actions)
    }

    private func noteMenuItems(for b: SlideBlock, isCondensed: Bool) -> [(String, () -> Void)] {
        if b.only {
            return [("刪除提示", { model.pick(page: page, line: b.line, extend: false); model.deleteObject() })]
        }
        var items: [(String, () -> Void)] = []
        if isCondensed {
            items.append(("投影片顯示全文", { model.setPoint(b, .full, document: document) }))
            if !b.rewritten {
                items.append(("這句留畫布，其餘進備註", { model.splitParagraph(b, mode: .restToNotes, page: page, document: document) }))
            }
            if b.text.contains("\n") {
                items.append(("按換行拆成多個文字框", { model.splitParagraph(b, mode: .lines, page: page, document: document) }))
            }
            if DemoWorkspace.splitSentences(b.text).count >= 2 {
                items.append(("按句子拆成多個文字框", { model.splitParagraph(b, mode: .sentences, page: page, document: document) }))
            }
            items.append(("整段移到講者備註（只在 Word）", { model.keepInWord(b, true, document: document) }))
            items.append(("在 Word 中選取", { select(b) }))
            return items
        }
        items.append(("整段放回投影片", { model.keepInWord(b, false, document: document) }))
        if b.text.contains("\n") {
            items.append(("按換行拆成多段", { model.splitParagraph(b, mode: .lines, page: page, document: document) }))
        }
        if DemoWorkspace.splitSentences(b.text).count >= 2 {
            items.append(("按句子拆成多段", { model.splitParagraph(b, mode: .sentences, page: page, document: document) }))
        }
        items.append(("在 Word 中選取", { select(b) }))
        return items
    }

    /// The buttons for the picked objects, just above the slide (never over its content), lined up
    /// with the objects.
    @ViewBuilder private var objectBar: some View {
        if picked.count >= 1, editing == nil, model.canWrite, document == model.document {
            ObjectBarHost(model: model, drag: drag, page: page, document: document, picked: picked, edit: { editing = $0 })
        }
    }

    /// The slide's speaker notes: the whole of each condensed paragraph, paragraphs kept in Word
    /// only, and the presenter's own notes. Any of them can be put on the slide as a text box.
    private func notesArea(_ notes: [SlideBlock], _ condensed: [SlideBlock]) -> some View {
        let own = model.slides.ownNotes(page)
        let hasWord = model.slides.hasWordNotes(page)
        let visibleCondensed = own ? [] : condensed
        let visibleNotes = own ? notes.filter(\.only) : notes
        let empty = visibleNotes.isEmpty && visibleCondensed.isEmpty
        return VStack(alignment: .leading, spacing: 8) {
            if !empty {
                HStack {
                    Text("講者備註").font(mono(10, .medium)).tracking(0.6).foregroundStyle(muted)
                    Spacer()
                    if model.canWrite && document == model.document && (own || hasWord) {
                        Button(own ? "已隱藏論文備註 · 恢復" : "不用論文備註") {
                            model.setOwnNotes(page, !own, document: document)
                        }.buttonStyle(.plain).font(mono(10, .medium)).foregroundStyle(muted)
                    }
                }
            }
            ForEach(visibleCondensed) { b in
                let rest = b.full.map(\.text).joined()
                if !rest.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || noteEditing == b.line {
                    noteRow(rest, tag: b.rewritten ? "原文" : "其餘", block: b, menu: noteMenuItems(for: b, isCondensed: true))
                }
            }
            ForEach(visibleNotes) { b in
                if b.only {
                    noteRow(DemoWorkspace.commentText(b.text), tag: "提示", block: b, menu: noteMenuItems(for: b, isCondensed: false))
                } else {
                    noteRow(b.runs.map(\.text).joined(), tag: "只在 Word", block: b, menu: noteMenuItems(for: b, isCondensed: false))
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
                HStack {
                    Button { addingPrompt = true } label: {
                        Text("+ 講者提示").font(mono(10.5))
                    }.buttonStyle(.plain).foregroundStyle(muted)
                        .help("寫一句只給自己看的提示，匯出時放進 PowerPoint／Keynote 的講者備註")
                    Spacer()
                    if empty && (own || hasWord) {
                        Button(own ? "已隱藏論文備註 · 恢復" : "不用論文備註") {
                            model.setOwnNotes(page, !own, document: document)
                        }.buttonStyle(.plain).font(mono(10, .medium)).foregroundStyle(muted)
                    }
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, empty && !addingPrompt ? 6 : 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(paper.opacity(empty ? 0.6 : 0.92))
    }

    /// Sentences of a paragraph (shared Chinese & English splitter with abbreviation protection).
    static func sentences(_ text: String) -> [String] {
        DemoWorkspace.splitSentences(text)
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

    private func noteRow(_ text: String, tag: String, block: SlideBlock, menu: [(String, () -> Void)]) -> some View {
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
                        Text(block.only ? "只在講者備註" : "改的是論文原文；按兩次 Return 可拆成獨立段落")
                            .font(.system(size: 10)).foregroundStyle(muted)
                        Spacer()
                        Button("完成") { noteEditing = nil }.controlSize(.small)
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
            } else if block.only {
                Text(text).font(.system(size: 12)).foregroundStyle(ink.opacity(0.75))
                    .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                // A sentence at a time: point at one to split it onto the slide without duplication.
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(Array(Self.sentences(text).enumerated()), id: \.offset) { _, sentence in
                        SentenceRow(text: sentence, enabled: model.canWrite) {
                            model.splitSentenceToSlide(block, sentence: sentence, page: page, document: document)
                        }
                        .contextMenu {
                            Button("把這句拆成獨立文字框") { model.splitSentenceToSlide(block, sentence: sentence, page: page, document: document) }
                            Button("在這句前面拆成兩段") { model.splitAtSentence(block, sentence: sentence, after: false, page: page, document: document) }
                            Button("在這句後面拆成兩段") { model.splitAtSentence(block, sentence: sentence, after: true, page: page, document: document) }
                        }
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }
            // Drawn by SwiftUI, not AppKit controls: a slide has many of these, and AppKit's are
            // measured again whenever the slide is laid out.
            if noteEditing != block.line {
                Button { noteEditing = block.line } label: { Image(systemName: "pencil") }
                    .buttonStyle(.plain).foregroundStyle(muted).disabled(!model.canEdit)
                    .help(block.only ? "編輯提示" : "編輯這段（改的是論文原文）")
            }
            Button { NoteMenu.show(menu) } label: { Image(systemName: "ellipsis").frame(width: 16, height: 16).contentShape(Rectangle()) }
                .buttonStyle(.plain).foregroundStyle(ink)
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
    private func rect(_ b: SlideBlock) -> CGRect { model.drawnRect(b) }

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
                            FreeObject(model: model, block: field, page: page, document: document, scale: scale,
                                       base: base, drag: drag,
                                       picture: picture, shape: field.shape != nil, picked: picked.contains(field.line), alone: picked.count == 1,
                                       editing: $editing,
                                       press: { extend in press(field, extend: extend) },
                                       release: { moved, extend in release(field, moved: moved, extend: extend) },
                                       move: { t in moveBy(t, blocks: blocks, rects: rects) },
                                       finish: { finishMove(blocks: blocks, rects: rects) }) { _ in
                                if field.shape != nil {
                                    ShapeArt(field, scale: scale)
                                } else if picture {
                                    if let image = field.imagePath.flatMap({ model.media.image($0) }) {
                                        Image(nsImage: image).resizable().interpolation(.medium)
                                    } else {
                                        Label("圖片未載入", systemImage: "photo").foregroundStyle(muted)
                                            .frame(maxWidth: .infinity, maxHeight: .infinity).background(shell)
                                    }
                                } else if field.role == "table" {
                                    SlideTable(block: field, scale: scale, boxPoints: base.width, model: model, document: document)
                                } else {
                                    object(field, scale: scale, boxPoints: base.width)
                                }
                            }
                        }
                        DragGuides(drag: drag, marquee: marquee, scale: scale)
                    }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    // Drags are measured on the slide, not on the object that moves under the pointer.
                    .coordinateSpace(name: "slide")
                }
            }
            .clipped()
            .contextMenu {
                Button("在這張後面插入新投影片") { model.insertSlide(after: page, heading: false, document: document) }
                    .disabled(!model.canEdit)
                Button("在這張前面插入新投影片") { model.insertSlide(after: page - 1, heading: false, document: document) }
                    .disabled(!model.canEdit)
                Divider()
                Button("新增文字框") { model.addTextBox(page: page, document: document) }
                    .disabled(!model.canEdit)
                Button("整頁回到自動版式") { model.resetSlide(page, document: document) }
                    .disabled(!model.canEdit)
                Divider()
                Button(model.slides.ownNotes(page) ? "恢復這頁的論文備註" : "這頁不用論文備註（改為自訂文字）") {
                    model.setOwnNotes(page, !model.slides.ownNotes(page), document: document)
                }
                .disabled(!model.canEdit || model.slides.pages.isEmpty)
            }
            .overlay(alignment: .bottomTrailing) {
                Text(String(format: "%02d",page + 1)).font(.system(size: 10, design: .monospaced))
                    .foregroundStyle(muted).padding(10).allowsHitTesting(false)
            }
            .overlay(Rectangle().stroke(hovering ? green : active ? green.opacity(0.55) : Color.clear,
                                        lineWidth: hovering ? 2 : 1).allowsHitTesting(false))
            .dropDestination(for: URL.self) { urls, location in
                guard model.canWrite, document == model.document, !urls.isEmpty, urls.allSatisfy(\.isFileURL) else { return false }
                // Pictures land where they are dropped, all on this slide.
                let scale = 960 / max(1, width)
                model.dropImages(urls, page: page, at: CGPoint(x: location.x * scale, y: location.y * scale))
                return true
            } isTargeted: { hovering = $0 }
            .onExitCommand { editing = nil; focused = nil; model.pick(page: page, line: nil, extend: false) }
            .onChange(of: placement) { _, _ in drag.moving = []; drag.offset = nil; drag.floating = false; SlideDragGate.active = false }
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
    /// centre and margins and to the other objects; ⌘ held moves freely. Once dragged past the top
    /// or bottom edge of this slide, the objects lift onto `SlideColumn`'s continuous canvas layer
    /// and glide smoothly across slides.
    private func moveBy(_ t: CGSize, blocks: [SlideBlock], rects: [Int: CGRect]) {
        guard model.canWrite else { return }
        if drag.moving.isEmpty {
            drag.moving = Set(blocks.filter { (model.pickedLines.contains($0.line) || model.pickedObject?.line == $0.line)
                                              && $0.length > 0 && !$0.fixed }.map(\.line))
            guard !drag.moving.isEmpty else { return }
            SlideDragGate.active = true
        }
        if drag.floating {
            column?.updateCanvasDrag()
            return
        }
        let group = drag.moving.compactMap { rects[$0] }.reduce(CGRect.null) { $0.union($1) }
        guard !group.isNull else { return }
        var dx = min(max(t.width, -group.minX), 960 - group.maxX), dy = t.height
        drag.guideX = nil; drag.guideY = nil
        let movableBlocks = blocks.filter { drag.moving.contains($0.line) && !$0.heading }
        let moved = group.offsetBy(dx: dx, dy: dy)
        if let column, !movableBlocks.isEmpty, (moved.minY < -4 || moved.maxY > 544) {
            drag.floating = true
            drag.guideX = nil; drag.guideY = nil
            column.beginCanvasDrag(page: page, blocks: movableBlocks, rects: rects, look: model.slides.look, currentShift: CGSize(width: dx, height: dy))
            return
        }
        if !NSEvent.modifierFlags.contains(.command) {
            let others = blocks.filter { !drag.moving.contains($0.line) }.compactMap { rects[$0.line] }
            let threshold = 6 / max(0.1, width / 960)
            func snap(_ edges: [CGFloat], _ targets: [CGFloat]) -> (CGFloat, CGFloat)? {
                var best: (CGFloat, CGFloat)?
                for e in edges { for t in targets where abs(t - e) < threshold && abs(t - e) < abs(best?.0 ?? .infinity) { best = (t - e, t) } }
                return best
            }
            let xs: [CGFloat] = [480, 52, 908] + others.flatMap { [$0.minX, $0.midX, $0.maxX] }
            let ys: [CGFloat] = [270, 44, 496] + others.flatMap { [$0.minY, $0.midY, $0.maxY] }
            if let (d, at) = snap([moved.minX, moved.midX, moved.maxX], xs) { dx += d; drag.guideX = at }
            if let (d, at) = snap([moved.minY, moved.midY, moved.maxY], ys) { dy += d; drag.guideY = at }
        }
        drag.offset = CGSize(width: dx, height: dy)
    }

    /// Drop: one edit for the whole group (one undo step). A continuous canvas drag places the
    /// objects exactly where they were dropped on the destination slide (or on a new slide).
    private func finishMove(blocks: [SlideBlock], rects: [Int: CGRect]) {
        SlideDragGate.active = false
        let wasFloating = drag.floating
        let offset = drag.offset
        let movedLines = drag.moving
        drag.guideX = nil; drag.guideY = nil; drag.floating = false
        let group = blocks.filter { movedLines.contains($0.line) }
        if wasFloating, let drop = column?.endCanvasDrag() {
            let movable = group.filter { !$0.heading && !$0.fixed }
            drag.moving = []; drag.offset = nil
            guard !movable.isEmpty else { return }
            if drop.isNewSlide {
                model.moveObjectsToNewSlide(movable, from: page, placements: drop.placements, document: document)
            } else if drop.targetPage != page {
                model.moveObjects(movable, from: page, to: drop.targetPage, placements: drop.placements, document: document)
            } else {
                model.placeObjects(movable.compactMap { b in drop.placements[b.line].map { (b, $0) } }, document: document)
            }
            return
        }
        guard let offset, !movedLines.isEmpty else { drag.moving = []; drag.offset = nil; return }
        model.placeObjects(group.compactMap { b in rects[b.line].map { (b, $0.offsetBy(dx: offset.width, dy: offset.height)) } },
                           document: document)
        // The new places arrive with the plan (see `placement`); this is the fallback.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { drag.moving = []; drag.offset = nil }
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

    /// A text box, laid out on the slide and scaled (`WordsPlan`): the same words on the same lines
    /// at every size of the card. `boxPoints`: its width on the slide.
    @ViewBuilder private func object(_ b: SlideBlock, scale: CGFloat, boxPoints: CGFloat) -> some View {
        let look = model.slides.look
        let plan = WordsPlan(b, look: look, scale: scale, boxPoints: (boxPoints * 100).rounded() / 100)
        let size = plan.size
        let font = Font(plan.font)
        HStack(alignment: .firstTextBaseline, spacing: 0) {
            if let mark = plan.mark {
                Text(AttributedString(mark.text))
                    .fixedSize()
                    .frame(width: plan.indent, alignment: .leading)
                    .alignmentGuide(.firstTextBaseline) { _ in mark.baseline }
            }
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
                }, done: { if editing == b.line { editing = nil } }, split: { left, right, toNotes in
                    let live = model.slides.fields(page).first(where: { $0.line == b.line }) ?? b
                    editing = nil
                    model.splitSlideBox(live, left: left, right: right, restToNotes: toNotes, page: page, document: document)
                })
                .accessibilityLabel("第 \(page + 1) 頁，\(b.heading ? "標題" : "正文")，只改投影片")
            } else {
                // Shown as the slide formats it; double-click to edit.
                RichLabel(spans: b.runs, size: size, heading: b.bold, look: look, align: b.align, scale: scale, wrap: plan.wrap).lined.allowsHitTesting(false)
            }
        }
        .font(font)
        .foregroundStyle(Color(nsColor: slideColor(b.bold ? look.title : look.ink)))
        .padding(.vertical, 3 * scale)
        .background(editing == b.line ? green.opacity(0.06) : Color.clear)
    }
}

/// Hides `ObjectBar` while dragging without making `SlideCard.body` observe `drag.moving`.
private struct ObjectBarHost: View {
    @Bindable var model: DemoWorkspace
    let drag: SlideDragState
    let page: Int
    let document: UUID
    let picked: Set<Int>
    let edit: (Int) -> Void

    var body: some View {
        if drag.moving.isEmpty {
            let chosen = model.slides.fields(page).filter { picked.contains($0.line) }
            if !chosen.isEmpty {
                ObjectBar(model: model, blocks: chosen, page: page, document: document, edit: edit)
                    .fixedSize()
                    .frame(height: ObjectBar.height)
                    .offset(y: -(ObjectBar.height + 6))
            }
        }
    }
}

/// Alignment guides and marquee box, isolated from `SlideCard.body`
/// so dragging updates only this lightweight overlay.
private struct DragGuides: View {
    let drag: SlideDragState
    let marquee: CGRect?
    let scale: CGFloat

    var body: some View {
        let tint = Color(red: 0.93, green: 0.30, blue: 0.45)
        ZStack(alignment: .topLeading) {
            if let x = drag.guideX {
                Rectangle().fill(tint).frame(width: 1, height: 540 * scale).offset(x: x * scale)
            }
            if let y = drag.guideY {
                Rectangle().fill(tint).frame(width: 960 * scale, height: 1).offset(y: y * scale)
            }
            if let m = marquee {
                Rectangle().fill(green.opacity(0.08)).overlay(Rectangle().stroke(green.opacity(0.7), lineWidth: 1))
                    .frame(width: m.width, height: m.height).offset(x: m.minX, y: m.minY)
            }
        }
        .allowsHitTesting(false)
    }
}

/// The buttons for the picked objects, over them: what can be done, without a menu or a shortcut.
struct ObjectBar: View {
    static let height: CGFloat = 32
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
                    let hasLines = b.text.contains("\n")
                    let multiSentence = DemoWorkspace.splitSentences(b.text).count >= 2
                    let canRestToNotes = b.condensed && !b.rewritten
                    if b.role == "body" && (hasLines || multiSentence || canRestToNotes) {
                        divider
                        Menu {
                            if hasLines {
                                Button("按換行拆成多個文字框") { model.splitParagraph(b, mode: .lines, page: page, document: document) }
                            }
                            if multiSentence {
                                Button("按句子拆成多個文字框") { model.splitParagraph(b, mode: .sentences, page: page, document: document) }
                            }
                            if canRestToNotes {
                                Button("這句留畫布，其餘進備註") { model.splitParagraph(b, mode: .restToNotes, page: page, document: document) }
                            }
                        } label: { Text("拆分").font(.system(size: 12, weight: .medium)) }
                        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().tint(ink).padding(.horizontal, 4)
                        .help("把這段拆成多個獨立文字框，或把未上畫布的部分移進講者備註（雙擊編輯時按 ⌘↩ 也可在游標處拆分）")
                    }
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
            ArrangeMenu(model: model, count: blocks.filter { !$0.fixed }.count)
            divider
            item("刪除", "trash") { model.deleteObject() }
                .disabled(blocks.allSatisfy { $0.fixed && $0.role != "image" && $0.role != "table" })
        }
        .padding(3)
        .background(RoundedRectangle(cornerRadius: min(corner, 10), style: .continuous).fill(paper2))
        .foregroundStyle(ink)
        .font(mono(10.5, .medium))
    }

    private var divider: some View { Color.clear.frame(width: 8, height: 16) }

    /// Colour, outline, border, opacity and layer of the picked shapes.
    @ViewBuilder private func shapeControls(_ shapes: [SlideBlock]) -> some View {
        let first = shapes[0].shape ?? SlideShape(fill: 0xFFFFFF)
        let lines = shapes.allSatisfy { $0.shape?.line == true }
        let set = { (change: @escaping (inout SlideShape) -> Void) in model.setShapes(shapes, document: document, change) }
        Menu {
            ForEach(shapeColours, id: \.1) { name, rgb in
                Button { set { $0.fill = rgb } } label: {
                    Label { Text(name) } icon: { Image(nsImage: swatch(String(format: "%06X", rgb))) }
                }
            }
        } label: {
            Label { Text(lines ? "線色" : "填色") } icon: { Image(nsImage: swatch(String(format: "%06X", first.fill))) }.labelStyle(.titleAndIcon)
        }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().tint(ink).padding(.horizontal, 6).help(lines ? "線條的顏色" : "形狀的顏色")
        if lines {
            Menu {
                ForEach([1, 2, 3, 4, 6, 8, 12], id: \.self) { w in
                    Button("\(w) pt") { set { $0.weight = w } }
                }
            } label: { Text("粗細 \(first.weight > 0 ? first.weight : 3)") }
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().tint(ink).padding(.horizontal, 4).help("線條粗細")
            divider
            segment("線", on: !first.arrow) { set { $0.arrow = false } }
            segment("→", on: first.arrow && !first.back) { set { $0.arrow = true; $0.back = false } }.help("箭頭在終點")
            segment("←", on: first.arrow && first.back) { set { $0.arrow = true; $0.back = true } }.help("箭頭在起點")
            if shapes.contains(where: { $0.width >= 6 && $0.height >= 6 }) {
                segment("翻轉", on: first.flip) { set { $0.flip.toggle() } }.help("斜線改成另一個方向")
            }
        } else {
            divider
            segment("矩形", on: !first.ellipse && !first.round) { set { $0.ellipse = false; $0.round = false } }
            segment("圓角", on: first.round && !first.ellipse) { set { $0.ellipse = false; $0.round = true } }
            segment("圓形", on: first.ellipse) { set { $0.ellipse = true; $0.round = false } }
            Menu {
                Button("無框線") { set { $0.stroke = nil } }
                Divider()
                ForEach(shapeColours, id: \.1) { name, rgb in
                    Button { set { $0.stroke = rgb; if $0.weight == 0 { $0.weight = 2 } } } label: {
                        Label { Text(name) } icon: { Image(nsImage: swatch(String(format: "%06X", rgb))) }
                    }
                }
                Divider()
                ForEach([1, 2, 4, 8], id: \.self) { w in
                    Button("粗細 \(w) pt") { set { $0.weight = w; if $0.stroke == nil { $0.stroke = 0x121214 } } }
                }
            } label: { Text(first.stroke == nil ? "框線" : "框線 \(max(1, first.weight))") }
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().tint(ink).padding(.horizontal, 4).help("框線顏色與粗細")
        }
        Menu {
            ForEach([100, 80, 60, 40, 20], id: \.self) { a in
                Button("\(a)%") { set { $0.alpha = a } }
            }
        } label: { Text("透明 \(100 - first.alpha)%") }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().tint(ink).padding(.horizontal, 4).help("不透明度")
        divider
        // Layers: under the text or over it, then up and down among the shapes.
        segment("文字後", on: !first.front) { set { $0.front = false } }
            .help("放在文字和圖片後面")
        segment("文字前", on: first.front) { set { $0.front = true } }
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
                Text("拆成文字框").font(mono(10, .medium))
            }
            .buttonStyle(.plain).foregroundStyle(green)
            .opacity(hovering && enabled ? 1 : 0).disabled(!enabled)
            .help("把這句從這段拆出來成為獨立文字框（右鍵有更多拆分選項）")
        }
        .padding(.horizontal, 4).padding(.vertical, 1)
        .background(RoundedRectangle(cornerRadius: 4).fill(hovering ? green.opacity(0.07) : .clear))
        .onHover { hovering = $0 }
    }
}

/// A note's menu, opened under the pointer when its button is clicked.
@MainActor enum NoteMenu {
    final class Item: NSMenuItem {
        var run: () -> Void = {}
        @objc func fire() { run() }
    }

    static func show(_ items: [(String, () -> Void)]) {
        let menu = NSMenu()
        for (title, run) in items {
            let item = Item(title: title, action: #selector(Item.fire), keyEquivalent: "")
            item.target = item
            item.run = run
            menu.addItem(item)
        }
        guard let window = NSApp.keyWindow ?? NSApp.mainWindow, let view = window.contentView else { return }
        let at = view.convert(window.mouseLocationOutsideOfEventStream, from: nil)
        menu.popUp(positioning: nil, at: at, in: view)
    }
}

/// Colours for shapes and backgrounds: the app's print colours, then quiet ones.
let shapeColours: [(String, Int)] = [
    ("粉紅", 0xFF3D8F), ("橘", 0xFF6B2B), ("黃", 0xFAE040), ("萊姆", 0xDBF547), ("綠", 0x2EB36B),
    ("天藍", 0x8CC7FF), ("藍", 0x5473FA), ("墨黑", 0x121214), ("深灰", 0x5F5F5C), ("淺灰", 0xD5D5D1),
    ("米白", 0xF4F3F0), ("白", 0xFFFFFF),
]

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
    let drag: SlideDragState
    let picture: Bool
    /// A coloured shape: resized freely from its corners.
    let shape: Bool
    let picked: Bool
    /// The only object picked: it shows resize handles.
    let alone: Bool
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
        let moving = drag.moving.contains(block.line)
        let shifted = moving ? (drag.offset.map { base.offsetBy(dx: $0.width, dy: $0.height) } ?? base) : base
        let rect = live ?? shifted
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
                    .opacity(real && !drag.floating && (active || (hovering && !isEditing)) ? 1 : 0)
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
                    if block.role == "table" { Text("雙擊儲存格即可改字") }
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
                        if block.role == "body" {
                            let hasLines = block.text.contains("\n")
                            let multiSentence = DemoWorkspace.splitSentences(block.text).count >= 2
                            let canRestToNotes = block.condensed && !block.rewritten
                            if hasLines || multiSentence || canRestToNotes {
                                Menu("拆分段落") {
                                    if hasLines {
                                        Button("按換行拆成多個文字框") { model.splitParagraph(block, mode: .lines, page: page, document: document) }
                                    }
                                    if multiSentence {
                                        Button("按句子拆成多個文字框") { model.splitParagraph(block, mode: .sentences, page: page, document: document) }
                                    }
                                    if canRestToNotes {
                                        Button("這句留畫布，其餘進備註") { model.splitParagraph(block, mode: .restToNotes, page: page, document: document) }
                                    }
                                }.disabled(!real)
                            }
                        }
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
                Button(model.slides.ownNotes(page) ? "恢復這頁的論文備註" : "這頁不用論文備註（改為自訂文字）") {
                    model.setOwnNotes(page, !model.slides.ownNotes(page), document: document)
                }
                .disabled(!model.canEdit || model.slides.pages.isEmpty)
                Divider()
                let moveGroup: [SlideBlock] = picked && model.pickedLines.count > 1
                    ? model.slides.fields(page).filter { model.pickedLines.contains($0.line) && !$0.heading && !$0.fixed }
                    : (block.heading || block.fixed ? [] : [block])
                Button("移到上一頁") { model.moveObjects(moveGroup, from: page, to: page - 1, avoidOverlap: true, document: document) }
                    .disabled(!real || moveGroup.isEmpty || page == 0)
                Button("移到下一頁") { model.moveObjects(moveGroup, from: page, to: page + 1, avoidOverlap: true, document: document) }
                    .disabled(!real || moveGroup.isEmpty || page + 1 >= model.slides.pages.count)
                Button("移到新投影片") { model.moveObjectsToNewSlide(moveGroup, from: page, document: document) }
                    .disabled(!real || moveGroup.isEmpty)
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
                    if real && alone && picked && !drag.moving.contains(block.line) && !extend, let h = handle(at: value.startLocation) {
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

/// A Word table on the slide: thin rules, the header row on a light fill. A double-click types into
/// a cell (`FreeObject`); the words go to the paper's table, so Word shows them too.
struct SlideTable: View {
    let block: SlideBlock
    let scale: CGFloat
    /// The table's width on the slide, in slide points: its words wrap in slide points, at the same
    /// words at every size of the card, in the size the user set (no smallest size on screen).
    let boxPoints: CGFloat
    /// Given on the slide being edited; the slide pictures leave it out.
    var model: DemoWorkspace? = nil
    var document: UUID? = nil
    /// Where each cell is, in the table's own points, for finding the cell under a double-click.
    @MainActor static var cellFrames: [Int: [CellFrame]] = [:]

    var body: some View {
        let cols = max(1, block.cells.map(\.count).max() ?? 1)
        let size = Self.points(block) * scale
        let wrap = Self.wrap(block, boxPoints)
        let rows = Self.rows(block, boxPoints)
        let now = model?.tableCellEditing.flatMap { $0.line == block.line ? ($0.row, $0.column) : nil }
        VStack(spacing: 0) {
            ForEach(Array(block.cells.enumerated()), id: \.offset) { r, row in
                // Each row as tall as on the slide, scaled: the rows are where they are at every size.
                HStack(alignment: .top, spacing: 0) {
                    ForEach(0..<cols, id: \.self) { c in
                        Group {
                            if let now, now == (r, c) {
                                CellField(start: c < row.count ? row[c].map(\.text).joined() : "", size: size,
                                          colour: c < row.count ? Self.colour(row[c]) : nil,
                                          done: { words in
                                              if let words { commit(r, c, words) }
                                              end()
                                          })
                            } else {
                                RichLabel(spans: c < row.count ? row[c] : [], size: size, heading: false, scale: scale, wrap: wrap)
                            }
                        }
                        .padding(.horizontal, 5 * scale).padding(.vertical, 3 * scale)
                        .frame(maxWidth: .infinity, alignment: .topLeading)
                        .background(r == 0 ? Color(white: 0.937) : Color.white)
                        .overlay(Rectangle().stroke(Color(white: 0.8), lineWidth: 0.5))
                        .background(GeometryReader { g in
                            Color.clear.preference(key: CellFrames.self, value: [CellFrame(row: r, column: c, frame: g.frame(in: .named("slideTable")))])
                        })
                    }
                }
                .frame(height: rows.indices.contains(r) ? rows[r] * scale : nil, alignment: .top)
            }
        }
        .coordinateSpace(name: "slideTable")
        .onPreferenceChange(CellFrames.self) { [line = block.line, live = model != nil] frames in
            // Only the slide being edited; its pictures (the strip) are other sizes.
            if live { MainActor.assumeIsolated { Self.cellFrames[line] = frames } }
        }
        .allowsHitTesting(now != nil)
        // Behind the table, where it is never in the way of a click: it only watches them.
        .background {
            if let model, let document, model.canWrite {
                SecondClick { at in
                    guard let cell = Self.cellFrames[block.line]?.first(where: { $0.frame.contains(at) }) else { return }
                    if let now = model.tableCellEditing, now.line == block.line, now.row == cell.row, now.column == cell.column { return }
                    guard document == model.document else { return }
                    model.tableCellEditing = (block.line, cell.row, cell.column)
                    if let words = model.tableCell(block, row: cell.row, column: cell.column) {
                        model.selectionFromSlides = true
                        model.selection = words
                    }
                }
                .allowsHitTesting(false)
            }
        }
    }

    private func commit(_ r: Int, _ c: Int, _ typing: String) {
        guard let model, let document, model.tableCellEditing.map({ $0.line == block.line && $0.row == r && $0.column == c }) == true else { return }
        model.editTableCell(block, row: r, column: c, plain: typing, document: document)
        // The cell's words stay the selection, so the format bar changes them.
        if let words = model.tableCell(block, row: r, column: c) { model.selectionFromSlides = true; model.selection = words }
    }

    /// The cells' size, in slide points.
    nonisolated static func points(_ block: SlideBlock) -> CGFloat { (block.size * 100).rounded() / 100 }

    private struct RowsKey: Hashable { let cells: [[[SlideSpan]]]; let points: CGFloat; let wrap: CGFloat }
    @MainActor private static var rowsKnown: [RowsKey: [CGFloat]] = [:]

    /// Each row's height on the slide, in slide points: its tallest cell's words, and 3 points above
    /// and below them. Both cards place the rows by these, scaled, so no row is further down at one
    /// size than at another.
    @MainActor static func rows(_ block: SlideBlock, _ boxPoints: CGFloat) -> [CGFloat] {
        let key = RowsKey(cells: block.cells, points: points(block), wrap: wrap(block, boxPoints))
        if let known = rowsKnown[key] { return known }
        let cols = max(1, block.cells.map(\.count).max() ?? 1)
        let rows = block.cells.map { row in
            (0..<cols).map { c in
                WordsKit(slideWords(c < row.count ? row[c] : [], points: key.points, heading: false, look: .plain, align: nil)).lay(key.wrap)
            }.max().map { $0 + 6 } ?? 6
        }
        if rowsKnown.count > 500 { rowsKnown = [:] }
        rowsKnown[key] = rows
        return rows
    }

    /// The width a cell's words wrap at, in slide points: the column, less 5 points each side.
    nonisolated static func wrap(_ block: SlideBlock, _ boxPoints: CGFloat) -> CGFloat {
        let cols = max(1, block.cells.map(\.count).max() ?? 1)
        return max(1, ((boxPoints * 100).rounded() / 100) / CGFloat(cols) - 10 - SlideWords.inset * 2)
    }

    /// The colour the words of a cell share, if they do.
    static func colour(_ spans: [SlideSpan]) -> NSColor? {
        let colours = Set(spans.filter { !$0.text.isEmpty }.map(\.color))
        guard colours.count == 1, let rgb = colours.first ?? nil else { return nil }
        return NSColor(srgbRed: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255, blue: CGFloat(rgb & 255) / 255, alpha: 1)
    }

    private func end() {
        if let model, model.tableCellEditing?.line == block.line { model.tableCellEditing = nil }
    }
}

/// Typing in a table cell on a slide: the caret after the words, Return or a click elsewhere keeps
/// them (`done` with the words), Esc leaves the cell as it was (`done` with nil).
private struct CellField: NSViewRepresentable {
    let start: String
    let size: CGFloat
    /// The cell's words' colour, when they share one: they keep it while typed.
    let colour: NSColor?
    let done: (String?) -> Void

    final class Field: NSTextField, NSTextFieldDelegate {
        var done: ((String?) -> Void)?
        private var finished = false
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            guard let window, !finished else { return }
            DispatchQueue.main.async { [weak self] in
                guard let self, self.window === window, window.makeFirstResponder(self) else { return }
                self.currentEditor()?.selectedRange = NSRange(location: (self.stringValue as NSString).length, length: 0)
            }
        }
        func control(_ control: NSControl, textView: NSTextView, doCommandBy selector: Selector) -> Bool {
            if selector == #selector(NSResponder.cancelOperation(_:)) { finish(nil); return true }
            if selector == #selector(NSResponder.insertNewline(_:)) { finish(stringValue); return true }
            return false
        }
        func controlTextDidEndEditing(_ note: Notification) { finish(stringValue) }
        private func finish(_ words: String?) {
            guard !finished else { return }
            finished = true
            done?(words)
        }
    }

    func makeNSView(context: Context) -> Field {
        let field = Field(string: start)
        field.isBordered = false
        field.drawsBackground = false
        field.focusRingType = .none
        field.font = .systemFont(ofSize: size)
        field.textColor = colour ?? .black
        field.lineBreakMode = .byClipping
        field.cell?.isScrollable = true
        field.delegate = field
        return field
    }
    func updateNSView(_ field: Field, context: Context) {
        field.done = done
        if field.font?.pointSize != size { field.font = .systemFont(ofSize: size) }
    }
}

/// Takes the second click of a double-click on the table and lets every other click through to the
/// object's own gestures (pick, move, menu). Watched in AppKit, before the window routes it: the
/// first click picks the table, and AppKit sends the second where the first went, and the view
/// drawn again for the pick would lose a SwiftUI double-tap half way.
private struct SecondClick: NSViewRepresentable {
    let action: (CGPoint) -> Void
    final class Catcher: NSView {
        var action: ((CGPoint) -> Void)?
        nonisolated(unsafe) private var monitor: Any?
        override var isFlipped: Bool { true }
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
        deinit { if let monitor { NSEvent.removeMonitor(monitor) } }
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            // Taken off the window (the view goes): the watching ends with it.
            if let monitor { NSEvent.removeMonitor(monitor); self.monitor = nil }
            guard window != nil else { return }
            monitor = NSEvent.addLocalMonitorForEvents(matching: .leftMouseDown) { [weak self] event in
                guard let self, event.clickCount == 2, event.window === self.window, !self.isHiddenOrHasHiddenAncestor else { return event }
                let at = self.convert(event.locationInWindow, from: nil)
                guard self.bounds.contains(at) else { return event }
                // A double-click in the cell being typed in selects a word there.
                if let editor = self.window?.firstResponder as? NSView, editor.isDescendant(of: self.superview ?? self) { return event }
                self.action?(at)
                return nil
            }
        }
    }
    func makeNSView(context: Context) -> Catcher { Catcher() }
    func updateNSView(_ view: Catcher, context: Context) { view.action = action }
}

struct CellFrame: Equatable { let row: Int; let column: Int; let frame: CGRect }

struct CellFrames: PreferenceKey {
    static let defaultValue: [CellFrame] = []
    static func reduce(value: inout [CellFrame], nextValue: () -> [CellFrame]) { value += nextValue() }
}

/// Line up the picked objects with each other (one picked: with the slide), or spread three or
/// more evenly.
struct ArrangeMenu: View {
    @Bindable var model: DemoWorkspace
    let count: Int

    var body: some View {
        Menu {
            Section(count > 1 ? "彼此對齊" : "對齊投影片") {
                Button("靠左") { model.arrangePicked(.left) }
                Button("水平置中") { model.arrangePicked(.centerX) }
                Button("靠右") { model.arrangePicked(.right) }
                Divider()
                Button("靠上") { model.arrangePicked(.top) }
                Button("垂直置中") { model.arrangePicked(.centerY) }
                Button("靠下") { model.arrangePicked(.bottom) }
            }
            Section("平均分布（三個以上）") {
                Button("水平平均分布") { model.arrangePicked(.spreadX) }.disabled(count < 3)
                Button("垂直平均分布") { model.arrangePicked(.spreadY) }.disabled(count < 3)
            }
        } label: { Text("排列").font(.system(size: 12, weight: .medium)) }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().tint(ink).padding(.horizontal, 4)
        .disabled(count == 0)
        .help(count > 1 ? "選取的物件彼此對齊或平均分布" : "物件對齊投影片的邊或中間；多選（⇧ 點選或拖曳框選）可彼此對齊")
    }
}

extension Double {
    func rounded(toPlaces places: Int) -> Double {
        let k = pow(10, Double(places))
        return (self * k).rounded() / k
    }
}

/// The slides in order, small, down the side: click to go to one, drag to reorder, and copy or
/// remove a whole slide from its menu.
package struct SlideStrip: View {
    package static let width: CGFloat = 156
    @Bindable var model: DemoWorkspace
    let active: Int
    @State private var target: Int?
    package init(model: DemoWorkspace, active: Int) { (self.model, self.active) = (model, active) }
    @Environment(\.belowFold) private var fold

    package var body: some View {
        let count = model.slides.pages.count
        GeometryReader { proxy in
        let below = (proxy.size.height * fold / (1 + fold)).rounded()
        ScrollViewReader { reader in
            ScrollView {
                // Lazy, at a fixed size: only the thumbnails in view are drawn, and none is measured.
                LazyVStack(spacing: 10) {
                    ForEach(0..<count, id: \.self) { page in
                        HStack(alignment: .top, spacing: 6) {
                            Text("\(page + 1)").font(mono(10, .medium)).foregroundStyle(page == active ? ink : muted)
                                .frame(width: 18, alignment: .trailing)
                            SlideRender(model: model, page: page)
                                .frame(width: 114, height: 114 * 9 / 16)
                                .overlay(Rectangle().stroke(page == active ? pink : Color.clear, lineWidth: 2))
                                .overlay(alignment: .top) {
                                    if target == page { Rectangle().fill(pink).frame(height: 3).offset(y: -6) }
                                }
                        }
                        .contentShape(Rectangle())
                        .onTapGesture { model.goToSlide(page) }
                        .draggable(String(page)) {
                            SlideRender(model: model, page: page).frame(width: 120)
                        }
                        .dropDestination(for: String.self) { items, _ in
                            target = nil
                            guard model.canWrite, let from = items.first.flatMap(Int.init), from != page else { return false }
                            return model.moveSlide(from, to: page)
                        } isTargeted: { inside in target = inside ? page : (target == page ? nil : target) }
                        .contextMenu {
                            Button("放映這一張起") { SlideShow.shared.start(model, from: page) }
                            Divider()
                            Button("在這張後面插入新投影片") { model.insertSlide(after: page, heading: false, document: model.document) }
                            Button("在這張前面插入新投影片") { model.insertSlide(after: page - 1, heading: false, document: model.document) }
                            Divider()
                            Button("上移") { model.moveSlide(page, to: page - 1) }.disabled(page == 0)
                            Button("下移") { model.moveSlide(page, to: page + 1) }.disabled(page == count - 1)
                            Button("複製這一張") { model.duplicateSlide(page) }
                            Button(model.slides.ownNotes(page) ? "恢復這頁的論文備註" : "這頁不用論文備註（改為自訂文字）") {
                                model.setOwnNotes(page, !model.slides.ownNotes(page), document: model.document)
                            }
                            Divider()
                            Button("刪除這一張（連同 Word 段落）") { model.deleteSlide(page) }
                        }
                        .disabled(!model.canEdit)
                        .id(page)
                    }
                }
                .padding(.vertical, 14).padding(.leading, 6).padding(.trailing, 12)
            }
            .contentMargins(.bottom, below, for: .scrollContent)
            .contentMargins(.bottom, below, for: .scrollIndicators)
            // In the middle of what is in sight, above the fold.
            .onChange(of: active) { _, next in withAnimation { reader.scrollTo(next, anchor: UnitPoint(x: 0.5, y: 0.5 / (1 + fold))) } }
        }
        }
        .frame(width: Self.width)
        .background(paper.opacity(0.7))
    }
}

