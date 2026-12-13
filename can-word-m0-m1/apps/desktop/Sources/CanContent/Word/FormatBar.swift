import AppKit
import SwiftUI

/// The format bar, different in each view:
/// - Word: the whole of Word's Home tab, in two rows (words and inserting; paragraphs and spacing).
/// - Slides: the words, lists and the slide's own alignment; nothing that only shows on a page.
/// - 兩者: the least, what shows in both at once (marks, colours, size, links, lists).
struct FormatBar: View {
    @Bindable var model: DemoWorkspace
    let layout: PaneLayout
    @State private var defaults = false

    var body: some View {
        VStack(spacing: 0) {
            // Scrolls sideways when the window is narrower than every command.
            ScrollView(.horizontal, showsIndicators: false) { first }.frame(height: 32)
            if layout != .both {
                rule.frame(height: 1).opacity(0.5)
                ScrollView(.horizontal, showsIndicators: false) { second }.frame(height: 32)
            }
        }
        .font(.system(size: 12.5))
        .foregroundStyle(ink)
        .tint(ink)
        .background(paper)
        .buttonStyle(.plain)
        .disabled(!model.canEdit)
    }

    private var gap: some View { rule.frame(width: 1, height: 18) }

    private func menu<Items: View>(_ title: String, help: String, @ViewBuilder _ items: () -> Items) -> some View {
        Menu { items() } label: { Text(title).font(.system(size: 12, weight: .medium)) }
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help(help)
    }

    private func word(_ title: String, help: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { Text(title).font(.system(size: 12, weight: .medium)) }.help(help)
    }

    // MARK: The rows of each view

    @ViewBuilder private var first: some View {
        HStack(spacing: 13) {
            switch layout {
            case .both:
                styleMenu; gap
                sizeControls; gap
                marks(scripts: false); gap
                highlightMenu; colourMenu; clear; gap
                link; gap
                lists
            case .slides:
                styleMenu; gap
                typefaceMenu; sizeControls; gap
                marks(scripts: true); gap
                highlightMenu; colourMenu; clear; gap
                link
            case .word:
                styleMenu; gap
                typefaceMenu; sizeControls; gap
                marks(scripts: true); gap
                highlightMenu; colourMenu; clear; gap
                inserts
            }
        }
        .padding(.horizontal, 18).frame(height: 32)
    }

    @ViewBuilder private var second: some View {
        HStack(spacing: 13) {
            if layout == .slides {
                lists; indents; gap
                slideAlign; gap
                defaultSizes
                Text("段距、首行縮排、分頁、註腳、題注、目錄只在 Word 版面").font(.system(size: 11)).foregroundStyle(muted)
            } else {
                lists; indents
                word("首行縮排", help: "段落第一行縮排兩字") { model.toggleFirstLineIndent() }
                gap
                Button { model.align("left") } label: { Image(systemName: "text.alignleft") }.help("靠左（⌘{）")
                Button { model.align("center") } label: { Image(systemName: "text.aligncenter") }.help("置中（⌘|）")
                Button { model.align("right") } label: { Image(systemName: "text.alignright") }.help("靠右（⌘}）")
                Button { model.align("both") } label: { Image(systemName: "text.justify") }.help("左右對齊")
                gap
                menu("行距", help: "行距") {
                    ForEach([1.0, 1.15, 1.5, 2.0, 2.5, 3.0], id: \.self) { v in Button("行距 \(v == 1 ? "1.0" : String(v))") { model.lineSpacing(v) } }
                }
                menu("段距", help: "段落前後的間距") {
                    ForEach([0, 6, 12, 18, 24], id: \.self) { pt in Button("段前 \(pt) pt") { model.paragraphSpace(before: true, pt) } }
                    Divider()
                    ForEach([0, 6, 12, 18, 24], id: \.self) { pt in Button("段後 \(pt) pt") { model.paragraphSpace(before: false, pt) } }
                }
                gap
                defaultSizes
            }
        }
        .padding(.horizontal, 18).frame(height: 32)
    }

