import SwiftUI

// The palette lives in Field.swift.
private let rail = Color.black.opacity(0.06)
private let inspectorBackground = paper

private enum InspectorTab: String, CaseIterable {
    case history = "版本"
    case references = "引用"
    case search = "搜尋"
    case sources = "來源"
}

/// One draft, three views. Switching only changes what is shown; the draft is never converted.
enum PaneLayout: String, CaseIterable {
    case word = "Word", both = "兩者", slides = "Slides"
}

struct ContentView: View {
    @Bindable var model: DemoWorkspace
    @AppStorage("CANContentPaneLayout") private var layout = PaneLayout.both
    @State private var tab = InspectorTab.history
    @State private var naming: NamingAction?
    @State private var searchText = ""
    @State private var preview = false
    @State private var showDocuments = false
    @AppStorage("CANContentOutline") private var showOutline = true
    /// The Word side's share of the 兩者 view.
    @AppStorage("CANContentSplit") private var split = 0.48
    /// Where the edge between Word and Slides was when the strip began to move.
    @State private var edgeFrom: CGFloat?
    /// While the slider or the strip is dragged: Word's share of the width (0 is Slides alone,
    /// 1 Word alone). Only the edge moves while dragging; the panes are laid out again once, when
    /// the mouse is let go, so the drag follows the hand.
    @State private var edgeDrag = EdgeDrag()
    /// Pages (the paper as set, scaled to the pane) or one continuous column, as the writer picks.
    @AppStorage("CANContentPaged") private var editorPaged = true
    @State private var heldWidth: CGFloat = 0
    @State private var showDetails = false
    /// A form or a version just appeared: when, and what to call it.
    @State private var flash: Date?
    @State private var flashLabel = ""

