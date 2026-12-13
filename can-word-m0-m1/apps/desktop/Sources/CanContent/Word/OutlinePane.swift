import SwiftUI

/// The document's headings beside the Word view: click to go there; the caret's heading is marked.
struct OutlinePane: View {
    @Bindable var model: DemoWorkspace

    var body: some View {
        // Refreshed when the slides catch up after typing, not on every keystroke.
        let _ = model.slides
        let (items, words) = model.outlineSnapshot()
        let current = model.currentHeading(in: items)
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("大綱").font(.system(size: 13, weight: .semibold))
                Spacer()
                Text("\(items.count) 個標題").font(.system(size: 11)).foregroundStyle(muted)
            }
            .padding(.horizontal, 14).frame(height: 44)
            rule.frame(height: 1)
            if items.isEmpty {
                Text("加上標題（⌥⌘1–3）後，\n文件的結構會列在這裡。")
                    .font(.system(size: 12)).foregroundStyle(muted).lineSpacing(3)
                    .padding(14)
                Spacer()
            } else {
                ScrollViewReader { reader in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 1) {
                            ForEach(items) { item in row(item, current: item == current).id(item.id) }
                        }
                        .padding(.vertical, 8)
                    }
                    .onChange(of: current?.id) { _, id in
                        if let id { withAnimation(.easeOut(duration: 0.15)) { reader.scrollTo(id) } }
                    }
                }
            }
            rule.frame(height: 1)
            Text("\(words) 字").font(.system(size: 11)).foregroundStyle(muted)
                .padding(.horizontal, 14).frame(height: 30)
        }
        .frame(width: 220)
        .background(paper)
    }

    private func row(_ item: OutlineItem, current: Bool) -> some View {
        Button { model.jump(to: item) } label: {
            Text(item.title)
                .font(.system(size: item.level == 1 ? 13 : 12, weight: item.level == 1 ? .semibold : .regular))
                .foregroundStyle(item.level == 3 ? muted : Color(red: 0.14, green: 0.18, blue: 0.15))
                .lineLimit(2)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.leading, 14 + CGFloat(item.level - 1) * 14).padding(.trailing, 10).padding(.vertical, 5)
                .background(current ? green.opacity(0.11) : .clear)
                .overlay(alignment: .leading) {
                    if current { green.frame(width: 3) }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(item.title)
        .contextMenu {
            Button("上移本節") { model.moveSection(item, up: true) }
            Button("下移本節") { model.moveSection(item, up: false) }
            Divider()
            Button("升一級") { model.changeLevel(item, by: -1) }.disabled(item.level == 1)
            Button("降一級") { model.changeLevel(item, by: 1) }.disabled(item.level == 3)
        }
        .disabled(model.snapshot == nil)
    }
}
