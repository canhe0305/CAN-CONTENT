import AppKit
import SwiftUI

/// One bar for all three views.
struct FormatBar: View {
    @Bindable var model: DemoWorkspace

    var body: some View {
        HStack(spacing: 14) {
            Group {
                Button("H1") { model.formatParagraph("# ") }.help("主標題（⌥⌘1）· 開始新投影片")
                Button("H2") { model.formatParagraph("## ") }.help("小標題（⌥⌘2）· 開始新投影片")
                Button { model.formatParagraph("- ") } label: { Image(systemName: "list.bullet") }.help("項目符號（⇧⌘8）")
                Button { model.toggleNumbered() } label: { Image(systemName: "list.number") }.help("編號清單（⇧⌘7）")
                rule.frame(width: 1, height: 18)
                // Shortcuts live in the 格式 menu so they work in every view and text field.
                Button { model.toggleInline("**") } label: { Image(systemName: "bold") }.help("粗體（⌘B）· 未選取時套用整段")
                Button { model.toggleInline("*") } label: { Image(systemName: "italic") }.help("斜體（⌘I）· 未選取時套用整段")
                rule.frame(width: 1, height: 18)
                size("標題", 0)
                size("小標", 1)
                size("正文", 2)
            }
            .buttonStyle(.plain).disabled(!model.canWrite)
            Spacer()
        }
        .font(.system(size: 13))
        .padding(.horizontal, 22).frame(height: 34).background(paper)
    }

    private func size(_ label: String, _ slot: Int) -> some View {
        HStack(spacing: 4) {
            Text(label).foregroundStyle(muted)
            Button { model.changeSize(slot, by: -1) } label: { Image(systemName: "minus") }.help("\(label)字號縮小")
            Text("\(Int(model.slidePlan.style[slot]))").monospacedDigit().frame(minWidth: 20)
            Button { model.changeSize(slot, by: 1) } label: { Image(systemName: "plus") }.help("\(label)字號放大")
        }
    }
}