    var body: some View {
        VStack(spacing: 0) {
            // Bars are planes of their own colour; no line between them.
            toolbar
            FormatBar(model: model, layout: layout)
            HStack(spacing: 0) {
                if showDocuments { sidebar }
                if showOutline && layout != .slides { OutlinePane(model: model) }
                // One Word editor for every view, so switching never rebuilds or re-lays out the
                // document: Word shows it as pages, 兩者 beside the slides, Slides covers it.
                // The document strip stands where Word meets Slides: between them in 兩者, at Word's
                // right in Word, at the slides' left in Slides. Dragged sideways it moves that edge.
                GeometryReader { proxy in
                    let strip: CGFloat = 34
                    let total = max(0, proxy.size.width - strip)
                    // Behind Slides the editor keeps the width it had, so it is not laid out again.
                    let column = min(max(312, total * split), total - 326)
                    let left = layout == .slides ? (heldWidth > 0 ? heldWidth : total) : layout == .both ? column : total
                    let rest: CGFloat = layout == .slides ? 0 : left
                    let right = layout == .slides ? total : max(0, total - left)
                    let _ = (edgeDrag.moved = { dx, done, window in moveEdge(dx, done: done, from: rest, total: total, window: window) })
                    let _ = (edgeDrag.geometry = EdgeDrag.Geometry(
                        area: proxy.frame(in: .global), total: total, strip: strip, edge: rest,
                        word: left, wordShown: layout != .slides,
                        slidesX: layout == .word ? strip : proxy.size.width - right, slides: layout == .word ? total : right,
                        slidesShown: layout != .word,
                        paged: editorPaged, inset: layout == .slides && !model.slides.pages.isEmpty ? SlideStrip.width : 0))
                    let _ = (edgeDrag.slideList = { [model] in AnyView(SlideList(model: model)) })
                    let _ = (edgeDrag.slidesPane = { [model] in AnyView(SlidesPane(model: model)) })
                    let _ = (edgeDrag.stamp = { [model] in model.draft.utf8.count &* 31 &+ model.selection.location &* 7 &+ model.activeSlide })
                    // While the edge is dragged, the panes as they were are shown over them, moved and
                    // scaled (EdgeDrag); a pane that was out of sight comes in live (`LiveEdge`) until
                    // it has been drawn and taken as a picture too.
                    ZStack(alignment: .topLeading) {
                        Color.clear.onAppear { if layout != .slides { heldWidth = left } }
                            .onChange(of: left) { _, width in if layout != .slides { heldWidth = width } }
                        writingPane(paged: editorPaged)
                            // Under the slides: kept, but neither drawn nor clickable.
                            .modifier(LiveEdge(drag: edgeDrag, total: total, full: proxy.size.width, strip: strip, role: .word,
                                               width: left, x: 0, shown: layout != .slides))
                            .allowsHitTesting(layout != .slides)
                            .accessibilityHidden(layout == .slides)
                        // One slides view too, kept while Word is shown, so 兩者 and Slides open at once.
                        // Behind Word it keeps the Slides width, just outside the view: at no width every
                        // slide would fit in its list, and all of them would be made and measured.
                        SlidesPane(model: model)
                            .modifier(LiveEdge(drag: edgeDrag, total: total, full: proxy.size.width, strip: strip, role: .slides,
                                               width: layout == .word ? total : right,
                                               x: layout == .word ? proxy.size.width + 1 : proxy.size.width - right,
                                               shown: layout != .word))
                            .frame(height: proxy.size.height, alignment: .top)
                            .allowsHitTesting(layout != .word)
                            .accessibilityHidden(layout == .word)
                        Spectrum(model: model, drag: edgeDrag).equatable()
                            .frame(width: strip, height: proxy.size.height)
                            .modifier(LiveEdge(drag: edgeDrag, total: total, full: proxy.size.width, strip: strip, role: .edge,
                                               width: strip, x: rest, shown: true))
                    }
                    .clipped()
                }
                .overlay { FormFlash(stamp: flash, label: flashLabel) }
                if showDetails { inspectorPane }
            }
            StatusBar(model: model)
        }
        .background(void)
        .foregroundStyle(ink)
        .tint(signal)
        .ignoresSafeArea(.container, edges: .top)
        .frame(minWidth: 940, minHeight: 620)
        .task(id:model.document) { await model.loadThumbnails() }
        .onChange(of: layout) { _, next in
            // Keys go to the slides, not the hidden editor.
            if next == .slides, let window = NSApp.keyWindow, window.firstResponder is NSTextView { window.makeFirstResponder(nil) }
            let count = model.slides.pages.count
            show(next == .word ? "→ WORD · \(model.characters) 字" : next == .slides ? "→ SLIDES · \(count) 張" : "→ WORD + SLIDES")
        }
        // Only a save writes a version; opening another paper, branch or version is not marked.
        .onChange(of: model.saves) { _, _ in
            if let id = model.snapshot?.revision.id { show("版本 \(id.prefix(8)) · 已寫入") }
        }
        .sheet(item: $naming) { action in
            NamingSheet(action: action) { name in
                naming = nil
                Task {
                    await model.runAction(action, name: name)
                    if [.reference, .live, .external].contains(action), model.quote?.name == name { tab = .references }
                    if [.branch, .independent].contains(action), model.branch == name { tab = .history }
                }
            }
        }
        .sheet(isPresented: $preview) {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text("包含引用的文字").font(.headline)
                    Spacer()
                    Button("關閉") { preview = false }.keyboardShortcut(.cancelAction)
                }
                ScrollView {
                    Text(model.detail?.page.text ?? "")
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .textSelection(.enabled)
                        .lineSpacing(5)
                }
            }
            .padding(22)
            .frame(width: 560, height: 420)
        }
        .alert("操作未完成", isPresented: Binding(
            get: { model.error != nil },
            set: { if !$0 { model.error = nil } }
        )) {
            Button("好") { model.error = nil }
        } message: {
            Text(model.error ?? "")
        }
    }

    private func show(_ label: String) {
        let now = Date.now
        flashLabel = label
        flash = now
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(1250))
            if flash == now { flash = nil }
        }
    }

    /// The top bar: words for what each command does; no folders, pens or palettes.
    private var toolbar: some View {
        HStack(spacing: 4) {
            // The window's own buttons sit here.
            Color.clear.frame(width: 66, height: 1)
            documentMenu
            Spacer(minLength: 12)
            if !model.isHead && model.snapshot != nil {
                Text("歷史版本 · 唯讀").font(mono(10.5)).foregroundStyle(signal).fixedSize()
                Button("回到最新") { Task { await model.switchBranch(model.branch) } }
                    .buttonStyle(ChromeButton()).disabled(model.slow)
            }
            Button("圖片") { model.chooseImages() }
                .buttonStyle(ChromeButton()).disabled(!model.canEdit)
            Menu {
                Button("PowerPoint（.pptx）…") { Task {await model.exportCurrent("pptx")} }
                Button("Markdown 與素材…") { Task {await model.exportCurrent("md")} }
                Button("Word（.docx）…") { Task {await model.exportCurrent("docx")} }
                Button("PDF（論文頁面）…") { model.exportPDF() }
                Button("列印論文…") { model.printPaper() }
                Divider()
                Button("以基本版式重建 PPTX…") { Task {await model.exportCurrent("pptx",rebuild:true)} }
            } label: { Text("匯出").font(mono(11.5, .medium)) }
                .menuStyle(.borderlessButton).fixedSize().padding(.horizontal, 6)
                .disabled(model.slow || model.snapshot == nil)
            Menu {
                Button("開啟工作空間…") { Task { await model.chooseWorkspace() } }
                Button("重新讀取分支") { Task { await model.switchBranch(model.branch) } }
                    .disabled(model.snapshot == nil)
                Divider()
                Button("還原原始文檔副本…") { Task { await model.restoreOriginalFiles() } }
                    .disabled(model.snapshot == nil)
                Divider()
                Button("備份工作空間…") { Task { await model.chooseBackup() } }
                Button("驗證並還原備份…") { Task { await model.chooseRestore() } }
                Divider()
                Button("重建搜尋索引") { Task { await model.rebuildSearch() } }
            } label: { Text("···").font(mono(12, .bold)) }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().padding(.horizontal, 6)
                .disabled(model.slow).help("工作空間、備份與搜尋索引")
            Button("版本") { showDocuments = false; showDetails.toggle() }
                .buttonStyle(ChromeButton(on: showDetails)).help("版本、引用、搜尋與來源")
            Button(model.dirty ? "● 儲存版本" : "儲存版本") { Task { await model.save() } }
                .buttonStyle(ChromeButton(primary: true))
                .disabled(!model.canSave)
                .help("儲存版本（⌘S）")
                .padding(.leading, 6)
        }
        .padding(.trailing, 10)
        // As tall as the title bar, so the window's buttons sit on its line.
        .frame(height: 32)
        // The view slider in the middle of the window, where it stays whatever the paper is called.
        .overlay { FormSlider(layout: $layout, split: $split, drag: edgeDrag) }
        .tint(ink.opacity(0.86))
        .background(DragArea())
        .background(paper)
        .zIndex(1)
    }

    /// The paper's name, and under it everything about which paper: new, open, recent, its branches,
    /// rename, show in Finder. One place instead of four buttons.
    private var documentMenu: some View {
        Menu {
            Button("新增文件（⌘N）") { Task { await model.newDocument() } }.disabled(model.slow)
            Button("開啟…（⌘O）") { Task { await model.chooseImport() } }.disabled(model.slow)
            let recent = RecentPapers.all.filter { $0 != model.package }
            if !recent.isEmpty {
                Section("最近的文件") {
                    ForEach(recent, id: \.self) { url in
                        Button(url.deletingPathExtension().lastPathComponent) { Task { await model.openPackage(url) } }
                    }
                }
            }
            Divider()
            Button(showDocuments ? "收起文稿與分支" : "文稿與分支…") { showDetails = false; showDocuments.toggle() }
            Button("從這個版本建立分支…") { naming = .branch }.disabled(model.snapshot == nil || model.slow)
            if model.package != nil {
                Divider()
                Button("重新命名…") { model.askRename() }
                Button("在 Finder 中顯示") { model.showInFinder() }
            }
        } label: {
            HStack(spacing: 6) {
                Text(model.title).font(.system(size: 13, weight: .semibold)).lineLimit(1)
                if let revision = model.snapshot?.revision.id {
                    Text(revision.prefix(7)).font(mono(10.5)).foregroundStyle(muted)
                }
            }
        }
        .menuStyle(.borderlessButton)
        .fixedSize(horizontal: false, vertical: true)
        // Short enough never to reach the slider in the middle, even in the narrowest window.
        .frame(maxWidth: 240, alignment: .leading)
        .padding(.leading, 6)
        .help("這份文件：新增、開啟、最近的文件、文稿與分支、重新命名")
    }

    private var tick: some View { Color.clear.frame(width: 12, height: 1) }

    private var sidebar: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                sectionTitle("文稿與分支")
                Spacer()
                Button { naming = .branch } label: {
                    Image(systemName: "plus")
                        .frame(width: 26, height: 26)
                }
                .buttonStyle(.plain)
                .background(paper, in: RoundedRectangle(cornerRadius: 5))
                .disabled(model.snapshot == nil || model.slow)
                .accessibilityLabel("建立分支")
                .help("從目前顯示的版本建立分支")
            }
            .padding(.horizontal, 4)

            ScrollView {
                VStack(spacing: 4) {
                    ForEach(model.catalog.branches) { branch in
                        let active = branch.name == model.branch
                        Button {
                            Task { await model.switchBranch(branch.name); tab = .history }
                        } label: {
                            HStack(spacing: 10) {
                                Image(systemName: active ? "circle.fill" : "circle")
                                    .font(.system(size: 6, weight: .semibold))
                                    .foregroundStyle(active ? green : muted)
                                Text(model.documentNames[branch.name] ?? branch.name)
                                    .font(.system(size: 13, weight: active ? .semibold : .regular, design: .monospaced))
                                    .lineLimit(1)
                                Spacer(minLength: 0)
                            }
                            .padding(.horizontal, 10)
                            .frame(height: 36)
                            .background(active ? selected : Color.clear, in: RoundedRectangle(cornerRadius: 6))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(model.slow)
                        .accessibilityAddTraits(active ? [.isSelected] : [])
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 17)
        .padding(.vertical, 22)
        .frame(width: 198)
        .background(rail)
    }

    /// The strip dragged sideways: the edge between Word and Slides follows it. Near an end only
    /// one form is shown, as on the W────S slider.
    private func moveEdge(_ dx: CGFloat, done: Bool, from edge: CGFloat, total: CGFloat, window: NSWindow?) {
        let start = edgeFrom ?? edge
        if edgeFrom == nil { edgeFrom = edge }
        let share = FormSlider.settle(Double((start + dx) / max(1, total)))
        if done {
            edgeFrom = nil
            FormSlider.commit(share, layout: &layout, split: &split)
            edgeDrag.finish()
        } else {
            edgeDrag.show(share, in: window)
        }
    }

    /// Word's own commands: the outline, how the paper is shown, and its page settings.
    private func wordHeader(paged: Bool) -> some View {
        HStack(spacing: 10) {
            Button("大綱") { showOutline.toggle() }
                .buttonStyle(ChromeButton(on: showOutline)).help("顯示或收起左側的大綱（⌥⌘O）")
            // One button with both ways in it: the one shown now is dark; a click turns to the other.
            Button { editorPaged.toggle() } label: {
                HStack(spacing: 0) {
                    Text("分頁").foregroundStyle(paged ? Color.white : muted)
                        .padding(.horizontal, 8).frame(height: 22)
                        .background(RoundedRectangle(cornerRadius: corner, style: .continuous).fill(paged ? ink : Color.clear))
                    Text("連續").foregroundStyle(paged ? muted : Color.white)
                        .padding(.horizontal, 8).frame(height: 22)
                        .background(RoundedRectangle(cornerRadius: corner, style: .continuous).fill(paged ? Color.clear : ink))
                }
                .font(mono(11.5, .semibold))
                .padding(1)
                .background(RoundedRectangle(cornerRadius: corner, style: .continuous).fill(Color.black.opacity(0.06)))
                .contentShape(Rectangle())
            }
                .buttonStyle(.plain)
                .fixedSize()
                .help(paged ? "現在依紙張分頁，和匯出的 Word 一樣。點一下改成不分頁、一欄寫到底"
                            : "現在不分頁、一欄寫到底。點一下改成依紙張分頁，和匯出的 Word 一樣")
            if paged {
                PageMenus(model: model).foregroundStyle(ink).tint(ink).disabled(!model.canEdit)
            }
            Spacer(minLength: 10)
            reuseMenu
        }
        .padding(.horizontal, 16).frame(height: 32)
    }

    private func writingPane(paged: Bool) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            // When the pane is narrower than its commands, they scroll sideways.
            ViewThatFits(in: .horizontal) {
                wordHeader(paged: paged)
                ScrollView(.horizontal, showsIndicators: false) { wordHeader(paged: paged) }
            }
            .frame(height: 32).background(paper)

            if model.snapshot != nil {
                ContentEditor(
                    text: $model.draft,
                    selection: $model.selection,
                    document: model.document,
                    editable: model.canWrite,
                    model: model,
                    paged: paged,
                    hidden: layout == .slides
                )
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .overlay(alignment: paged ? .top : .topLeading) {
                    if model.draftEmpty {
                        Text("輸入正文，或拖入圖片與文稿").font(.system(size:16)).foregroundStyle(muted)
                            .padding(.leading, paged ? 0 : 35).padding(.top, paged ? 130 : 23).allowsHitTesting(false)
                    }
                }
                .modifier(Sheet(enabled: !paged))
                .background(FieldGrid(ground: wordGround))
            } else {
                VStack(spacing: 12) {
                    if model.busy { ProgressView().controlSize(.small) }
                    Text(model.busy ? "正在開啟工作空間…" : "工作空間尚未開啟")
                        .foregroundStyle(muted)
                    if !model.busy {
                        Button("重新開啟") { Task { await model.start() } }
                            .buttonStyle(WorkbenchButton())
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
    }

    private var inspectorPane: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 3) {
                ForEach(InspectorTab.allCases, id: \.self) { item in
                    Button {
                        tab = item
                    } label: {
                        Text(item.rawValue)
                            .font(.system(size: 13, weight: tab == item ? .semibold : .medium))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 6)
                            .background(tab == item ? paper : Color.clear, in: RoundedRectangle(cornerRadius: 5))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(tab == item ? [.isSelected] : [])
                }
            }
            .padding(4)
            .background(rail, in: RoundedRectangle(cornerRadius: 8))
            .padding(.horizontal, 21)
            .padding(.top, 22)
            .padding(.bottom, 22)

            switch tab {
            case .history: historyPanel
            case .references: quotesPanel
            case .search: searchPanel
            case .sources: sourcesPanel
            }
        }
        .frame(width: 272)
        .background(inspectorBackground)
    }

    private var historyPanel: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                sectionTitle("版本歷史")
                Spacer()
                Button("命名") { naming = .checkpoint }
                    .buttonStyle(WorkbenchButton())
                    .disabled(model.snapshot == nil || model.dirty || model.slow)
                    .accessibilityLabel("命名目前版本")
            }
            ScrollView {
                VStack(spacing: 4) {
                    ForEach(Array(model.history.enumerated()), id: \.element.id) { index, revision in
                        historyRow(index, revision)
                    }
                    if model.history.last?.parent != nil {
                        Text("顯示最近 \(model.history.count) 筆")
                            .font(.caption)
                            .foregroundStyle(muted)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(9)
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 21)
        .padding(.bottom, 16)
    }

    private func historyRow(_ index: Int, _ revision: Revision) -> some View {
        let active = revision.id == model.snapshot?.revision.id
        return Button {
            Task { await model.selectRevision(revision) }
        } label: {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: index == 0 ? "circle.inset.filled" : "circle")
                    .font(.system(size: 11, weight: .medium))
                    .padding(.top, 2)
                    .foregroundStyle(active ? green : muted)
                VStack(alignment: .leading, spacing: 6) {
                    Text(model.checkpointName(revision.id) ?? (index == 0 ? "最新版本" : "歷史版本"))
                        .font(.system(size: 13, weight: .semibold))
                    Text(revision.id.prefix(8))
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(muted)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 10)
            .background(active ? selected : Color.clear, in: RoundedRectangle(cornerRadius: 6))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(model.slow)
        .accessibilityAddTraits(active ? [.isSelected] : [])
    }

    private var reuseMenu: some View {
        Menu {
            Button("固定到目前版本") { naming = .reference }
            Button("跟隨分支更新") { naming = .live }.disabled(!model.isHead)
            Button("另存獨立副本") { naming = .independent }
        } label: {
            Text("重用選區").font(mono(10.5, .medium))
        }
        .menuStyle(.borderlessButton)
        .tint(ink.opacity(0.86))
        .fixedSize()
        .disabled(!model.canPin)
        .help("選取已儲存的文字後可建立引用或獨立副本")
    }

    private var quotesPanel: some View {
        VStack(alignment: .leading, spacing: 12) {
            sectionTitle("引用")
            ScrollView {
                VStack(alignment: .leading, spacing: 9) {
                    ForEach(model.catalog.references, id: \.self) { name in
                        Button { Task { await model.selectQuote(name) } } label: {
                            HStack(spacing: 8) {
                                Image(systemName: "quote.opening")
                                Text(name).lineLimit(1)
                                Spacer(minLength: 0)
                            }
                            .font(.system(size: 12, weight: .semibold, design: .monospaced))
                            .padding(9)
                            .background(model.quote?.name == name ? selected : Color.clear,
                                        in: RoundedRectangle(cornerRadius: 6))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(model.slow)
                    }
                    if let quote = model.quote {
                        quoteCard(quote)
                    } else {
                        Text("選取已儲存的文字，再從「重用選區」建立引用。")
                            .font(.callout)
                            .foregroundStyle(muted)
                    }
                    if let page = model.detail?.page, !page.embeds.isEmpty {
                        divider.padding(.vertical, 4)
                        sectionTitle("本版本的嵌入")
                        ForEach(page.embeds) { embed in
                            HStack {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(embed.name).font(.callout.weight(.semibold))
                                    Text(embed.text ?? statusLabel(embed.status)).font(.caption).foregroundStyle(muted)
                                        .lineLimit(2)
                                }
                                Spacer()
                                Button("移除", systemImage: "minus.circle") { Task { await model.removeEmbed(embed.slot) } }
                                    .labelStyle(.iconOnly)
                                    .buttonStyle(.borderless)
                                    .disabled(!model.isHead || model.dirty || model.slow)
                            }
                        }
                        Button("查看含引用的文字") { preview = true }
                            .buttonStyle(WorkbenchButton())
                        Button("跟隨來源並建立新版本") { Task { await model.refreshEmbeds() } }
                            .buttonStyle(WorkbenchButton())
                            .disabled(!model.isHead || model.dirty || model.slow)
                    }
                }
            }
        }
        .padding(.horizontal, 21)
        .padding(.bottom, 16)
    }

    private func quoteCard(_ quote: Quote) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(quote.mode == "live" ? "跟隨引用" : quote.mode == "external" ? "外部引用" : "固定引用")
                .font(.caption.weight(.semibold))
                .foregroundStyle(muted)
            Text(quote.text ?? statusLabel(quote.status))
                .font(.system(size: 15))
                .lineSpacing(4)
                .textSelection(.enabled)
            if let selection = quote.selection {
                Text("來源版本 \(selection.revision.prefix(8))")
                    .font(.caption).foregroundStyle(muted)
            } else if let selection = quote.external {
                Text(model.sources.first(where: { $0.id == selection.source })?.label ?? "外部來源")
                    .font(.caption).foregroundStyle(muted)
            }
            HStack {
                Button("插入引用") { Task { await model.insertQuote() } }
                    .buttonStyle(WorkbenchButton())
                    .disabled(quote.status != "resolved" || !model.isHead || model.dirty || model.slow)
                    .help("在目前游標位置插入唯讀引用")
                Button("重新解析", systemImage: "arrow.clockwise") { Task { await model.selectQuote(quote.name) } }
                    .labelStyle(.iconOnly)
                    .buttonStyle(WorkbenchButton())
                    .disabled(model.slow)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(paper, in: RoundedRectangle(cornerRadius: 7))
    }

    private func statusLabel(_ status: String) -> String {
        switch status {
        case "ambiguous": "有多個可能位置，需確認來源"
        case "inaccessible": "無法存取來源，請重新指定"
        case "missing": "原位置已不存在"
        default: "目前沒有可顯示的文字"
        }
    }

    private var searchPanel: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                TextField("搜尋文字", text: $searchText)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit { Task { await model.search(searchText) } }
                Button("搜尋", systemImage: "magnifyingglass") { Task { await model.search(searchText) } }
                    .labelStyle(.iconOnly)
                    .buttonStyle(WorkbenchButton())
                    .disabled(model.slow || searchText.isEmpty)
            }
            if let report = model.searchResult {
                ScrollView {
                    VStack(alignment: .leading, spacing: 8) {
                        if report.hits.isEmpty {
                            Text("沒有符合的結果").font(.callout).foregroundStyle(muted)
                        }
                        ForEach(report.hits) { hit in
                            Button {
                                if hit.source != nil {
                                    model.externalHit = hit
                                    naming = .external
                                } else {
                                    Task { await model.openSearchHit(hit) }
                                }
                            } label: {
                                VStack(alignment: .leading, spacing: 5) {
                                    Text(hit.branch ?? model.sources.first(where: { $0.id == hit.source })?.label ?? "外部來源")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(green)
                                    Text(hit.context).font(.callout).lineLimit(3)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(8)
                                .background(paper, in: RoundedRectangle(cornerRadius: 6))
                            }
                            .buttonStyle(.plain)
                            .disabled(model.slow || (hit.source != nil && !hit.selectable))
                            .help(hit.source != nil ? "以這段文字建立外部引用" : "跳到來源版本與範圍")
                        }
                        if report.truncated {
                            Text("顯示前 50 筆，縮小搜尋範圍可取得更精確結果。")
                                .font(.caption).foregroundStyle(muted)
                        }
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 21)
        .padding(.bottom, 16)
    }

    private var sourcesPanel: some View {
        VStack(alignment: .leading, spacing: 12) {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let origin = model.detail?.origin.source {
                        sectionTitle("此文字的來源")
                        Text(sourceLabel(origin)).font(.callout)
                        if let revision = origin.parent_revision {
                            Text("來源版本 \(revision.prefix(8))").font(.caption).foregroundStyle(muted)
                        }
                        divider.padding(.vertical, 3)
                    }
                    HStack {
                        sectionTitle("外部文字來源")
                        Spacer()
                        Button("追蹤外部檔案", systemImage: "plus") { Task { await model.trackFile() } }
                            .labelStyle(.iconOnly).buttonStyle(WorkbenchButton()).disabled(model.slow)
                    }
                    ForEach(model.sources.filter { $0.kind == "external" }) { source in
                        VStack(alignment: .leading, spacing: 6) {
                            Text(source.label).font(.callout.weight(.semibold))
                            Text(source.path ?? "等待指定本機檔案")
                                .font(.caption).foregroundStyle(muted).lineLimit(2)
                            Button("重新指定…") { Task { await model.trackFile(replacing: source.id) } }
                                .buttonStyle(WorkbenchButton()).disabled(model.slow)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(8)
                        .background(paper, in: RoundedRectangle(cornerRadius: 6))
                    }
                }
            }
        }
        .padding(.horizontal, 21)
        .padding(.bottom, 16)
    }

    private func sourceLabel(_ record: SourceRecord) -> String {
        switch record.kind {
        case "legacy": "M0 原有文字"
        case "copy": "來自獨立複製的選區"
        case "inline": "工作空間文字"
        default: record.label
        }
    }

    /// Between groups in a panel: space, not a line.
    private var divider: some View { Color.clear.frame(height: 6) }

    private func sectionTitle(_ title: String) -> some View {
        Text(title)
            .font(.system(size: 13, weight: .semibold))
            .accessibilityAddTraits(.isHeader)
    }
}

