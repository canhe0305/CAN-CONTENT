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
                    }.padding(20)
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
                            object(field, scale: scale)
                                .frame(width: field.width * scale, height: field.height * scale, alignment: .topLeading)
                                .offset(x: field.x * scale, y: field.y * scale)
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
        if b.role == "image" {
            if let path = DraftImages.path(b.text), let image = model.media.image(path) {
                Image(nsImage: image).resizable().scaledToFit()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .onTapGesture { model.selection = NSRange(location: b.start, length: b.length) }
            } else {
                Label("圖片未載入", systemImage: "photo").foregroundStyle(muted)
            }
        } else {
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
}
