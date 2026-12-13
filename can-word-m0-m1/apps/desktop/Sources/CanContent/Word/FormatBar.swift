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
                Button("H3") { model.formatParagraph("### ") }.help("三級標題（⌥⌘3）")
                Button { model.formatParagraph("- ") } label: { Image(systemName: "list.bullet") }.help("項目符號（⇧⌘8）")
                Button { model.toggleNumbered() } label: { Image(systemName: "list.number") }.help("編號清單（⇧⌘7）")
                Button { model.formatParagraph("> ") } label: { Image(systemName: "text.quote") }.help("引用區塊（⌥⌘Q）")
                rule.frame(width: 1, height: 18)
                // Shortcuts live in the 格式 menu so they work in every view and text field.
                Button { model.toggleInline("**") } label: { Image(systemName: "bold") }.help("粗體（⌘B）· 未選取時套用整段")
                Button { model.toggleInline("*") } label: { Image(systemName: "italic") }.help("斜體（⌘I）· 未選取時套用整段")
                Button { model.toggleWrap("<u>", "</u>") } label: { Image(systemName: "underline") }.help("底線（⌘U）")
                Button { model.toggleInline("~~") } label: { Image(systemName: "strikethrough") }.help("刪除線（⇧⌘X）")
                Button { model.toggleScript("sup") } label: { Image(systemName: "textformat.superscript") }.help("上標（⌃⌘=）")
                Button { model.toggleScript("sub") } label: { Image(systemName: "textformat.subscript") }.help("下標（⌃⌘-）")
                Button { model.toggleLink() } label: { Image(systemName: "link") }.help("連結（⌘K）· 再按一次取消")
                Menu {
                    ForEach(textColors, id: \.1) { name, hex in
                        Button { model.setColor(hex) } label: { Label(name, systemImage: "circle.fill") }
                    }
                    Divider()
                    Button("移除顏色") { model.setColor(nil) }
                } label: { Image(systemName: "paintpalette") }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("文字顏色")
                rule.frame(width: 1, height: 18)
                Button { model.insertFootnote() } label: { Image(systemName: "note.text.badge.plus") }.help("插入註腳（⌥⌘F）")
                Button { model.insertContents() } label: { Image(systemName: "list.bullet.indent") }.help("插入目錄")
                Menu {
                    Button("圖題（圖 1：…）") { model.insertCaption("圖") }
                    Button("表題（表 1：…）") { model.insertCaption("表") }
                } label: { Image(systemName: "text.below.photo") }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("插入題注 · 自動編號")
                Menu {
                    Button("插入表格") { model.insertTable() }
                    Divider()
                    Button("在下方新增列") { model.addTableRow() }
                    Button("在右側新增欄") { model.addTableColumn() }
                    Divider()
                    Button("刪除列") { model.deleteTableRow() }
                    Button("刪除欄") { model.deleteTableColumn() }
                } label: { Image(systemName: "tablecells") }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("表格 · Tab 移到下一格")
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
            Text("\(Int(model.slides.style[slot]))").monospacedDigit().frame(minWidth: 20)
            Button { model.changeSize(slot, by: 1) } label: { Image(systemName: "plus") }.help("\(label)字號放大")
        }
    }
}

/// The deck theme's accents (create.rs theme), so coloured text matches the slides.
let textColors: [(String, String)] = [
    ("墨綠", "165044"), ("赭紅", "A24930"), ("藍", "466890"), ("紫", "624183"), ("橄欖", "6D7A3A"), ("土黃", "A77733")
]
