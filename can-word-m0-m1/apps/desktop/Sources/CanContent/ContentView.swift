import SwiftUI

private let ink = Color(red: 0.14, green: 0.18, blue: 0.15)
private let muted = Color(red: 0.36, green: 0.40, blue: 0.36)
private let green = Color(red: 0.20, green: 0.34, blue: 0.28)
private let rule = Color(red: 0.85, green: 0.86, blue: 0.82)
private let shell = Color(red: 0.94, green: 0.94, blue: 0.91)
private let rail = Color(red: 0.92, green: 0.93, blue: 0.89)
private let paper = Color(red: 0.992, green: 0.989, blue: 0.975)
private let inspectorBackground = Color(red: 0.965, green: 0.966, blue: 0.938)
private let selected = Color(red: 0.87, green: 0.91, blue: 0.86)

private enum InspectorTab: String, CaseIterable {
    case history = "版本"
    case references = "引用"
}

struct ContentView: View {
    @Bindable var model: DemoWorkspace
    @State private var tab = InspectorTab.history
    @State private var naming: NamingAction?

    var body: some View {
        VStack(spacing: 0) {
            toolbar
            divider
            HStack(spacing: 0) {
                sidebar
                rule.frame(width: 1)
                writingPane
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
                    if action == .reference, model.quote?.name == name { tab = .references }
                    if action == .branch, model.branch == name { tab = .history }
                }
            }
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
            Text("CAN CONTENT")
                .font(.system(size: 17, weight: .semibold))
                .tracking(1.6)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            Button("匯入文字", systemImage: "arrow.down.doc") { Task { await model.chooseImport() } }
                .buttonStyle(WorkbenchButton())
                .disabled(model.busy || model.snapshot == nil)
            Button("儲存版本", systemImage: "checkmark") { Task { await model.save() } }
                .buttonStyle(WorkbenchButton(primary: true))
                .disabled(!model.canSave)
                .help("儲存版本（⌘S）")
        }
        .padding(.leading, 84)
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
                } else {
                    Button("固定選區", systemImage: "quote.opening") { naming = .reference }
                        .buttonStyle(WorkbenchButton())
                        .disabled(!model.canPin)
                        .help("選取已儲存的文字，建立固定版本引用")
                }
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

    private var quotesPanel: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                sectionTitle("固定引用")
                Spacer()
                Button {
                    naming = .reference
                } label: {
                    Image(systemName: "plus")
                }
                .buttonStyle(WorkbenchButton())
                .disabled(!model.canPin)
                .accessibilityLabel("固定引用選區")
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 9) {
                    ForEach(model.catalog.references, id: \.self) { name in
                        Button { Task { await model.selectQuote(name) } } label: {
                            HStack(spacing: 8) {
                                Image(systemName: "quote.opening")
                                    .font(.system(size: 10, weight: .medium))
                                Text(name)
                                    .lineLimit(1)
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
                        VStack(alignment: .leading, spacing: 10) {
                            Text(quote.text)
                                .font(.system(size: 15))
                                .lineSpacing(4)
                                .textSelection(.enabled)
                            Text("來源版本 \(quote.selection.revision.prefix(8))")
                                .font(.caption)
                                .foregroundStyle(muted)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(12)
                        .background(paper, in: RoundedRectangle(cornerRadius: 7))
                        .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(rule))
                    } else {
                        Text("選取已儲存的文字，使用「固定選區」建立引用。")
                            .font(.callout)
                            .foregroundStyle(muted)
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 21)
        .padding(.bottom, 16)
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
