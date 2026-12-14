import AppKit
import SwiftUI
import CanContentKit
import CanContentCore

/// The format bar, different in each view:
/// - Word: the whole of Word's Home tab, in two rows (words and inserting; paragraphs and spacing).
/// - Slides: the words, lists and the slide's own alignment; nothing that only shows on a page.
/// - 兩者: the same as Word, since the writing happens in its Word column.
package struct FormatBar: View {
    @Bindable var model: DemoWorkspace
    let layout: PaneLayout
    package init(model: DemoWorkspace, layout: PaneLayout) { (self.model, self.layout) = (model, layout) }
    @State private var defaults = false
    @State private var citing = false
    @State private var referring = false

    package var body: some View {
        VStack(spacing: 0) {
            // Scrolls sideways when the window is narrower than every command.
            ScrollView(.horizontal, showsIndicators: false) { first }.frame(height: 32)
            ScrollView(.horizontal, showsIndicators: false) { second }.frame(height: 32)
        }
        .font(.system(size: 12.5))
        .foregroundStyle(ink)
        .tint(ink)
        // Its plane stays its own height: a background would otherwise reach up over the top bar.
        .background(paper2, ignoresSafeAreaEdges: [])
        .buttonStyle(.plain)
        .disabled(!model.canEdit)
    }

    /// Between groups of commands: space, not a line.
    private var gap: some View { Color.clear.frame(width: 10, height: 18) }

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
            case .slides:
                styleButtons; gap
                typefaceMenu; sizeControls; gap
                marks(scripts: true); gap
                highlightMenu; colourMenu; clear; gap
                link
            case .word, .both:
                styleButtons; gap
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
                Text("段距、首行縮排、分頁、註腳、題注和目錄只影響論文頁面，請在 Word 或兩者中設定").font(.system(size: 11)).foregroundStyle(muted)
            } else {
                lists; indents
                word("首行縮排", help: "段落第一行縮排兩字") { model.toggleFirstLineIndent() }
                gap
                paperAlign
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

    /// 正文, H1–H3 and 引用 as buttons, the one at the caret dark: always in sight, one click each.
    private var styleButtons: some View {
        let now = styleName
        return HStack(spacing: 2) {
            ForEach([("正文", "", "正文"), ("H1", "# ", "標題 1"), ("H2", "## ", "標題 2"), ("H3", "### ", "標題 3"), ("引用", "> ", "引用")], id: \.0) { label, prefix, name in
                Button { model.formatParagraph(prefix) } label: {
                    Text(label).font(.system(size: 12, weight: now == name ? .bold : .medium))
                        .foregroundStyle(now == name ? Color.white : ink)
                        .padding(.horizontal, 7).frame(height: 22)
                        .background(RoundedRectangle(cornerRadius: corner, style: .continuous).fill(now == name ? ink : Color.clear))
                        .contentShape(Rectangle())
                }
                .help(name == "正文" ? "正文" : name == "引用" ? "引用（⌥⌘Q）" : "\(name)（⌥⌘\(prefix.count - 1)）" + (prefix == "# " ? "：也會開始一張新投影片" : ""))
            }
        }
    }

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
        Button { citing.toggle() } label: { Text("引用").font(.system(size: 12, weight: .medium)) }
            .help("插入文獻引用（APA）· 參考文獻自動排在文末")
            .popover(isPresented: $citing, arrowEdge: .bottom) { CitePicker(model: model) { citing = false } }
        Button { referring.toggle() } label: { Text("交互參照").font(.system(size: 12, weight: .medium)) }
            .help("插入「見圖 1」這類參照 · 圖表移動時編號跟著更新")
            .popover(isPresented: $referring, arrowEdge: .bottom) { RefPicker(model: model) { referring = false } }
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

    /// The caret's paragraph alignment on the paper, the one in use dark, as 正文 and the headings.
    @ViewBuilder private var paperAlign: some View {
        let now = model.paragraphSettingShown("align") ?? "left"
        ForEach([("left", "text.alignleft", "靠左（⌘{）"), ("center", "text.aligncenter", "置中（⌘|）"),
                 ("right", "text.alignright", "靠右（⌘}）"), ("both", "text.justify", "左右對齊")], id: \.0) { value, icon, name in
            Button { model.align(value) } label: {
                Image(systemName: icon).foregroundStyle(now == value ? Color.white : ink)
                    .padding(.horizontal, 5).frame(height: 22)
                    .background(RoundedRectangle(cornerRadius: corner, style: .continuous).fill(now == value ? ink : Color.clear))
                    .contentShape(Rectangle())
            }.help(name)
        }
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
        // Not a dependency on the draft: the bar follows the caret, not every key.
        let source = model.quietDraft as NSString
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
        // The plan shown (after a pause in typing), so the bar never waits for a new one.
        guard let block = model.slides.pages.joined().first(where: { $0.role != "image" && $0.length > 0 && $0.source <= at && at <= $0.end }),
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
package struct PageMenus: View {
    @Bindable var model: DemoWorkspace
    package init(model: DemoWorkspace) { self.model = model }

    package var body: some View {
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
            Button { editing.toggle() } label: {
                Text(numbers || model.pageWords("header") != nil || model.pageWords("footer") != nil ? "✓ 頁首頁尾與頁碼" : "頁首頁尾與頁碼")
                    .font(.system(size: 12, weight: .medium))
            }
            .buttonStyle(.plain).help("每一頁上方與下方的文字，和頁碼的樣式、位置、起始")
            .popover(isPresented: $editing, arrowEdge: .bottom) { PageWordsEditor(model: model) }
        }
    }

    @State private var editing = false

    private func pick<Items: View>(_ title: String, help: String, @ViewBuilder _ items: () -> Items) -> some View {
        Menu { items() } label: { Text(title).font(.system(size: 12, weight: .medium)) }
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help(help)
    }
}

/// Cite a source from the paper's list, or add a new one to it.
private struct CitePicker: View {
    @Bindable var model: DemoWorkspace
    let done: () -> Void
    @State private var search = ""
    @State private var adding = false
    @State private var new = DemoWorkspace.NewSource()

    var body: some View {
        let all = model.references()
        let shown = search.isEmpty ? all : all.filter { $0.entry.localizedCaseInsensitiveContains(search) }
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("引用文獻").font(.system(size: 13, weight: .semibold))
                Spacer()
                Text("APA 第 7 版").font(.system(size: 11)).foregroundStyle(.secondary)
            }
            if !all.isEmpty && !adding {
                TextField("搜尋作者、年份或標題", text: $search).textFieldStyle(.roundedBorder)
                ScrollView {
                    VStack(alignment: .leading, spacing: 2) {
                        ForEach(shown, id: \.entry) { r in
                            Button { model.cite(r.citation); done() } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(r.citation).font(.system(size: 12, weight: .semibold))
                                    Text(r.entry).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(2)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 5).padding(.horizontal, 6)
                                .contentShape(Rectangle())
                            }.buttonStyle(.plain)
                        }
                    }
                }.frame(maxHeight: 240)
                Button("＋ 新增一筆文獻") { adding = true }
            } else {
                if all.isEmpty { Text("還沒有參考文獻。填好下面幾欄，會在文末建立「參考文獻」並插入引用。").font(.system(size: 11)).foregroundStyle(.secondary) }
                field("作者", "王小明；李大華 或 Smith, J.; Lee, K.", $new.authors)
                field("年份", "2020", $new.year)
                field("標題", "書名或文章標題", $new.title)
                field("出處", "期刊、卷期頁碼或出版社", $new.source)
                field("網址", "https://doi.org/…（可不填）", $new.link)
                let preview = DemoWorkspace.entry(new)
                if !new.authors.isEmpty {
                    Text(preview).font(.system(size: 11)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
                HStack {
                    if !all.isEmpty { Button("返回清單") { adding = false } }
                    Spacer()
                    Button("加入並引用") {
                        if let c = model.addReference(new) { model.cite(c) }
                        done()
                    }
                    .keyboardShortcut(.defaultAction)
                    .disabled(new.authors.trimmingCharacters(in: .whitespaces).isEmpty || new.title.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            Text("文末的參考文獻依中文筆畫、英文字母排序，Word 與 PDF 一起帶出。").font(.system(size: 10.5)).foregroundStyle(.secondary)
        }
        .padding(16).frame(width: 420)
    }

    private func field(_ label: String, _ hint: String, _ text: Binding<String>) -> some View {
        HStack(spacing: 10) {
            Text(label).font(.system(size: 12, weight: .medium)).frame(width: 34, alignment: .leading)
            TextField(hint, text: text).textFieldStyle(.roundedBorder)
        }
    }
}

/// Point to a figure or table: the reference reads `圖 2` and follows the caption's number.
private struct RefPicker: View {
    @Bindable var model: DemoWorkspace
    let done: () -> Void

    var body: some View {
        let targets = model.captionTargets()
        VStack(alignment: .leading, spacing: 8) {
            Text("交互參照").font(.system(size: 13, weight: .semibold))
            if targets.isEmpty {
                Text("文中還沒有圖題或表題。先用「題注」加上「圖：…」或「表：…」，這裡就能選。")
                    .font(.system(size: 11)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 2) {
                        ForEach(Array(targets.enumerated()), id: \.offset) { _, t in
                            Button { model.insertCrossReference(t.label, t.words); done() } label: {
                                HStack(spacing: 8) {
                                    Text("\(t.label) \(t.number)").font(.system(size: 12, weight: .semibold)).frame(width: 64, alignment: .leading)
                                    Text(t.words).font(.system(size: 12)).lineLimit(1)
                                    Spacer(minLength: 0)
                                }
                                .padding(.vertical, 5).padding(.horizontal, 6).contentShape(Rectangle())
                            }.buttonStyle(.plain)
                        }
                    }
                }.frame(maxHeight: 260)
            }
            Text("插入後顯示為「圖 2」；圖表增減或移動，編號自動跟著改。").font(.system(size: 10.5)).foregroundStyle(.secondary)
        }
        .padding(16).frame(width: 360)
    }
}

/// Header and footer words, and the page numbers: what each page carries besides the text.
private struct PageWordsEditor: View {
    @Bindable var model: DemoWorkspace
    @State private var header = ""
    @State private var footer = ""

    var body: some View {
        let numbers = model.layoutSetting("numbers")
        let on = numbers != nil
        let style = model.layoutSetting("numstyle") ?? "plain"
        // The footer line's place: its own setting, or where the number was put before it had one.
        let footAlign = model.layoutSetting("falign") ?? (["left", "right"].contains(numbers ?? "") ? numbers! : "center")
        let headAlign = model.layoutSetting("halign") ?? "center"
        let start = Int(model.layoutSetting("numstart") ?? "") ?? 1
        VStack(alignment: .leading, spacing: 12) {
            Text("頁首頁尾與頁碼").font(.system(size: 13, weight: .semibold))
            row("頁首") {
                TextField("每一頁上方，例如論文題目", text: $header).onSubmit { model.setPageWords("header", header) }
            }
            row("") { place(headAlign) { model.setLayout("halign", $0 == "center" ? nil : $0) } }
            row("頁尾") {
                TextField("每一頁下方，例如學校名稱", text: $footer).onSubmit { model.setPageWords("footer", footer) }
            }
            row("") {
                place(footAlign) { v in
                    // One setting for the footer line; the number's old place goes with it.
                    if ["left", "right"].contains(numbers ?? "") { model.setLayout("numbers", "on") }
                    model.setLayout("falign", v == "center" ? nil : v)
                }
            }
            Divider()
            row("頁碼") {
                Picker("", selection: Binding(get: { on ? style : "none" }, set: { v in
                    if v == "none" { model.setLayout("numbers", nil); return }
                    if !on { model.setLayout("numbers", "on") }
                    model.setLayout("numstyle", v == "plain" ? nil : v)
                })) {
                    Text("不加").tag("none")
                    Text("1").tag("plain")
                    Text("- 1 -").tag("dash")
                    Text("第 1 頁").tag("page")
                    Text("1 / 總頁數").tag("total")
                }.labelsHidden().pickerStyle(.segmented)
            }
            Text("頁碼排在頁尾那一行，跟著頁尾靠左、置中或靠右。").font(.system(size: 11)).foregroundStyle(.secondary)
            row("起始") {
                Stepper(value: Binding(get: { start }, set: { v in model.setLayout("numstart", v == 1 ? nil : String(v)) }), in: 0...999) {
                    Text("第一頁是 \(start)").font(.system(size: 12)).monospacedDigit()
                }.disabled(!on)
            }
            Toggle("封面（第一頁）不顯示頁首、頁尾和頁碼", isOn: Binding(
                get: { model.layoutSetting("cover") == "on" },
                set: { model.setLayout("cover", $0 ? "on" : nil) }))
                .font(.system(size: 12))
            Text("按 Return 套用文字。頁面和匯出的 Word、PDF 都一樣。")
                .font(.system(size: 11)).foregroundStyle(.secondary)
        }
        .padding(16)
        .frame(width: 400)
        .onAppear {
            header = model.pageWords("header") ?? ""
            footer = model.pageWords("footer") ?? ""
        }
        .onDisappear {
            model.setPageWords("header", header)
            model.setPageWords("footer", footer)
        }
    }

    private func row<Content: View>(_ label: String, @ViewBuilder _ content: () -> Content) -> some View {
        HStack(spacing: 10) {
            Text(label).font(.system(size: 12, weight: .medium)).frame(width: 34, alignment: .leading)
            content()
        }
    }

    /// Left, centre or right, as Word aligns a header or footer.
    private func place(_ now: String, _ set: @escaping (String) -> Void) -> some View {
        Picker("", selection: Binding(get: { now }, set: set)) {
            Text("靠左").tag("left")
            Text("置中").tag("center")
            Text("靠右").tag("right")
        }.labelsHidden().pickerStyle(.segmented)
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