    // MARK: Pieces

    private var styleMenu: some View {
        menu(styleName, help: "段落樣式：正文、標題、引用（標題 1 會開始新投影片）") {
            Button("正文") { model.formatParagraph("") }
            Button("標題 1（⌥⌘1）") { model.formatParagraph("# ") }
            Button("標題 2（⌥⌘2）") { model.formatParagraph("## ") }
            Button("標題 3（⌥⌘3）") { model.formatParagraph("### ") }
            Button("引用（⌥⌘Q）") { model.formatParagraph("> ") }
        }
        .frame(minWidth: 44, alignment: .leading)
    }

    private var typefaceMenu: some View {
        menu(typefaceName, help: "字體（Word 與投影片都適用）") {
            ForEach(typefaces, id: \.1) { name, family in
                Button(name) { model.setFont(family) }
            }
            Divider()
            Button("回到預設字體") { model.setFont(nil) }
        }
        .frame(minWidth: 52, alignment: .leading)
    }

    @ViewBuilder private var sizeControls: some View {
        Button { model.stepFontSize(-1) } label: { Image(systemName: "textformat.size.smaller") }.help("字號縮小")
        Menu {
            ForEach(DemoWorkspace.fontSizes, id: \.self) { pt in Button("\(pt) pt") { model.setFontSize(pt) } }
            Divider()
            Button("回到段落字號") { model.setFontSize(nil) }
        } label: { Text("\(model.pickedFontSize)").font(mono(12, .semibold)).frame(minWidth: 22) }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("選取文字的字號（Word 與投影片都適用）")
        Button { model.stepFontSize(1) } label: { Image(systemName: "textformat.size.larger") }.help("字號放大")
    }

    // Shortcuts live in the 格式 menu so they work in every view and text field.
    @ViewBuilder private func marks(scripts: Bool) -> some View {
        Button { model.toggleInline("**") } label: { Image(systemName: "bold") }.help("粗體（⌘B）· 未選取時套用整段")
        Button { model.toggleInline("*") } label: { Image(systemName: "italic") }.help("斜體（⌘I）· 未選取時套用整段")
        Button { model.toggleWrap("<u>", "</u>") } label: { Image(systemName: "underline") }.help("底線（⌘U）")
        Button { model.toggleInline("~~") } label: { Image(systemName: "strikethrough") }.help("刪除線（⇧⌘X）")
        if scripts {
            Button { model.toggleScript("sup") } label: { Image(systemName: "textformat.superscript") }.help("上標（⌃⌘=）")
            Button { model.toggleScript("sub") } label: { Image(systemName: "textformat.subscript") }.help("下標（⌃⌘-）")
        }
    }

    private var highlightMenu: some View {
        Menu {
            ForEach(highlights, id: \.1) { name, hex in
                Button { model.setHighlight(hex) } label: { Label { Text(name) } icon: { Image(nsImage: swatch(hex)) } }
            }
            Divider()
            Button("移除螢光") { model.setHighlight(nil) }
        } label: { Label { Text("螢光") } icon: { Image(nsImage: markGlyph) } }
        .labelStyle(.titleAndIcon)
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("螢光標記（⇧⌘H 黃色）")
    }

    private var colourMenu: some View {
        Menu {
            Section("標準色") {
                ForEach(brightColors, id: \.1) { name, hex in
                    Button { model.setColor(hex) } label: { Label { Text(name) } icon: { Image(nsImage: swatch(hex)) } }
                }
            }
            Section("沉穩色") {
                ForEach(textColors, id: \.1) { name, hex in
                    Button { model.setColor(hex) } label: { Label { Text(name) } icon: { Image(nsImage: swatch(hex)) } }
                }
            }
            Divider()
            Button("移除顏色") { model.setColor(nil) }
        } label: { Label { Text("顏色") } icon: { Image(nsImage: colourGlyph) } }
        .labelStyle(.titleAndIcon)
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("文字顏色")
    }