private struct WorkbenchButton: ButtonStyle {
    var primary = false
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(mono(11, .medium))
            .foregroundStyle(primary ? Color.white : ink)
            .padding(.horizontal, 10)
            .frame(height: 26)
            .background(primary ? signal : Color.white.opacity(0.6))
            .overlay {
                if !primary { Rectangle().strokeBorder(Color.black.opacity(0.2)) }
            }
            .opacity(enabled ? (configuration.isPressed ? 0.68 : 1) : (primary ? 0.52 : 0.47))
    }
}

private struct NamingSheet: View {
    let action: NamingAction
    let submit: (String) -> Void
    @State private var name = ""
    @FocusState private var focused: Bool
    @Environment(\.dismiss) private var dismiss

    private var valid: Bool {
        !name.isEmpty && name.utf8.count <= 100 && UUID(uuidString: name) == nil
            && name.utf8.allSatisfy {
                (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0)
                    || $0 == 45 || $0 == 46 || $0 == 95
            }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 15) {
            Text(action.title).font(.title2.weight(.semibold))
            TextField(action.placeholder, text: $name)
                .textFieldStyle(.roundedBorder)
                .accessibilityLabel("名稱")
                .focused($focused)
            Text("可使用英文字母、數字、連字號、句點與底線。")
                .font(.callout)
                .foregroundStyle(muted)
            HStack {
                Spacer()
                Button("取消") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("確定") { submit(name) }
                    .keyboardShortcut(.defaultAction)
                    .disabled(!valid)
            }
        }
        .padding(25)
        .frame(width: 385)
        .onAppear { focused = true }
    }
}

