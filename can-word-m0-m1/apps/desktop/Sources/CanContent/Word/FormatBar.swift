import AppKit
import SwiftUI

/// One bar for all three views.
struct FormatBar: View {
    @Bindable var model: DemoWorkspace

    var body: some View {
        // Scrolls sideways when the window is narrower than every command.
        ScrollView(.horizontal, showsIndicators: false) { commands }
            .font(.system(size: 12.5))
            .foregroundStyle(ink.opacity(0.8))
            .tint(ink.opacity(0.8))
            .frame(height: 34).background(paper)
    }

    private var commands: some View {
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
                Button { model.toggleWrap("<mark>", "</mark>") } label: { Text("ab").font(mono(11, .semibold)).padding(.horizontal, 2).background(yellow) }.help("螢光標記（⇧⌘H）")
                Button { model.clearFormatting() } label: { Text("T\u{2093}").font(.system(size: 13, weight: .medium, design: .serif)) }.help("清除格式（⌃⌘0）")
                Menu {
                    ForEach(textColors, id: \.1) { name, hex in
                        Button { model.setColor(hex) } label: { Label(name, systemImage: "circle.fill") }
                    }
                    Divider()
                    Button("移除顏色") { model.setColor(nil) }
                } label: { Circle().fill(AngularGradient(colors: [pink, orange, yellow, leaf, blue, pink], center: .center)).frame(width: 11, height: 11) }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("文字顏色")
                rule.frame(width: 1, height: 18)
                Button { model.align("left") } label: { Image(systemName: "text.alignleft") }.help("靠左（⌘{）")
                Button { model.align("center") } label: { Image(systemName: "text.aligncenter") }.help("置中（⌘|）")
                Button { model.align("right") } label: { Image(systemName: "text.alignright") }.help("靠右（⌘}）")
                Button { model.align("both") } label: { Image(systemName: "text.justify") }.help("左右對齊")
                Menu {
                    ForEach([1.0, 1.15, 1.5, 2.0], id: \.self) { v in Button("行距 \(v == 1 ? "1.0" : String(v))") { model.lineSpacing(v) } }
                    Divider()
                    ForEach([0, 6, 12], id: \.self) { pt in Button("段前 \(pt) pt") { model.paragraphSpace(before: true, pt) } }
                    ForEach([0, 6, 12], id: \.self) { pt in Button("段後 \(pt) pt") { model.paragraphSpace(before: false, pt) } }
                    Divider()
                    Button("首行縮排兩字") { model.toggleFirstLineIndent() }
                    Button("增加縮排（⌘]）") { model.indent(by: 1) }
                    Button("減少縮排（⌘[）") { model.indent(by: -1) }
                } label: { Image(systemName: "arrow.up.and.down.text.horizontal") }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("行距、段落間距與縮排")
                Menu {
                    ForEach([("A4", "a4"), ("A5", "a5"), ("B5", "b5"), ("Letter", "letter")], id: \.1) { t, v in
                        Button("紙張 \(t)") { model.setLayout("paper", v == "a4" ? nil : v) }
                    }
                    Divider()
                    Button("直向") { model.setLayout("orient", nil) }
                    Button("橫向") { model.setLayout("orient", "landscape") }
                    Divider()
                    Button("邊界 標準（2.5 cm）") { model.setLayout("margin", nil) }
                    Button("邊界 窄（1.27 cm）") { model.setLayout("margin", "12.7") }
                    Button("邊界 寬（3 cm）") { model.setLayout("margin", "30") }
                    Button("邊界 論文（上下 2.5、左右 3 cm）") { model.setLayout("margin", "25,30") }
                    Divider()
                    Button(model.layoutSetting("numbers") == nil ? "加上頁碼" : "移除頁碼") {
                        model.setLayout("numbers", model.layoutSetting("numbers") == nil ? "on" : nil)
                    }
                } label: { Text((model.layoutSetting("paper") ?? "a4").uppercased()).font(mono(11, .medium)) }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("版面：紙張、方向、邊界、頁碼")
                rule.frame(width: 1, height: 18)
                Button { model.insertFootnote() } label: { Text("註¹").font(.system(size: 12, weight: .medium)) }.help("插入註腳（⌥⌘F）")
                Button { model.insertContents() } label: { Text("目錄").font(.system(size: 12, weight: .medium)) }.help("插入目錄")
                Menu {
                    Button("圖題（圖 1：…）") { model.insertCaption("圖") }
                    Button("表題（表 1：…）") { model.insertCaption("表") }
                } label: { Text("題").font(.system(size: 12, weight: .medium)) }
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
        }
        .padding(.horizontal, 22).frame(height: 34)
    }

    private func size(_ label: String, _ slot: Int) -> some View {
        HStack(spacing: 4) {
            Text(label).font(mono(10.5)).foregroundStyle(muted)
            Button { model.changeSize(slot, by: -1) } label: { Image(systemName: "minus") }.help("\(label)字號縮小")
            Text("\(Int(model.slides.style[slot]))").font(mono(11, .semibold)).foregroundStyle(ink).frame(minWidth: 20)
            Button { model.changeSize(slot, by: 1) } label: { Image(systemName: "plus") }.help("\(label)字號放大")
        }
    }
}

/// The deck theme's accents (create.rs theme), so coloured text matches the slides.
let textColors: [(String, String)] = [
    ("墨綠", "165044"), ("赭紅", "A24930"), ("藍", "466890"), ("紫", "624183"), ("橄欖", "6D7A3A"), ("土黃", "A77733")
]