    private var clear: some View { word("清除格式", help: "清除格式（⌃⌘0）") { model.clearFormatting() } }

    private var link: some View {
        Button { model.toggleLink() } label: { Label("連結", systemImage: "link").labelStyle(.titleAndIcon) }.help("連結（⌘K）· 再按一次取消")
    }

    /// What goes into a paper only: Word's Insert tab.
    @ViewBuilder private var inserts: some View {
        Text("插入").font(mono(10.5)).foregroundStyle(muted)
        Button { model.toggleLink() } label: { Image(systemName: "link") }.help("連結（⌘K）· 再按一次取消")
        menu("表格", help: "表格 · Tab 移到下一格") {
            Button("插入表格") { model.insertTable() }
            Divider()
            Button("在下方新增列") { model.addTableRow() }
            Button("在右側新增欄") { model.addTableColumn() }
            Divider()
            Button("刪除列") { model.deleteTableRow() }
            Button("刪除欄") { model.deleteTableColumn() }
        }
        word("分頁", help: "從這裡換到下一頁（投影片也從這裡換頁）") { model.insertPageBreak() }
        word("註腳", help: "插入註腳（⌥⌘F）") { model.insertFootnote() }
        menu("題注", help: "插入題注 · 自動編號") {
            Button("圖題（圖 1：…）") { model.insertCaption("圖") }
            Button("表題（表 1：…）") { model.insertCaption("表") }
        }
        word("目錄", help: "插入目錄") { model.insertContents() }
        Button {
            NSApp.sendAction(#selector(NSTextView.performFindPanelAction(_:)), to: nil, from: FindTag())
        } label: { Image(systemName: "magnifyingglass") }.help("尋找與取代（⌘F）")
    }

    @ViewBuilder private var lists: some View {
        Button { model.formatParagraph("- ") } label: { Image(systemName: "list.bullet") }.help("項目符號（⇧⌘8）")
        Button { model.toggleNumbered() } label: { Image(systemName: "list.number") }.help("編號清單（⇧⌘7）")
    }

    @ViewBuilder private var indents: some View {
        Button { model.indent(by: -1) } label: { Image(systemName: "decrease.indent") }.help("減少縮排（⌘[）")
        Button { model.indent(by: 1) } label: { Image(systemName: "increase.indent") }.help("增加縮排（⌘]）")
    }

    /// Alignment of the picked slide boxes, on the slide only (the paper keeps its own).
    @ViewBuilder private var slideAlign: some View {
        let now = model.slideAlignNow
        ForEach([("left", "text.alignleft", "靠左"), ("center", "text.aligncenter", "置中"), ("right", "text.alignright", "靠右")], id: \.0) { value, icon, name in
            Button { model.alignOnSlide(value) } label: { Image(systemName: icon) }
                .buttonStyle(BarButton(on: now == value)).help("\(name)：選取的文字框（只改投影片）")
                .disabled(now == nil)
        }
    }

    private var defaultSizes: some View {
        Button { defaults.toggle() } label: { Text("預設字號").font(.system(size: 12, weight: .medium)) }
            .help("整份文件的標題、小標、正文字號")
            .popover(isPresented: $defaults, arrowEdge: .bottom) {
                VStack(alignment: .leading, spacing: 10) {
                    Text("整份文件的預設字號").font(.system(size: 12, weight: .semibold))
                    size("標題", 0)
                    size("小標", 1)
                    size("正文", 2)
                    Text("投影片用這些字號；選取文字可另外設定").font(.system(size: 10.5)).foregroundStyle(muted)
                }.padding(14).buttonStyle(.plain)
            }
    }

    /// The style of the paragraph at the caret, by its Markdown prefix.
    private var styleName: String {
        let source = model.draft as NSString
        guard model.selection.location <= source.length else { return "正文" }
        let line = source.substring(with: source.lineRange(for: NSRange(location: model.selection.location, length: 0)))
        if line.hasPrefix("### ") { return "標題 3" }
        if line.hasPrefix("## ") { return "標題 2" }
        if line.hasPrefix("# ") { return "標題 1" }
        if line.hasPrefix("> ") { return "引用" }
        return "正文"
    }

    /// The typeface of the words at the caret, by its name in the menu.
    private var typefaceName: String {
        let at = model.selection.location
        guard let block = model.slidePlan.pages.joined().first(where: { $0.role != "image" && $0.length > 0 && $0.source <= at && at <= $0.end }),
              let family = block.marks.first(where: { block.start + $0.at <= at && at <= block.start + $0.at + $0.len && $0.style.font != nil })?.style.font
        else { return "預設字體" }
        return typefaces.first { $0.1 == family }?.0 ?? family
    }

    private func size(_ label: String, _ slot: Int) -> some View {
        HStack(spacing: 4) {
            Text(label).font(mono(10.5)).foregroundStyle(muted).frame(width: 34, alignment: .leading)
            Button { model.changeSize(slot, by: -1) } label: { Image(systemName: "minus") }.help("\(label)字號縮小")
            Text("\(Int(model.slides.style[slot]))").font(mono(11, .semibold)).foregroundStyle(ink).frame(minWidth: 20)
            Button { model.changeSize(slot, by: 1) } label: { Image(systemName: "plus") }.help("\(label)字號放大")
        }
    }
}

/// The page as Word sets it: paper, orientation, margins and page numbers, each a menu that
/// shows what is set now. Also above the Word page.
struct PageMenus: View {
    @Bindable var model: DemoWorkspace

