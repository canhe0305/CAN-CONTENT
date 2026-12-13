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
    @FocusState private var focused: Int?

    var body: some View {
        let blocks = model.slidePlan.fields(page)
        let active = page == model.activeSlide
        Color.white.aspectRatio(16.0 / 9.0, contentMode: .fit)
            .overlay {
                GeometryReader { proxy in
                    let scale = proxy.size.width / 960
                    ZStack(alignment: .topLeading) {
                        ForEach(blocks) { field in
                            if field.role == "image" {
                                SlideImage(model: model, block: field, scale: scale, document: document)
                            } else {
                                object(field, scale: scale)
                                    .frame(width: field.width * scale, height: field.height * scale, alignment: .topLeading)
                                    .offset(x: field.x * scale, y: field.y * scale)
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
            .dropDestination(for: URL.self) { urls, _ in
                guard model.canWrite, document == model.document, !urls.isEmpty, urls.allSatisfy(\.isFileURL) else { return false }
                let end = model.slidePlan.pages.indices.contains(page) ? model.slidePlan.pages[page].last?.end ?? 0 : 0
                model.selection = NSRange(location: end, length: 0)
                model.insertImages(urls)
                return true
            } isTargeted: { hovering = $0 }
            .onChange(of: focused) { _, line in
                guard let block = blocks.first(where: { $0.line == line }), document == model.document else { return }
                model.selection = NSRange(location: block.end, length: 0)
            }
    }

    @ViewBuilder private func object(_ b: SlideBlock, scale: CGFloat) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
                if b.role == "list" { Text("•") }
                TextField(b.heading ? "輸入標題" : "輸入正文", text: Binding(
                    get: { model.slidePlan.fields(page).first(where: { $0.line == b.line })?.text ?? b.text },
                    set: { model.editSlide(b, value: $0, page: page, document: document) }
                ), axis: .vertical)
                .textFieldStyle(.plain)
                .focused($focused, equals: b.line)
                .disabled(!model.canWrite)
                .accessibilityLabel("第 \(page + 1) 頁，\(b.heading ? "標題" : "正文")")
            }
            .font(.system(size: max(10, b.size * scale), weight: b.heading ? .bold : .regular))
            .padding(.vertical, 3 * scale)
            .background(focused == b.line ? green.opacity(0.06) : Color.clear)
    }
}

/// A picture is a free object on the slide: drag to move, drag the corner to resize.
/// The rectangle is written to the Markdown only when the gesture ends.
private struct SlideImage: View {
    @Bindable var model: DemoWorkspace
    let block: SlideBlock
    let scale: CGFloat
    let document: UUID
    @State private var move = CGSize.zero
    @State private var grow: CGFloat = 0
    @State private var hovering = false

    var body: some View {
        let image = DraftImages.path(block.text).flatMap { model.media.image($0) }
        let base = rect(image)
        let width = max(16, base.width + grow), height = base.height * width / max(1, base.width)
        let live = CGRect(x: base.minX + move.width, y: base.minY + move.height, width: width, height: height)
        let selected = model.selection.location == block.start && model.selection.length == block.length
        Group {
            if let image {
                Image(nsImage: image).resizable().interpolation(.medium)
            } else {
                Label("圖片未載入", systemImage: "photo").foregroundStyle(muted)
                    .frame(maxWidth: .infinity, maxHeight: .infinity).background(shell)
            }
        }
        .frame(width: live.width * scale, height: live.height * scale)
        .overlay(Rectangle().stroke(green, lineWidth: 1.5).opacity(selected || hovering ? 1 : 0))
        .overlay(alignment: .bottomTrailing) {
            if model.canWrite && (selected || hovering) {
                Rectangle().fill(.white).overlay(Rectangle().stroke(green, lineWidth: 1.5))
                    .frame(width: 10, height: 10).offset(x: 5, y: 5)
                    .gesture(DragGesture(minimumDistance: 1)
                        .onChanged { grow = $0.translation.width / scale }
                        .onEnded { _ in commit(live) })
                    .help("拖動角落調整大小")
            }
        }
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
        .offset(x: live.minX * scale, y: live.minY * scale)
        .gesture(DragGesture(minimumDistance: 2)
            .onChanged { value in
                guard model.canWrite else { return }
                move = CGSize(width: value.translation.width / scale, height: value.translation.height / scale)
            }
            .onEnded { _ in commit(live) })
        .onTapGesture { model.selection = NSRange(location: block.start, length: block.length) }
        .contextMenu {
            Button("回到自動版式") { model.placeImage(block, at: nil, document: document) }
                .disabled(!block.placed || !model.canWrite)
        }
        .accessibilityLabel(block.placed ? "自由擺放的圖片" : "圖片")
    }

    private func commit(_ live: CGRect) {
        model.placeImage(block, at: live, document: document)
        move = .zero
        grow = 0
    }

    /// The placed rectangle, or the picture fitted inside its automatic box.
    private func rect(_ image: NSImage?) -> CGRect {
        let box = CGRect(x: block.x, y: block.y, width: block.width, height: block.height)
        guard !block.placed, let size = image?.size, size.width > 0, size.height > 0 else { return box }
        let w = min(box.width, box.height * size.width / size.height), h = w * size.height / size.width
        return CGRect(x: box.midX - w / 2, y: box.midY - h / 2, width: w, height: h)
    }
}
