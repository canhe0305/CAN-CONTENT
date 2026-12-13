import AppKit
import SwiftUI

struct SlidesPane: View {
    @Bindable var model: DemoWorkspace

    var body: some View {
        let count = max(1, model.slidePlan.pages.count)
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
            if let warning = model.slidePlan.warning {
                Label(warning, systemImage: "exclamationmark.triangle").font(.caption)
                    .foregroundStyle(.orange).padding(.top, 10)
            }
            ScrollViewReader { reader in
                ScrollView {
                    LazyVStack(spacing: 22) {
                        ForEach(0..<count, id: \.self) { page in
                            SlideCard(model: model, page: page, document: model.document)
                                .id(page)
                        }
                    }
                    // Wide windows (Slides only) keep slides at a comfortable size, centred.
                    .frame(maxWidth: 1040).padding(20).frame(maxWidth: .infinity)
                }
                .onChange(of: model.activeSlide) { _, next in reader.scrollTo(next, anchor: .top) }
                .onChange(of: model.document) { _, _ in reader.scrollTo(model.activeSlide, anchor: .top) }
            }
        }.background(shell)
    }
}

private struct SlideCard: View {
    @Bindable var model: DemoWorkspace
    let page: Int
    let document: UUID
    @State private var hovering = false
    @State private var width: CGFloat = 960
    @FocusState private var focused: Int?

    private func measure(_ value: CGFloat) {
        if abs(value - width) > 0.5 { DispatchQueue.main.async { width = value } }
    }

    var body: some View {
        let blocks = model.slidePlan.fields(page)
        let active = page == model.activeSlide
        Color.white.aspectRatio(16.0 / 9.0, contentMode: .fit)
            .overlay {
                GeometryReader { proxy in
                    let scale = proxy.size.width / 960
                    let _ = measure(proxy.size.width)
                    ZStack(alignment: .topLeading) {
                        ForEach(blocks) { field in
                            if field.role == "image" {
                                let picture = DraftImages.path(field.text).flatMap { model.media.image($0) }
                                FreeObject(model: model, block: field, page: page, document: document, scale: scale,
                                           base: fitted(field, picture?.size), picture: true) { _ in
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
                                           picture: false) { _ in
                                    object(field, scale: scale)
                                }
                            }
                        }
                    }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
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
            .onChange(of: model.formatEpoch) { _, _ in focused = nil }
            .onChange(of: focused) { _, line in
                guard let block = blocks.first(where: { $0.line == line }), document == model.document else { return }
                model.selection = NSRange(location: block.end, length: 0)
            }
    }

    @ViewBuilder private func object(_ b: SlideBlock, scale: CGFloat) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
                if b.role == "list" { Text("•") }
                if b.role == "number" { Text("\(b.number).").monospacedDigit() }
                ZStack(alignment: .topLeading) {
                    TextField(b.heading ? "輸入標題" : "輸入正文", text: Binding(
                        get: { model.slidePlan.fields(page).first(where: { $0.line == b.line })?.text ?? b.text },
                        set: { model.editSlide(b, value: $0, page: page, document: document) }
                    ), axis: .vertical)
                    .textFieldStyle(.plain)
                    .focused($focused, equals: b.line)
                    .disabled(!model.canWrite)
                    // Formatted text shows bold and italic until it is clicked for editing.
                    .opacity(focused != b.line && b.text.contains("*") ? 0.001 : 1)
                    .accessibilityLabel("第 \(page + 1) 頁，\(b.heading ? "標題" : "正文")")
                    if focused != b.line && b.text.contains("*") {
                        RichLabel(text: b.text, size: max(10, b.size * scale), heading: b.heading).allowsHitTesting(false)
                    }
                }
            }
            .font(.system(size: max(10, b.size * scale), weight: b.heading ? .bold : .regular))
            .padding(.vertical, 3 * scale)
            .background(focused == b.line ? green.opacity(0.06) : Color.clear)
    }
}

/// The picture fitted inside its automatic box, or its placed rectangle.
private func fitted(_ block: SlideBlock, _ size: CGSize?) -> CGRect {
    let box = CGRect(x: block.x, y: block.y, width: block.width, height: block.height)
    guard !block.placed, let size, size.width > 0, size.height > 0 else { return box }
    let w = min(box.width, box.height * size.width / size.height), h = w * size.height / size.width
    return CGRect(x: box.midX - w / 2, y: box.midY - h / 2, width: w, height: h)
}

