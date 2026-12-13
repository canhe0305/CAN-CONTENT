import AppKit
import SwiftUI

struct SlidesPane: View {
    @Bindable var model: DemoWorkspace

    var body: some View {
        let count = max(1, model.slides.pages.count)
        let active = model.activeSlide
        let picked = model.pickedObject
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Label("Slides", systemImage: "rectangle.on.rectangle")
                    .font(.system(size: 15, weight: .semibold))
                Text("\(model.activeSlide + 1) / \(count)").monospacedDigit().foregroundStyle(muted)
                Spacer()
                Button("新增投影片", systemImage: "plus") { model.appendSlide() }
                    .buttonStyle(.plain).disabled(!model.canWrite)
            }.padding(.horizontal, 20).frame(height: 44).background(paper)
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
                                      picked: picked?.page == page && picked?.document == model.document ? picked?.line : nil)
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
        }.background(shell)
    }
}

private struct SlideCard: View {
    @Bindable var model: DemoWorkspace
    let page: Int
    let document: UUID
    /// Passed in rather than read here, so typing redraws one header, not every slide.
    let active: Bool
    /// The object picked on this slide, if any: passed in so a click elsewhere redraws only the
    /// slides whose selection changes.
    let picked: Int?
    @State private var hovering = false
    @State private var width: CGFloat = 960
    /// Keynote-style: click selects, drag moves, double-click edits text.
    @State private var selected: Int?
    @State private var editing: Int?
    @FocusState private var focused: Int?

    private func measure(_ value: CGFloat) {
        if abs(value - width) > 0.5 { DispatchQueue.main.async { width = value } }
    }

    var body: some View {
        let notes = model.slides.notes(page)
        VStack(alignment: .leading, spacing: 0) {
            slide
            if !notes.isEmpty { notesList(notes) }
        }
    }

    /// Paragraphs kept in Word only: the slide's speaker notes, under it. Click to find one in
    /// Word; put it back on the slide from its menu.
    private func notesList(_ notes: [SlideBlock]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Label("講者備註 · 只在 Word", systemImage: "text.bubble")
                .font(.system(size: 11, weight: .medium)).foregroundStyle(muted)
            ForEach(notes) { note in
                Text(note.runs.map(\.text).joined())
                    .font(.system(size: 12)).foregroundStyle(Color(nsColor: slideInk).opacity(0.75))
                    .lineLimit(3).frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                    .onTapGesture {
                        model.selectionFromSlides = true
                        model.selection = NSRange(location: note.start, length: note.length)
                    }
                    .contextMenu {
                        Button("放回投影片") { model.keepInWord(note, false, document: document) }.disabled(!model.canWrite)
                        Button("在 Word 中選取") { model.selection = NSRange(location: note.start, length: note.length) }
                    }
                    .help("只在 Word 與講者備註中；右鍵可放回投影片")
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.white.opacity(0.55))
        .overlay(Rectangle().stroke(rule, lineWidth: 1).allowsHitTesting(false))
    }

