import SwiftUI

struct FreeFormPane: View {
    @Bindable var model: DemoWorkspace
    @State private var active = Cell(row: 0, col: 0)

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(model.mode == .table ? "表格" : "畫布").font(.title3.weight(.semibold))
                Text("全部內容").foregroundStyle(muted)
                Spacer()
                Button("引用片段") { Task { await model.switchLinkedForm(model.mode) } }
                    .disabled(model.dirty)
                    .help("儲存後查看手動引用的片段")
            }.padding(.horizontal, 16).frame(height: 48)
            rule.frame(height: 1)
            if model.mode == .table {
                EditableGrid(model: model, active: $active)
            } else {
                EditableCanvas(model: model, active: $active)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(paper).layoutPriority(1)
        .disabled(!model.canWrite)
    }
}

private struct EditableGrid: View {
    @Bindable var model: DemoWorkspace
    @Binding var active: Cell
    @FocusState private var focus: Cell?
    @State private var extraCols = 0
    @State private var extraRows = 0

    var body: some View {
        let cols = max(6 + extraCols, model.sheet.width + 2 + extraCols)
        let rows = max(24 + extraRows, model.sheet.height + 4 + extraRows)
        VStack(spacing: 0) {
            HStack {
                Text(active.label).font(.system(.caption, design: .monospaced).bold())
                    .foregroundStyle(green).frame(minWidth: 32)
                TextField("輸入內容", text: binding(active)).textFieldStyle(.plain)
                    .accessibilityLabel("編輯 \(active.label)")
                Button("貼上區域") {
                    if let text = NSPasteboard.general.string(forType: .string) {
                        model.editCell(active, text: text)
                    }
                }.help("從目前儲存格開始貼上，以換行與 Tab 分隔行列")
                Button("加欄", systemImage: "rectangle.split.3x1") { extraCols += 4 }
                    .labelStyle(.iconOnly).help("向右擴展四欄")
                Button("加行", systemImage: "rectangle.split.1x2") { extraRows += 20 }
                    .labelStyle(.iconOnly).help("向下擴展二十行")
            }.padding(.horizontal, 10).frame(height: 40)
            rule.frame(height: 1)
            ScrollViewReader { reader in
                ScrollView([.horizontal, .vertical]) {
                    LazyVStack(alignment: .leading, spacing: 1, pinnedViews: [.sectionHeaders]) {
                        Section {
                            ForEach(0..<rows, id: \.self) { r in
                                LazyHStack(spacing: 1) {
                                    heading(String(r + 1), active.row == r, 44)
                                    ForEach(0..<cols, id: \.self) { c in
                                        let cell = Cell(row: r, col: c)
                                        TextField("", text: binding(cell))
                                            .textFieldStyle(.plain)
                                            .focused($focus, equals: cell)
                                            .accessibilityLabel(cell.label)
                                            .padding(.horizontal, 8)
                                            .frame(width: 168, height: 32)
                                            .background(paper)
                                            .overlay {
                                                if cell == active {
                                                    Rectangle().strokeBorder(green, lineWidth: 1.5)
                                                        .allowsHitTesting(false)
                                                }
                                            }
                                            .contentShape(Rectangle())
                                            .simultaneousGesture(TapGesture().onEnded { focus = cell })
                                            .onSubmit {
                                                let next = Cell(row: r + 1, col: c)
                                                if r + 1 == rows { extraRows += 20 }
                                                reader.scrollTo(next)
                                                Task { @MainActor in focus = next }
                                            }
                                            .id(cell)
                                    }
                                }.frame(width: 44 + CGFloat(cols) * 169, height: 32)
                            }
                        } header: {
                            LazyHStack(spacing: 1) {
                                heading("", false, 44)
                                ForEach(0..<cols, id: \.self) { c in
                                    heading(Cell.column(c), active.col == c, 168)
                                }
                            }.frame(width: 44 + CGFloat(cols) * 169, height: 32).background(rule)
                        }
                    }.background(rule)
                }.onAppear { reader.scrollTo(active) }
            }
            HStack {
                Text("按行顯示原文，Tab 分欄。編輯會同步到文字與畫布。")
                Spacer()
            }.font(.caption).foregroundStyle(muted).padding(10)
        }
        .onChange(of: focus) { _, cell in if let cell { active = cell } }
    }

    private func binding(_ cell: Cell) -> Binding<String> {
        Binding(get: { model.sheet.value(cell) }, set: { model.editCell(cell, text: $0) })
    }

    private func heading(_ text: String, _ highlighted: Bool, _ width: CGFloat) -> some View {
        Text(text).font(.system(.caption, design: .monospaced))
            .foregroundStyle(highlighted ? green : muted)
            .frame(width: width, height: 32).background(highlighted ? selected : shell)
    }
}

private struct EditableCanvas: View {
    @Bindable var model: DemoWorkspace
    @Binding var active: Cell
    @FocusState private var focus: Cell?
    @State private var pending: BoxPosition?
    @State private var selectedPage = 0