    var body: some View {
        let paper = (model.layoutSetting("paper") ?? "a4").lowercased()
        let landscape = model.layoutSetting("orient") == "landscape"
        let margin = model.layoutSetting("margin")
        let numbers = model.layoutSetting("numbers") != nil
        HStack(spacing: 13) {
            pick(paperNames.first { $0.1 == paper }?.0 ?? paper.uppercased(), help: "紙張大小") {
                ForEach(paperNames, id: \.1) { t, v in
                    Button(t) { model.setLayout("paper", v == "a4" ? nil : v) }
                }
            }
            pick(landscape ? "橫向" : "直向", help: "頁面方向") {
                Button("直向") { model.setLayout("orient", nil) }
                Button("橫向") { model.setLayout("orient", "landscape") }
            }
            pick("邊界 " + (marginNames.first { $0.1 == margin }?.0 ?? "自訂"), help: "頁面邊界") {
                ForEach(marginNames, id: \.0) { t, v in
                    Button(t + "（" + (marginDetail[t] ?? "") + "）") { model.setLayout("margin", v) }
                }
            }
            Button { model.setLayout("numbers", numbers ? nil : "on") } label: {
                Text(numbers ? "✓ 頁碼" : "頁碼").font(.system(size: 12, weight: .medium))
            }.buttonStyle(.plain).help(numbers ? "移除頁碼" : "在頁面底部加上頁碼")
        }
    }