    private var slide: some View {
        let blocks = model.slides.fields(page)
        return Color.white.aspectRatio(16.0 / 9.0, contentMode: .fit)
            .contentShape(Rectangle())
            .onTapGesture { selected = nil; editing = nil; focused = nil }
            .overlay {
                GeometryReader { proxy in
                    let scale = proxy.size.width / 960
                    let _ = measure(proxy.size.width)
                    ZStack(alignment: .topLeading) {
                        ForEach(blocks) { field in
                            if field.role == "image" {
                                let picture = field.imagePath.flatMap { model.media.image($0) }
                                FreeObject(model: model, block: field, page: page, document: document, scale: scale,
                                           base: fitted(field, picture?.size), picture: true,
                                           selected: $selected, editing: $editing) { _ in
                                    if let picture {
                                        Image(nsImage: picture).resizable().interpolation(.medium)
                                    } else {
                                        Label("圖片未載入", systemImage: "photo").foregroundStyle(muted)
                                            .frame(maxWidth: .infinity, maxHeight: .infinity).background(shell)
                                    }
                                }
                            } else {
                                FreeObject(model: model, block: field, page: page, document: document, scale: scale,
                                           base: CGRect(x: field.x, y: field.y, width: field.width, height: field.height),
                                           picture: false, selected: $selected, editing: $editing) { _ in
                                    if field.role == "table" {
                                        SlideTable(block: field, scale: scale)
                                    } else {
                                        object(field, scale: scale)
                                    }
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
            .shadow(color: .black.opacity(0.045), radius: 4, y: 2)
            .dropDestination(for: URL.self) { urls, location in
                guard model.canWrite, document == model.document, !urls.isEmpty, urls.allSatisfy(\.isFileURL) else { return false }
                // Pictures land where they are dropped, all on this slide.
                let scale = 960 / max(1, width)
                model.dropImages(urls, page: page, at: CGPoint(x: location.x * scale, y: location.y * scale))
                return true
            } isTargeted: { hovering = $0 }
            .onExitCommand { editing = nil; focused = nil; selected = nil }
            .onChange(of: selected) { _, line in
                if let line {
                    let next = PickedObject(document: document, page: page, line: line)
                    if model.pickedObject != next { model.pickedObject = next }
                } else if picked != nil { model.pickedObject = nil }
            }
            .onChange(of: picked) { _, line in
                // One selection across all slides.
                if selected != line { selected = line }
            }
            .onChange(of: model.formatEpoch) { _, _ in editing = nil; focused = nil }
            .onChange(of: editing) { _, line in
                // The text field appears first, then takes focus.
                if let line { DispatchQueue.main.async { focused = line } }
            }
            .onChange(of: focused) { _, line in
                guard let line else { editing = nil; return }
                guard let block = blocks.first(where: { $0.line == line }), document == model.document else { return }
                // The caret at the end of the box: the format bar then applies to the whole box.
                let caret = NSRange(location: block.end, length: 0)
                if model.selection != caret { model.selectionFromSlides = true; model.selection = caret }
            }
    }

    @ViewBuilder private func object(_ b: SlideBlock, scale: CGFloat) -> some View {
        let size = max(10, b.size * scale)
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            if b.role == "list" { Text("•") }
            if b.role == "number" { Text("\(b.number).").monospacedDigit() }
            if editing == b.line || b.length == 0 {
                TextField(b.bold ? "輸入標題" : "輸入正文", text: Binding(
                    get: { model.slides.fields(page).first(where: { $0.line == b.line })?.text ?? b.text },
                    set: { model.editSlide(b, value: $0, page: page, document: document) }
                ), axis: .vertical)
                .textFieldStyle(.plain)
                .focused($focused, equals: b.line)
                .disabled(!model.canWrite)
                .accessibilityLabel("第 \(page + 1) 頁，\(b.heading ? "標題" : "正文")")
            } else {
                // Shown as Word formats it; double-click to edit the Markdown.
                RichLabel(spans: b.runs, size: size, heading: b.bold).allowsHitTesting(false)
            }
        }
        .font(.system(size: size, weight: b.bold ? .bold : .regular))
        .padding(.vertical, 3 * scale)
        .background(editing == b.line ? green.opacity(0.06) : Color.clear)
    }
}

/// The picture fitted inside its automatic box, or its placed rectangle.
private func fitted(_ block: SlideBlock, _ size: CGSize?) -> CGRect {
    let box = CGRect(x: block.x, y: block.y, width: block.width, height: block.height)
    guard !block.placed, let size, size.width > 0, size.height > 0 else { return box }
    let w = min(box.width, box.height * size.width / size.height), h = w * size.height / size.width
    return CGRect(x: box.midX - w / 2, y: box.midY - h / 2, width: w, height: h)
}

/// Any object on a slide behaves like a Keynote object: click to select, drag anywhere on it to
/// move, drag a handle to resize (pictures from any corner, keeping their proportions; text from
/// either side, changing its width), double-click text to edit. Releasing beyond the top or bottom
/// edge moves the object to the previous or next slide. The Markdown changes only when a gesture ends.
private struct FreeObject<Content: View>: View {
    @Bindable var model: DemoWorkspace
    let block: SlideBlock
    let page: Int
    let document: UUID
    let scale: CGFloat
    let base: CGRect
    let picture: Bool
    @Binding var selected: Int?
    @Binding var editing: Int?
    @ViewBuilder let content: (CGSize) -> Content
    /// The rectangle while a move or resize is under way, in slide points.
    @State private var live: CGRect?
    @State private var hovering = false
    /// Set during a resize, to show the size.
    @State private var resizing = false

    /// The corners (pictures) or sides (text) that resize, as unit positions on the box.
    private var handles: [UnitPoint] {
        picture ? [.topLeading, .topTrailing, .bottomLeading, .bottomTrailing] : [.leading, .trailing]
    }

    var body: some View {
        let rect = live ?? base
        // Tables and Word image directives are shown here but changed in Word.
        let real = block.length > 0 && model.canWrite && !block.fixed
        let isEditing = editing == block.line
        let isSelected = selected == block.line && !isEditing
        let dragging = live != nil
        content(rect.size)
            .frame(width: rect.width * scale, height: rect.height * scale, alignment: .topLeading)
            .overlay {
                Rectangle()
                    .stroke(green.opacity(isSelected || dragging ? 1 : 0.35), lineWidth: isSelected || dragging ? 1.5 : 1)
                    .opacity(real && (isSelected || dragging || (hovering && !isEditing)) ? 1 : 0)
                    .allowsHitTesting(false)
            }
            .overlay {
                if real && (isSelected || dragging) {
                    GeometryReader { box in
                        ForEach(handles.indices, id: \.self) { k in
                            let h = handles[k]
                            handle()
                                .position(x: h.x * box.size.width, y: h.y * box.size.height)
                                // Before the move gesture of the object under it.
                                .highPriorityGesture(resize(h))
                                .onHover { inside in
                                    if inside { (picture ? NSCursor.crosshair : NSCursor.resizeLeftRight).push() } else { NSCursor.pop() }
                                }
                        }
                    }
                }
            }
            .overlay(alignment: .bottom) {
                if resizing, let r = live {
                    Text("\(Int(r.width.rounded())) × \(Int(r.height.rounded()))")
                        .font(.system(size: 11, weight: .medium).monospacedDigit()).foregroundStyle(.white)
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .background(Capsule().fill(green)).offset(y: 22).allowsHitTesting(false)
                }
            }
            .contentShape(Rectangle())
            .onHover { hovering = $0 }
            .offset(x: rect.minX * scale, y: rect.minY * scale)
            .modifier(BodyDrag(enabled: real && !isEditing, gesture: drag()))
            .onTapGesture(count: 2) {
                guard model.canWrite, !picture, !block.fixed else { return }
                selected = block.line
                editing = block.line
            }
            .onTapGesture {
                if selected != block.line { selected = block.line }
                if editing != block.line { editing = nil }
                // Select the object's text, so the format bar (bold, colour…) changes this box.
                let range = NSRange(location: block.start, length: block.length)
                if block.length > 0, model.selection != range {
                    model.selectionFromSlides = true
                    model.selection = range
                }
            }
            .onChange(of: base) { _, _ in live = nil }
            .contextMenu {
                if block.fixed {
                    Button("在 Word 中編輯") { model.selection = NSRange(location: block.start, length: block.length) }
                } else if !picture {
                    Button("編輯文字") { selected = block.line; editing = block.line }.disabled(!model.canWrite)
                    if !block.bold {
                        Button("只留在 Word（移到講者備註）") { model.keepInWord(block, true, document: document) }
                            .disabled(!real)
                    }
                }
                Button("複製") { selected = block.line; model.pickedObject = PickedObject(document: document, page: page, line: block.line); model.copyObject() }
                Button("剪下") { model.pickedObject = PickedObject(document: document, page: page, line: block.line); model.cutObject() }
                    .disabled(!model.canWrite || (block.fixed && !picture && block.role != "table"))
                Button("刪除") { model.pickedObject = PickedObject(document: document, page: page, line: block.line); model.deleteObject() }
                    .disabled(!model.canWrite || (block.fixed && !picture && block.role != "table"))
                Divider()
                Button("回到自動版式") { model.placeObject(block, at: nil, document: document) }
                    .disabled(!block.placed || !real)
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

    private func drag() -> some Gesture {
        DragGesture(minimumDistance: 2, coordinateSpace: .named("slide"))
            .onChanged { value in
                guard block.length > 0, model.canWrite else { return }
                if selected != block.line { selected = block.line }
                let dx = value.translation.width / scale, dy = value.translation.height / scale
                // Sideways it stays on the slide; up or down it may go past an edge to change slide.
                let x = min(max(0, base.minX + dx), 960 - base.width)
                live = CGRect(x: x, y: base.minY + dy, width: base.width, height: base.height)
            }
            .onEnded { _ in
                guard let rect = live else { return }
                if rect.midY > 560, !block.heading, page + 1 < model.slides.pages.count {
                    model.moveObject(block, from: page, by: 1, document: document)
                    live = nil
                } else if rect.midY < -20, !block.heading, page > 0 {
                    model.moveObject(block, from: page, by: -1, document: document)
                    live = nil
                } else {
                    commit(rect)
                }
            }
    }

    /// Resize from a corner or side; the opposite corner or side stays exactly where it is.
    /// Pictures follow the pointer along their diagonal, so the size changes smoothly whichever
    /// way the hand moves, and the proportions never change.
    private func resize(_ h: UnitPoint) -> some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .named("slide"))
            .onChanged { value in
                if selected != block.line { selected = block.line }
                let sx: CGFloat = h.x < 0.5 ? -1 : 1, sy: CGFloat = h.y < 0.5 ? -1 : 1
                // The fixed corner, and where the grabbed corner is now, in slide points.
                let anchor = CGPoint(x: sx < 0 ? base.maxX : base.minX, y: sy < 0 ? base.maxY : base.minY)
                let corner = CGPoint(x: (sx < 0 ? base.minX : base.maxX) + value.translation.width / scale,
                                     y: (sy < 0 ? base.minY : base.maxY) + value.translation.height / scale)
                // How far out from the anchor, measured towards the grabbed corner.
                let out = CGPoint(x: sx * (corner.x - anchor.x), y: sy * (corner.y - anchor.y))
                // Room on the slide in that direction.
                let roomX = sx < 0 ? anchor.x : 960 - anchor.x, roomY = sy < 0 ? anchor.y : 540 - anchor.y
                var w = base.width, height = base.height
                if picture {
                    let W = max(1, base.width), H = max(1, base.height)
                    var t = (out.x * W + out.y * H) / (W * W + H * H)
                    t = min(max(t, 16 / min(W, H)), roomX / W, roomY / H)
                    w = W * t
                    height = H * t
                } else {
                    w = min(max(40, out.x), roomX)
                }
                let x = sx < 0 ? anchor.x - w : anchor.x
                let y = picture ? (sy < 0 ? anchor.y - height : anchor.y) : base.minY
                live = CGRect(x: x, y: y, width: w, height: height)
                resizing = true
            }
            .onEnded { _ in
                resizing = false
                if let rect = live { commit(rect) }
            }
    }

    private func commit(_ rect: CGRect) {
        model.placeObject(block, at: rect, document: document)
        // The new place arrives with the plan; until then the object stays where it was dropped.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { live = nil }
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
                            .background(r == 0 ? Color(white: 0.937) : Color.clear)
                            .overlay(Rectangle().stroke(Color(white: 0.8), lineWidth: 0.5))
                    }
                }
            }
        }
        .allowsHitTesting(false)
    }
}