    var body: some View {
        let boxes = projection()
        let pages = Set(boxes.map(\.page) + [0]).sorted()
        let page = pages.contains(selectedPage) ? selectedPage : 0
        let visible = boxes.filter { $0.page == page }
        VStack(spacing: 10) {
            HStack {
                Picker("頁面", selection: Binding(get: { page }, set: {
                    focus = nil
                    pending = nil
                    selectedPage = $0
                    model.activeCanvasPage = $0
                })) {
                    ForEach(pages, id: \.self) { Text("第 \($0 + 1) 頁").tag($0) }
                }.labelsHidden().frame(width: 108)
                Spacer()
                Button("自動排列") { model.resetPositions() }
                    .disabled(model.positions.isEmpty).help("清除所有頁面的手動位置")
                Button("新增頁面") { add(page: (pages.last ?? 0) + 1, x: 60, y: 30) }
                Button("文字框", systemImage: "plus") {
                    for i in 0..<8 {
                        let (x, y) = BoxPosition.slot(i)
                        if !visible.contains(where: { abs($0.x - x) < 700 && abs($0.y - y) < 180 }) {
                            add(page: page, x: x, y: y)
                            return
                        }
                    }
                    add(page: (pages.last ?? 0) + 1, x: 60, y: 30)
                }
            }.controlSize(.small)
            GeometryReader { proxy in
                let scale = max(0.01, min(proxy.size.width / 1600, proxy.size.height / 900))
                ZStack(alignment: .topLeading) {
                    Color.white.contentShape(Rectangle())
                        .onTapGesture(count: 2) { point in
                            add(page: page, x: Int(point.x / scale) - 50, y: Int(point.y / scale) - 60)
                        }
                        .onTapGesture { focus = nil; pending = nil }
                    ForEach(visible) { item in
                        EditableBox(item: item, scale: scale, focus: $focus,
                                    picture: DraftImages.path(model.sheet.value(item.id)).flatMap { model.media.image($0) },
                                    text: Binding(get: { model.sheet.value(item.id) }, set: { value in
                            let isNew = pending?.id == item.id
                            model.editCell(item.id, text: value, position: isNew ? item : nil)
                            if isNew && !model.sheet.value(item.id).isEmpty { pending = nil }
                        })) { moved in
                            if pending?.id == moved.id { pending = moved }
                            else { model.moveBox(moved) }
                        }.zIndex(item.id == focus || item.id == pending?.id ? 2 : 1)
                    }
                }
                .frame(width: 1600 * scale, height: 900 * scale)
                .dropDestination(for: URL.self) { urls, point in
                    guard !urls.isEmpty else {return false}
                    model.activeCanvasPage = page
                    model.insertImages(urls,point:CGPoint(x:point.x/scale,y:point.y/scale))
                    return true
                }
                .clipped().shadow(color: .black.opacity(0.1), radius: 8, y: 3)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            Text("拖入圖片，或雙擊空白處新增文字框。拖動左側把手移位。")
                .font(.caption).foregroundStyle(muted)
        }
        .padding(14).background(shell)
        .onChange(of: page, initial:true) { _, current in model.activeCanvasPage = current }
        .onAppear { selectedPage = boxes.first(where: { $0.id == active })?.page ?? 0 }
        .onChange(of: focus) { _, cell in
            if let cell { active = cell }
            if let pending, let cell, cell != pending.id { self.pending = nil }
        }
    }

    private func projection() -> [BoxPosition] {
        var boxes = model.sheet.boxes(model.positions, editing: focus)
        if let pending {
            boxes.removeAll { $0.id == pending.id }
            boxes.append(pending)
        }
        return boxes
    }

    private func add(page: Int, x: Int, y: Int) {
        let cell = Cell(row: model.sheet.nextRow, col: 0)
        selectedPage = page
        pending = BoxPosition(cell, page: page, x: x, y: y)
        Task { @MainActor in focus = cell }
    }
}

private struct EditableBox: View {
    let item: BoxPosition
    let scale: CGFloat
    var focus: FocusState<Cell?>.Binding
    let picture:NSImage?
    @Binding var text: String
    let move: (BoxPosition) -> Void
    @GestureState private var shift = CGSize.zero

    var body: some View {
        HStack(spacing: 5) {
            VStack(spacing: 3) {
                Image(systemName: "line.3.horizontal")
                Text(item.id.label).font(.system(size: 9, design: .monospaced))
            }
            .foregroundStyle(green).frame(minWidth: 22, maxHeight: .infinity)
            .contentShape(Rectangle()).help("拖動 \(item.id.label)")
            .gesture(DragGesture(minimumDistance: 3, coordinateSpace: .global)
                .updating($shift) { drag, state, _ in state = drag.translation }
                .onEnded { drag in
                    move(BoxPosition(item.id, page: item.page,
                                     x: item.x + Int(drag.translation.width / scale),
                                     y: item.y + Int(drag.translation.height / scale)))
                })
            if let picture {
                Image(nsImage:picture).resizable().scaledToFit().frame(maxWidth:.infinity,maxHeight:.infinity)
                    .contextMenu { Button("移除圖片") { text="" } }
            } else {
            TextField("輸入文字", text: $text, axis: .vertical)
                .textFieldStyle(.plain).font(.system(size: max(12, 40 * scale)))
                .lineLimit(1...3).focused(focus, equals: item.id)
                .accessibilityLabel("文字框 \(item.id.label)")
                .onSubmit { focus.wrappedValue = nil }
                .help("每個文字框對應一格。貼上的換行和 Tab 會轉為空格。")
            }
        }
        .padding(.horizontal, 6)
        .frame(width: 700 * scale, height: 180 * scale)
        .background(paper, in: RoundedRectangle(cornerRadius: 4))
        .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(focus.wrappedValue == item.id ? green : rule)
            .allowsHitTesting(false))
        .offset(x: CGFloat(item.x) * scale + shift.width, y: CGFloat(item.y) * scale + shift.height)
    }
}