/// The continuous editor sits on one white sheet; the paged editor draws its own A4 pages.
/// The 兩者 view's sheet of paper. One structure either way, so turning it on or off keeps the
/// editor inside (a branch here would rebuild it).
private struct Sheet: ViewModifier {
    let enabled: Bool
    func body(content: Content) -> some View {
        content
            // A flat sheet, no shadow: the page is a form shown on the field, not paper on a desk.
            .background(enabled ? Color.white : Color.clear)
            .padding(enabled ? 18 : 0)
    }
}

/// The bottom line. A view of its own, so selecting text or typing redraws only this line, not the
/// whole window.
private struct StatusBar: View {
    @Bindable var model: DemoWorkspace

    var body: some View {
        HStack(spacing: 10) {
            if model.slow {
                ProgressView().controlSize(.mini)
                Text("處理中")
            } else {
                Rectangle()
                    .fill(model.dirty ? signal : muted)
                    .frame(width: 6, height: 6)
                Text(model.dirty ? "未儲存草稿" : model.message.isEmpty ? "已寫入" : model.message)
                    .foregroundStyle(model.dirty ? ink : muted)
            }
            Spacer()
            if model.selection.length > 0, let range = Range(model.selection, in: model.draft) {
                Text("選取 \(model.draft[range].count)")
                seam
            }
            if model.snapshot != nil {
                Text("\(model.characters) 字")
                seam
                Text("\(model.slides.pages.count) 張投影片")
                if let package = model.package {
                    seam
                    Text(package.lastPathComponent).lineLimit(1).truncationMode(.middle)
                }
            }
        }
        .font(mono(10.5))
        .foregroundStyle(muted)
        .padding(.horizontal, 16)
        .frame(height: 26)
        .background(paper2)
    }