/// Any object on a slide behaves like a canvas item. Pictures move by dragging their body and
/// keep their aspect ratio; text boxes move by the grip on their left and change width on the right,
/// so typing and selecting text still work. Releasing beyond the top or bottom edge moves the
/// object to the previous or next slide. The Markdown changes only when a gesture ends.
private struct FreeObject<Content: View>: View {
    @Bindable var model: DemoWorkspace
    let block: SlideBlock
    let page: Int
    let document: UUID
    let scale: CGFloat
    let base: CGRect
    let picture: Bool
    @ViewBuilder let content: (CGSize) -> Content
    @State private var move = CGSize.zero
    @State private var grow: CGFloat = 0
    @State private var hovering = false

    var body: some View {
        let width = max(picture ? 16 : 40, base.width + grow)
        let height = picture ? base.height * width / max(1, base.width) : base.height
        let live = CGRect(x: base.minX + move.width, y: base.minY + move.height, width: width, height: height)
        let real = block.length > 0 && model.canWrite
        let selected = model.selection.location == block.start && model.selection.length == block.length && picture
        let show = real && (selected || hovering || move != .zero || grow != 0)
        content(live.size)
            .frame(width: live.width * scale, height: live.height * scale, alignment: .topLeading)
            .overlay(Rectangle().stroke(green.opacity(picture ? 1 : 0.5), style: StrokeStyle(lineWidth: 1, dash: picture ? [] : [4, 3]))
                .opacity(show ? 1 : 0).allowsHitTesting(false))
            .overlay(alignment: picture ? .bottomTrailing : .trailing) {
                if show {
                    handle(picture ? "arrow.up.left.and.arrow.down.right" : "arrow.left.and.right")
                        .offset(x: 7, y: picture ? 7 : 0)
                        .gesture(DragGesture(minimumDistance: 1)
                            .onChanged { grow = $0.translation.width / scale }
                            .onEnded { _ in commit(live) })
                        .help(picture ? "拖動調整大小" : "拖動調整寬度")
                }
            }
            .overlay(alignment: .topLeading) {
                if show && !picture {
                    handle("arrow.up.and.down.and.arrow.left.and.right")
                        .offset(x: -20, y: 0)
                        .gesture(drag(live))
                        .help("拖動移動文字框")
                }
            }
            .contentShape(Rectangle())
            .onHover { hovering = $0 }
            .offset(x: live.minX * scale, y: live.minY * scale)
            .modifier(BodyDrag(enabled: picture && real, gesture: drag(live)))
            .onTapGesture { if picture { model.selection = NSRange(location: block.start, length: block.length) } }
            .contextMenu {
                Button("回到自動版式") { model.placeObject(block, at: nil, document: document) }
                    .disabled(!block.placed || !real)
                Divider()
                Button("移到上一頁") { model.moveObject(block, from: page, by: -1, document: document) }
                    .disabled(!real || block.heading || page == 0)
                Button("移到下一頁") { model.moveObject(block, from: page, by: 1, document: document) }
                    .disabled(!real || block.heading || page + 1 >= model.slidePlan.pages.count)
            }
    }

    private func handle(_ symbol: String) -> some View {
        Image(systemName: symbol).font(.system(size: 8, weight: .bold)).foregroundStyle(green)
            .frame(width: 14, height: 14).background(.white).overlay(Rectangle().stroke(green, lineWidth: 1))
    }

    private func drag(_ live: CGRect) -> some Gesture {
        DragGesture(minimumDistance: 2)
            .onChanged { value in
                guard block.length > 0, model.canWrite else { return }
                move = CGSize(width: value.translation.width / scale, height: value.translation.height / scale)
            }
            .onEnded { _ in
                // Past an edge: change slide and keep the horizontal place.
                if live.midY > 560, !block.heading, page + 1 < model.slidePlan.pages.count {
                    model.moveObject(block, from: page, by: 1, document: document)
                } else if live.midY < -20, !block.heading, page > 0 {
                    model.moveObject(block, from: page, by: -1, document: document)
                } else {
                    commit(live)
                }
                move = .zero
                grow = 0
            }
    }

    private func commit(_ live: CGRect) {
        model.placeObject(block, at: live, document: document)
        move = .zero
        grow = 0
    }
}

private struct BodyDrag<G: Gesture>: ViewModifier {
    let enabled: Bool
    let gesture: G
    func body(content: Content) -> some View {
        if enabled { content.gesture(gesture) } else { content }
    }
}
