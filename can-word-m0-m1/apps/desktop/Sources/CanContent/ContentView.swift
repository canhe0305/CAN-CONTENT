import SwiftUI

private let ink = Color(red: 0.14, green: 0.18, blue: 0.15)
let muted = Color(red: 0.36, green: 0.40, blue: 0.36)
let green = Color(red: 0.20, green: 0.34, blue: 0.28)
let rule = Color(red: 0.85, green: 0.86, blue: 0.82)
let shell = Color(red: 0.94, green: 0.94, blue: 0.91)
private let rail = Color(red: 0.92, green: 0.93, blue: 0.89)
let paper = Color(red: 0.992, green: 0.989, blue: 0.975)
private let inspectorBackground = Color(red: 0.965, green: 0.966, blue: 0.938)
let selected = Color(red: 0.87, green: 0.91, blue: 0.86)

private enum InspectorTab: String, CaseIterable {
    case history = "版本"
    case references = "引用"
    case search = "搜尋"
    case sources = "來源"
}

struct ContentView: View {
    @Bindable var model: DemoWorkspace
    @State private var tab = InspectorTab.history
    @State private var naming: NamingAction?
    @State private var searchText = ""
    @State private var preview = false

    var body: some View {
        VStack(spacing: 0) {
            toolbar
            divider
            HStack(spacing: 0) {
                sidebar
                rule.frame(width: 1)
                if model.mode != .text, let form = model.form {
                    FormPane(model: model, form: form)
                } else if model.mode != .text {
                    FreeFormPane(model: model).id(model.document)
                } else {
                    writingPane
                }
                rule.frame(width: 1)
                inspectorPane
            }
            divider
            footer
        }
        .background(shell)
        .foregroundStyle(ink)
        .frame(minWidth: 940, minHeight: 620)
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

    private var toolbar: some View {
        HStack(spacing: 12) {
            Picker("內容形態", selection: Binding(
                get: { model.mode },
                set: { next in Task { await model.switchForm(next) } }
            )) {
                ForEach(ContentMode.allCases, id: \.self) { mode in
                    Text(mode.rawValue).tag(mode)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .frame(width: 210)
            .disabled(model.busy || model.snapshot == nil || !model.isHead)
            .help("文字、表格與畫布共用同一份草稿")
            Spacer()
            Menu {
                Button("開啟工作空間…") { Task { await model.chooseWorkspace() } }
                Button("重新讀取分支") { Task { await model.switchBranch(model.branch) } }
                    .disabled(model.snapshot == nil)
                Divider()
                Button("匯出目前版本為 DOCX…") { Task { await model.exportManagedDOCX() } }
                    .disabled(model.snapshot == nil || model.dirty)
                Button("還原原始文檔副本…") { Task { await model.restoreOriginalFiles() } }
                    .disabled(model.snapshot == nil)
                Divider()
                Button("備份工作空間…") { Task { await model.chooseBackup() } }
                Button("驗證並還原備份…") { Task { await model.chooseRestore() } }
                Divider()
                Button("重建搜尋索引") { Task { await model.rebuildSearch() } }
            } label: {
                Label("工作空間", systemImage: "externaldrive")
            }
            .fixedSize()
            .disabled(model.busy)
            Button("納入文檔", systemImage: "arrow.down.doc") { Task { await model.chooseImport() } }
                .buttonStyle(WorkbenchButton())
                .disabled(model.busy)
            Button("分頁編輯", systemImage: "doc.richtext", action: ContentWorkspaceWindow.showPagedDocument)
                .buttonStyle(WorkbenchButton())
                .disabled(!model.isHead || model.busy)
                .help("以原生分頁編輯器編輯目前分支")
            Button("儲存版本", systemImage: "checkmark") { Task { await model.save() } }
                .buttonStyle(WorkbenchButton(primary: true))
                .disabled(!model.canSave)
                .help("儲存版本（⌘S）")
        }
        .padding(.leading, 22)
        .padding(.trailing, 22)
        .frame(height: 58)
        .background(shell)
    }

    private var sidebar: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                sectionTitle("分支")
                Spacer()
                Button { naming = .branch } label: {
                    Image(systemName: "plus")
                        .frame(width: 26, height: 26)
                }
                .buttonStyle(.plain)
                .background(paper, in: RoundedRectangle(cornerRadius: 5))
                .disabled(model.snapshot == nil || model.busy)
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
                                Text(branch.name)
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
                        .disabled(model.busy)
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

    private var writingPane: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center, spacing: 14) {
                VStack(alignment: .leading, spacing: 8) {
                    Text(model.snapshot == nil ? "工作空間" : model.title)
                        .font(.system(size: 32, weight: .semibold))
                        .lineLimit(1)
                        .accessibilityAddTraits(.isHeader)
                    if let revision = model.snapshot?.revision {
                        HStack(spacing: 8) {
                            Image(systemName: model.isHead ? "circle.fill" : "clock")
                                .font(.system(size: model.isHead ? 6 : 10, weight: .semibold))
                            Text(model.isHead ? "分支最新版本" : "歷史版本 · 唯讀")
                            Text(revision.id.prefix(8))
                                .font(.system(size: 11, design: .monospaced))
                                .textSelection(.enabled)
                        }
                        .foregroundStyle(muted)
                        .font(.system(size: 12))
                    }
                }
                Spacer(minLength: 4)
                if model.snapshot != nil, !model.isHead {
                    Button("回到最新") {
                        Task { await model.switchBranch(model.branch) }
                    }
                    .buttonStyle(WorkbenchButton())
                    .disabled(model.busy)
                }
                reuseMenu
            }
            .padding(.horizontal, 34)
            .padding(.top, 33)
            .padding(.bottom, 21)
            divider.padding(.horizontal, 34)

            if model.snapshot != nil {
                ContentEditor(
                    text: $model.draft,
                    selection: $model.selection,
                    document: model.document,
                    editable: model.canWrite
                )
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                VStack(spacing: 12) {
                    if model.busy { ProgressView().controlSize(.small) }
                    Text(model.busy ? "正在開啟工作空間…" : "工作空間尚未開啟")
                        .foregroundStyle(muted)
                    if !model.busy {
                        Button("重新開啟") { Task { await model.load() } }
                            .buttonStyle(WorkbenchButton())
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(paper)
        .layoutPriority(1)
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
                    .disabled(model.snapshot == nil || model.dirty || model.busy)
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
        .disabled(model.busy)
        .accessibilityAddTraits(active ? [.isSelected] : [])
    }

    private var reuseMenu: some View {
        Menu {
            Button("加入引用片段…") { naming = .share }.disabled(!model.isHead)
            Divider()
            Button("固定到目前版本") { naming = .reference }
            Button("跟隨分支更新") { naming = .live }.disabled(!model.isHead)
            Button("另存獨立副本") { naming = .independent }
        } label: {
            Label("重用選區", systemImage: "quote.opening")
        }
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
                        .disabled(model.busy)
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
                                    .disabled(!model.isHead || model.dirty || model.busy)
                            }
                        }
                        Button("查看含引用的文字") { preview = true }
                            .buttonStyle(WorkbenchButton())
                        Button("跟隨來源並建立新版本") { Task { await model.refreshEmbeds() } }
                            .buttonStyle(WorkbenchButton())
                            .disabled(!model.isHead || model.dirty || model.busy)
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
                    .disabled(quote.status != "resolved" || !model.isHead || model.dirty || model.busy)
                    .help("在目前游標位置插入唯讀引用")
                Button("重新解析", systemImage: "arrow.clockwise") { Task { await model.selectQuote(quote.name) } }
                    .labelStyle(.iconOnly)
                    .buttonStyle(WorkbenchButton())
                    .disabled(model.busy)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(paper, in: RoundedRectangle(cornerRadius: 7))
        .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(rule))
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
                    .disabled(model.busy || searchText.isEmpty)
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
                            .disabled(model.busy || (hit.source != nil && !hit.selectable))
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
                            .labelStyle(.iconOnly).buttonStyle(WorkbenchButton()).disabled(model.busy)
                    }
                    ForEach(model.sources.filter { $0.kind == "external" }) { source in
                        VStack(alignment: .leading, spacing: 6) {
                            Text(source.label).font(.callout.weight(.semibold))
                            Text(source.path ?? "等待指定本機檔案")
                                .font(.caption).foregroundStyle(muted).lineLimit(2)
                            Button("重新指定…") { Task { await model.trackFile(replacing: source.id) } }
                                .buttonStyle(WorkbenchButton()).disabled(model.busy)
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

    private var footer: some View {
        HStack(spacing: 8) {
            if model.busy {
                ProgressView().controlSize(.mini)
                Text("處理中")
            } else {
                Circle()
                    .fill(model.dirty ? Color(red: 0.62, green: 0.38, blue: 0.20) : green)
                    .frame(width: 6, height: 6)
                Text(model.dirty ? "未儲存草稿" : model.message.isEmpty ? "本機工作空間" : model.message)
            }
            Spacer()
            if model.selection.length > 0, let range = Range(model.selection, in: model.draft) {
                Text("已選取 \(model.draft[range].count) 字")
                Text("·")
            }
            if model.snapshot != nil { Text("\(model.draft.count) 字") }
        }
        .font(.system(size: 11))
        .foregroundStyle(muted)
        .padding(.horizontal, 19)
        .frame(height: 30)
        .background(shell)
    }

    private var divider: some View { rule.frame(height: 1) }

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
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(primary ? Color.white : ink)
            .padding(.horizontal, 11)
            .frame(height: 30)
            .background(primary ? green : paper, in: RoundedRectangle(cornerRadius: 6))
            .overlay {
                if !primary { RoundedRectangle(cornerRadius: 6).strokeBorder(rule) }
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

private struct FormPane: View {
    @Bindable var model: DemoWorkspace
    let form: BranchForm
    @State private var editing: ObjectProjection?
    @State private var selectedPage = 0

    private var pages: [Int] { Set(form.items.map(\.page)).sorted() }
    private var page: Int { pages.contains(selectedPage) ? selectedPage : (pages.first ?? 0) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                VStack(alignment: .leading, spacing: 5) {
                    Text(model.title).font(.title2.weight(.semibold)).lineLimit(1)
                    Text("\(form.items.count) 個物件  ·  布局 v\(form.version)  ·  \(form.revision.prefix(8))")
                        .font(.system(size: 11, design: .monospaced)).foregroundStyle(muted)
                }
                Spacer()
                Button("重新讀取", systemImage: "arrow.clockwise") {
                    Task { await model.switchLinkedForm(model.mode) }
                }.labelStyle(.iconOnly).buttonStyle(.borderless)
                Button("全部內容") { Task { await model.switchForm(model.mode) } }
                Button("選取原文", systemImage: "text.cursor") {
                    Task { await model.switchForm(.text) }
                }.buttonStyle(WorkbenchButton())
            }.padding(22)
            rule.frame(height: 1)
            if form.items.isEmpty {
                ContentUnavailableView {
                    Label("尚未加入共用內容", systemImage: "text.badge.plus")
                } description: {
                    Text("在文字中選取已儲存的片段，從「重用選區」選擇「加入引用片段」。")
                } actions: {
                    Button("回到文字") { Task { await model.switchForm(.text) } }
                }
            } else if model.mode == .table {
                table
            } else {
                canvas
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(paper).layoutPriority(1)
        .disabled(model.busy)
        .sheet(isPresented: Binding(get: { editing != nil }, set: { if !$0 { editing = nil } })) {
            if let view = editing {
                SourceEditor(model: model, view: view)
            }
        }
    }

    private func move(_ index: Int, _ change: Int) {
        var items = form.items
        guard items.indices.contains(index + change) else { return }
        items.swapAt(index, index + change)
        let result = items
        Task { await model.saveLayout(result, base: form) }
    }

    private var table: some View {
        VStack(spacing: 0) {
            HStack {
                Text("欄位").frame(width: 105, alignment: .leading)
                Text("原文內容").frame(maxWidth: .infinity, alignment: .leading)
                Text("順序")
            }
            .font(.caption.weight(.medium)).foregroundStyle(muted)
            .padding(.horizontal, 20).padding(.vertical, 11).background(inspectorBackground)
            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach(Array(form.projections.enumerated()), id: \.element.object.id) { index, view in
                        HStack(spacing: 8) {
                            Text(view.source.name).lineLimit(1).font(.system(.body, design: .monospaced))
                                .frame(width: 105, alignment: .leading).help(view.source.name)
                            Button { editing = view } label: {
                                HStack {
                                    Text(view.source.text ?? "來源無法定位")
                                        .lineLimit(3).multilineTextAlignment(.leading)
                                    Spacer(minLength: 3)
                                    Image(systemName: view.editable ? "pencil" : "lock").foregroundStyle(muted)
                                }.contentShape(Rectangle())
                            }.buttonStyle(.plain).disabled(!view.editable)
                            Button { move(index, -1) } label: { Image(systemName: "chevron.up") }
                                .disabled(index == 0).accessibilityLabel("上移")
                            Button { move(index, 1) } label: { Image(systemName: "chevron.down") }
                                .disabled(index + 1 == form.items.count).accessibilityLabel("下移")
                        }.buttonStyle(.borderless).padding(.horizontal, 20).padding(.vertical, 16)
                        rule.frame(height: 1)
                    }
                }
            }
            Text("按內容編輯來源。調整順序只改變表格布局。")
                .font(.caption).foregroundStyle(muted).padding(14)
        }
    }

    private var canvas: some View {
        VStack(spacing: 16) {
            HStack {
                Text("16 : 9").font(.system(.caption, design: .monospaced))
                Spacer()
                Picker("頁面", selection: Binding(get: { page }, set: { selectedPage = $0 })) {
                    ForEach(pages, id: \.self) { p in Text("第 \(p + 1) 頁").tag(p) }
                }.labelsHidden().frame(width: 112)
            }
            GeometryReader { proxy in
                let scale = min(proxy.size.width / 1600, proxy.size.height / 900)
                ZStack(alignment: .topLeading) {
                    Color.white
                    ForEach(Array(form.items.enumerated()), id: \.element.id) { index, item in
                        if item.page == page {
                            let view = form.projections[index]
                            CanvasCard(item: item, view: view, scale: scale) { editing = view } onMove: { position in
                                var items = form.items
                                items[index] = position
                                let result = items
                                Task { await model.saveLayout(result, base: form) }
                            }
                        }
                    }
                }
                .frame(width: 1600 * scale, height: 900 * scale)
                .clipped().shadow(color: .black.opacity(0.09), radius: 8, y: 3)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            Text("拖動物件會自動儲存位置。按鉛筆編輯來源。")
                .font(.caption).foregroundStyle(muted)
        }.padding(20).background(shell)
    }
}

private struct CanvasCard: View {
    let item: Placement
    let view: ObjectProjection
    let scale: CGFloat
    let edit: () -> Void
    let onMove: (Placement) -> Void
    @GestureState private var translation = CGSize.zero

    var body: some View {
        HStack(spacing: 5) {
            VStack(alignment: .leading, spacing: 3) {
                Text(view.source.name).font(.system(size: 10, weight: .medium, design: .monospaced))
                    .foregroundStyle(green).lineLimit(1)
                Text(view.source.text ?? "來源無法定位").font(.system(size: max(12, 46 * scale), weight: .medium))
                    .lineLimit(1)
            }.frame(maxWidth: .infinity, alignment: .leading)
            Button(action: edit) { Image(systemName: view.editable ? "pencil" : "lock") }
                .buttonStyle(.borderless).disabled(!view.editable).accessibilityLabel("編輯來源")
        }
        .padding(.horizontal, 9)
        .frame(width: 700 * scale, height: 180 * scale)
        .background(selected, in: RoundedRectangle(cornerRadius: 4))
        .contentShape(Rectangle())
        .gesture(DragGesture(minimumDistance: 4, coordinateSpace: .global)
            .updating($translation) { value, state, _ in state = value.translation }
            .onEnded { value in
                guard scale > 0 else { return }
                var result = item
                result.x = min(900, max(0, item.x + Int((value.translation.width / scale).rounded())))
                result.y = min(720, max(0, item.y + Int((value.translation.height / scale).rounded())))
                onMove(result)
            })
        .offset(x: CGFloat(item.x) * scale + translation.width,
                y: CGFloat(item.y) * scale + translation.height)
        .help(view.source.text ?? "來源無法定位")
    }
}

private struct SourceEditor: View {
    @Bindable var model: DemoWorkspace
    let view: ObjectProjection
    @State private var text = ""
    @State private var diagnostic: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(view.source.name).font(.title2.weight(.semibold))
            Text("儲存後，原文及共用這段內容的物件會一起更新。").foregroundStyle(muted)
            TextEditor(text: $text).font(.body).padding(8)
                .overlay(RoundedRectangle(cornerRadius: 5).stroke(rule))
            if let diagnostic { Text(diagnostic).foregroundStyle(.red).textSelection(.enabled) }
            HStack {
                Spacer()
                Button("取消") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("寫回來源") {
                    Task {
                        if await model.commitObject(view, text: text) {
                            dismiss()
                        } else {
                            diagnostic = model.error ?? "來源已變更。請保留草稿並重新讀取。"
                            model.error = nil
                        }
                    }
                }.keyboardShortcut(.defaultAction).disabled(text.isEmpty)
            }
        }
        .disabled(model.busy).interactiveDismissDisabled()
        .padding(22).frame(width: 480, height: 300)
        .onAppear { text = view.source.text ?? "" }
    }
}