    private var seam: some View { Text("/").foregroundStyle(muted.opacity(0.45)) }
}

/// Sizes and places a pane, or the strip, from the edge while it is dragged; at rest, from the
/// view and its split. The edge is read here and nowhere above it, so a step of a drag changes
/// the panes' widths and places and builds nothing else.
private struct LiveEdge: ViewModifier {
    enum Role { case word, slides, edge }
    let drag: EdgeDrag
    /// The panes' width together, and the whole width with the strip.
    let total, full, strip: CGFloat
    let role: Role
    /// At rest: its width, its place, and whether it shows.
    let width, x: CGFloat
    let shown: Bool

    /// Word's width for a share, as `FormSlider.commit` and ContentView will lay it out.
    private func column(_ share: Double) -> CGFloat {
        min(max(312, total * CGFloat(share)), total - 326)
    }

    func body(content: Content) -> some View {
        // A pane shown as it was, over it, stays as it is and out of sight until the drag ends.
        let pictured = role == .word ? drag.pictured.word : role == .slides ? drag.pictured.slides : true
        let (w, place, visible) = pictured && drag.active ? (width, role == .word ? 0 : x, false) : frame(drag.share)
        content
            .frame(width: w)
            // Its views are placed within it: moving it does not place every one of them again.
            .geometryGroup()
            .offset(x: place)
            .opacity(visible ? 1 : 0)
    }

    private func frame(_ share: Double?) -> (CGFloat, CGFloat, Bool) {
        guard let share else { return (width, role == .word ? 0 : x, shown) }
        // A pane out of sight when the drag began is drawn once, whole, at the width it was laid out
        // at, under a cover, and taken as a picture (EdgeDrag).
        switch role {
        case .word: return (width, 0, true)
        case .slides: return (width, strip, true)
        case .edge: return (strip, x, false)
        }
    }
}