    private func pick<Items: View>(_ title: String, help: String, @ViewBuilder _ items: () -> Items) -> some View {
        Menu { items() } label: { Text(title).font(.system(size: 12, weight: .medium)) }
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help(help)
    }
}

private let paperNames = [("A4", "a4"), ("A5", "a5"), ("B5", "b5"), ("Letter", "letter")]
private let marginNames: [(String, String?)] = [("標準", nil), ("窄", "12.7"), ("寬", "30"), ("論文", "25,30")]
private let marginDetail = ["標準": "2.5 cm", "窄": "1.27 cm", "寬": "3 cm", "論文": "上下 2.5、左右 3 cm"]

/// Typefaces offered for words: Chinese faces first, then Latin ones.
let typefaces: [(String, String)] = [
    ("蘋方", "PingFang TC"), ("宋體", "Songti TC"), ("黑體", "Heiti TC"), ("楷體", "Kaiti TC"),
    ("Times New Roman", "Times New Roman"), ("Georgia", "Georgia"), ("Helvetica Neue", "Helvetica Neue"),
    ("Arial", "Arial"), ("Menlo", "Menlo"),
]

/// Highlighter colours, as in Word.
private let highlights: [(String, String)] = [
    ("黃", "FFFF00"), ("萊姆", "DBF547"), ("天藍", "8CC7FF"), ("粉紅", "FFB3D1"), ("橘", "FFC48C"), ("灰", "D5D5D1"),
]

/// Clear colours for text.
private let brightColors: [(String, String)] = [
    ("黑", "121214"), ("深灰", "5F5F5C"), ("紅", "E5262D"), ("橘", "F26A1B"), ("綠", "1E9E50"),
    ("藍", "2F5BEA"), ("紫", "7B3FE4"), ("粉紅", "FF3D8F"),
]

/// What the find button asks the text view for.
private final class FindTag: NSObject, NSValidatedUserInterfaceItem {
    var action: Selector? { #selector(NSTextView.performFindPanelAction(_:)) }
    var tag: Int { Int(NSFindPanelAction.showFindPanel.rawValue) }
}

/// Highlighter: ab on yellow.
private let markGlyph: NSImage = {
    let image = NSImage(size: NSSize(width: 18, height: 14), flipped: false) { rect in
        NSColor(srgbRed: 1, green: 0.95, blue: 0.2, alpha: 1).setFill()
        NSBezierPath(roundedRect: rect, xRadius: 3, yRadius: 3).fill()
        let ab = NSAttributedString(string: "ab", attributes: [.font: NSFont.systemFont(ofSize: 10, weight: .semibold), .foregroundColor: NSColor.black])
        ab.draw(at: NSPoint(x: (rect.width - ab.size().width) / 2, y: (rect.height - ab.size().height) / 2))
        return true
    }
    image.isTemplate = false
    return image
}()

/// A colour's dot for the menu: menus draw only text and pictures, so it is a picture.
func swatch(_ hex: String) -> NSImage {
    let v = Int(hex, radix: 16) ?? 0
    let colour = NSColor(srgbRed: CGFloat((v >> 16) & 255) / 255, green: CGFloat((v >> 8) & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
    let image = NSImage(size: NSSize(width: 12, height: 12), flipped: false) { rect in
        colour.setFill()
        NSBezierPath(ovalIn: rect.insetBy(dx: 1, dy: 1)).fill()
        return true
    }
    image.isTemplate = false
    return image
}

/// Text colour, as type tools draw it: an A over a bar of colour.
private let colourGlyph: NSImage = {
    let image = NSImage(size: NSSize(width: 16, height: 16), flipped: true) { _ in
        let a = NSAttributedString(string: "A", attributes: [.font: NSFont.systemFont(ofSize: 12, weight: .bold), .foregroundColor: NSColor.black])
        a.draw(at: NSPoint(x: 8 - a.size().width / 2, y: -1))
        NSGradient(colors: [NSColor(srgbRed: 1, green: 0.24, blue: 0.56, alpha: 1), NSColor(srgbRed: 1, green: 0.42, blue: 0.17, alpha: 1),
                            NSColor(srgbRed: 0.98, green: 0.88, blue: 0.25, alpha: 1), NSColor(srgbRed: 0.18, green: 0.7, blue: 0.42, alpha: 1),
                            NSColor(srgbRed: 0.33, green: 0.45, blue: 0.98, alpha: 1)])!
            .draw(in: NSRect(x: 2, y: 12.5, width: 12, height: 3), angle: 0)
        return true
    }
    image.isTemplate = false
    return image
}()

/// Quiet colours for text: the deck's accents (create.rs theme).
let textColors: [(String, String)] = [
    ("墨綠", "165044"), ("赭紅", "A24930"), ("藍", "466890"), ("紫", "624183"), ("橄欖", "6D7A3A"), ("土黃", "A77733")
]
