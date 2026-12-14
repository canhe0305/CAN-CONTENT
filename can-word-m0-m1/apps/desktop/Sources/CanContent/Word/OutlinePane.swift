import SwiftUI
import CanContentKit
import CanContentCore

/// The document's headings beside the Word view: click to go there; the caret's heading is marked.
package struct OutlinePane: View {
    @Bindable var model: DemoWorkspace
    package init(model: DemoWorkspace) { self.model = model }

    package var body: some View {
        // Refreshed when the slides catch up after typing, not on every keystroke.
        let _ = model.slides
        let (items, words) = model.outlineSnapshot()
        let current = model.currentHeading(in: items)
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                FormTag("結構", yellow, text: ink)
                Spacer()
                Text("\(items.count) 節").font(mono(10.5)).foregroundStyle(muted)
            }
            .padding(.horizontal, 14).frame(height: 32)
            if items.isEmpty {
                Text("加上標題（⌥⌘1–3）後，\n文件的結構會列在這裡。")
                    .font(.system(size: 12)).foregroundStyle(muted).lineSpacing(3)
                    .padding(14)
                Spacer()
            } else {
                ScrollViewReader { reader in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 1) {
                            let numbers = Self.numbers(items)
                            ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                                row(item, number: numbers[index], current: item == current).id(item.id)
                            }
                        }
                        .padding(.vertical, 8)
                    }
                    .onChange(of: current?.id) { _, id in
                        if let id { withAnimation(.easeOut(duration: 0.15)) { reader.scrollTo(id) } }
                    }
                }
            }
            Text("\(words) 字").font(mono(10.5)).foregroundStyle(muted)
                .padding(.horizontal, 14).frame(height: 26)
        }
        .frame(width: 220)
        .background(paper)
    }

    /// Section numbers as a reader counts them: 01, 01.1, 01.1.1.
    static func numbers(_ items: [OutlineItem]) -> [String] {
        var counts = [0, 0, 0]
        // A paper that starts at ## counts its ## sections as 01, 02.
        let top = items.map(\.level).min() ?? 1
        return items.map { item in
            let level = min(3, max(1, item.level - top + 1))
            counts[level - 1] += 1
            for deeper in level..<3 { counts[deeper] = 0 }
            let head = String(format: "%02d", counts[0])
            return ([head] + counts[1..<level].map(String.init)).joined(separator: ".")
        }
    }

    private func row(_ item: OutlineItem, number: String, current: Bool) -> some View {
        Button { model.jump(to: item) } label: {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(number).font(mono(10, current ? .semibold : .regular))
                    .foregroundStyle(current ? pink : muted.opacity(0.8))
                Text(item.title)
                    .font(.system(size: item.level == 1 ? 13 : 12, weight: item.level == 1 ? .semibold : .regular))
                    .foregroundStyle(current ? ink : item.level == 3 ? muted : ink.opacity(0.78))
                    .lineLimit(2)
            }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.leading, 14 + CGFloat(item.level - 1) * 12).padding(.trailing, 10).padding(.vertical, 5)
                .background(current ? yellow.opacity(0.55) : .clear)
                .overlay(alignment: .leading) {
                    if current { signal.frame(width: 2) }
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
