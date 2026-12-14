import AppKit
import SwiftUI
import UniformTypeIdentifiers
import CanContentKit
import CanContentCore
import CanContentWord
import CanContentSlides

/// 設定 (⌘,): the app's look, and how Word and the slides open. Nothing here changes a paper.
struct SettingsView: View {
    enum Page: String, CaseIterable { case look = "外觀", writing = "寫作", slides = "投影片" }
    @State private var page = Page.look

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 6) {
                ForEach(Page.allCases, id: \.self) { p in
                    Button { page = p } label: {
                        Text(p.rawValue).font(.system(size: 13, weight: page == p ? .semibold : .medium))
                            .foregroundStyle(page == p ? Color.white : ink)
                            .padding(.horizontal, 16).frame(height: 28)
                            .background(RoundedRectangle(cornerRadius: corner, style: .continuous).fill(page == p ? ink : Color.clear))
                            .contentShape(Rectangle())
                    }.buttonStyle(.plain)
                }
                Spacer()
            }
            .padding(.horizontal, 20).frame(height: 52)
            .background(paper)
            Group {
                switch page {
                case .look: ThemeEditor()
                case .writing: WritingSettings()
                case .slides: SlidesSettings()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(paper2)
        }
        .foregroundStyle(ink)
        .frame(width: 820, height: 620)
    }
}

/// Choose a theme, or make one: every change shows at once, in the app and in the preview here.
private struct ThemeEditor: View {
    @State private var store = ThemeStore.shared

    var body: some View {
        let current = store.theme
        HStack(alignment: .top, spacing: 0) {
            VStack(alignment: .leading, spacing: 10) {
                Text("主題").font(.system(size: 12, weight: .semibold)).foregroundStyle(muted)
                ScrollView {
                    VStack(spacing: 4) {
                        ForEach(store.all) { theme in
                            Button { store.use(theme) } label: { ThemeRow(theme: theme, on: theme.id == current.id, preset: store.isPreset(theme)) }
                                .buttonStyle(.plain)
                        }
                    }
                }
                VStack(alignment: .leading, spacing: 6) {
                    Button("＋ 以目前主題建立我的主題") { _ = store.copy(of: current) }
                    Button("匯入主題…") { importTheme() }
                    Button("匯出目前主題…") { exportTheme(current) }
                    if !store.isPreset(current) {
                        Button("刪除「\(current.name)」") { store.delete(current) }.foregroundStyle(signal)
                    }
                }
                .buttonStyle(.plain).font(.system(size: 12, weight: .medium))
            }
            .padding(20).frame(width: 230).frame(maxHeight: .infinity, alignment: .top)
            .background(paper)

            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    ThemePreview().frame(height: 150)
                    if store.isPreset(current) {
                        Text("「\(current.name)」是預設主題。改任何一項，會自動建立一份「\(current.name) 副本」來改，原本的不變。")
                            .font(.system(size: 11.5)).foregroundStyle(muted).fixedSize(horizontal: false, vertical: true)
                    } else {
                        HStack {
                            Text("名稱").font(.system(size: 12, weight: .medium)).frame(width: 96, alignment: .leading)
                            TextField("主題名稱", text: binding(\.name)).textFieldStyle(.roundedBorder).frame(width: 220)
                        }
                    }
                    group("底與面") {
                        colour("底色", "頁面和投影片周圍", \.ground)
                        colour("面板", "上方工具列、側欄", \.plane)
                        colour("文字", "介面上的字", \.ink)
                        colour("次要文字", "說明、編號", \.muted)
                    }
                    group("三種形式") {
                        colour("Word", "WORD 標籤、Word 的底色", \.word)
                        colour("兩者", "滑桿中段", \.both)
                        colour("Slides", "SLIDES 標籤、投影片的底色", \.slides)
                    }
                    group("強調") {
                        colour("正在進行", "游標、目前投影片、警示", \.accent)
                        colour("選取與滑過", "滑鼠移過、選中的項目", \.mark)
                        colour("暖色", "儲存按鈕漸層", \.warm)
                        colour("亮色", "文件全貌條上的游標", \.bright)
                        colour("冷色", "濃縮成一句的段落", \.cool)
                    }
                    group("形狀與質感") {
                        HStack {
                            Text("底色帶形式色").font(.system(size: 12, weight: .medium)).frame(width: 96, alignment: .leading)
                            Slider(value: binding(\.tint), in: 0.08...0.4).frame(width: 220)
                            Text("\(Int((current.tint * 100).rounded()))%").font(mono(11)).foregroundStyle(muted)
                        }
                        HStack {
                            Text("圓角").font(.system(size: 12, weight: .medium)).frame(width: 96, alignment: .leading)
                            Slider(value: binding(\.radius), in: 0...20, step: 1).frame(width: 220)
                            Text(current.radius == 0 ? "直角" : "\(Int(current.radius)) pt").font(mono(11)).foregroundStyle(muted)
                        }
                        Toggle("底色上的淡點格", isOn: binding(\.dots))
                        Toggle("指令用等寬字", isOn: binding(\.mono))
                    }
                    Text("主題只改 App 的外觀。匯出的 Word、PDF、PowerPoint 和投影片的配色不受影響。")
                        .font(.system(size: 11)).foregroundStyle(muted)
                }
                .padding(24)
            }
        }
    }

    /// A field of the current theme. Changing a preset makes the user's own copy first.
    private func binding<V>(_ key: WritableKeyPath<Theme, V>) -> Binding<V> {
        Binding(get: { store.theme[keyPath: key] }, set: { value in
            var theme = store.isPreset(store.theme) ? store.copy(of: store.theme) : store.theme
            theme[keyPath: key] = value
            store.save(theme)
        })
    }

    private func colour(_ label: String, _ help: String, _ key: WritableKeyPath<Theme, String>) -> some View {
        HStack(spacing: 10) {
            Text(label).font(.system(size: 12, weight: .medium)).frame(width: 96, alignment: .leading)
            ColorPicker("", selection: Binding(
                get: { Color(hex: store.theme[keyPath: key]) },
                set: { binding(key).wrappedValue = NSColor($0).hex }), supportsOpacity: false)
                .labelsHidden()
            Text("#" + store.theme[keyPath: key]).font(mono(11)).foregroundStyle(muted).frame(width: 64, alignment: .leading)
            Text(help).font(.system(size: 11)).foregroundStyle(muted)
        }
    }

    private func group<Content: View>(_ title: String, @ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.system(size: 12, weight: .semibold)).foregroundStyle(muted)
            content()
        }
    }

    private func exportTheme(_ theme: Theme) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = theme.name + ".cantheme"
        panel.allowedContentTypes = [UTType(filenameExtension: "cantheme") ?? .json]
        guard panel.runModal() == .OK, let url = panel.url, let data = ThemeStore.data(theme) else { return }
        try? data.write(to: url, options: .atomic)
    }

    private func importTheme() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [UTType(filenameExtension: "cantheme") ?? .json, .json]
        guard panel.runModal() == .OK, let url = panel.url, let data = try? Data(contentsOf: url) else { return }
        if store.read(data) == nil {
            let alert = NSAlert()
            alert.messageText = "無法讀取這個主題檔"
            alert.informativeText = "請確認是 CAN CONTENT 匯出的 .cantheme 檔。"
            alert.runModal()
        }
    }
}

/// A theme in the list: its name and its colours.
private struct ThemeRow: View {
    let theme: Theme
    let on: Bool
    let preset: Bool

    var body: some View {
        HStack(spacing: 8) {
            HStack(spacing: 0) {
                ForEach([theme.ground, theme.plane, theme.word, theme.both, theme.slides, theme.accent, theme.mark], id: \.self) { hex in
                    Color(hex: hex).frame(width: 9, height: 22)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: min(4, theme.radius), style: .continuous))
            VStack(alignment: .leading, spacing: 1) {
                Text(theme.name).font(.system(size: 12.5, weight: on ? .semibold : .regular)).lineLimit(1)
                Text(preset ? "預設" : "我的").font(.system(size: 10)).foregroundStyle(muted)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 8).padding(.vertical, 6)
        .background(RoundedRectangle(cornerRadius: corner, style: .continuous).fill(on ? selected : Color.clear))
        .contentShape(Rectangle())
    }
}

/// The app in small, in the theme: bars as planes, Word and Slides on their grounds, the slider.
private struct ThemePreview: View {
    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Text("城市中的設計實踐").font(.system(size: 10, weight: .semibold))
                Spacer()
                FormSlider(layout: .constant(.both), split: .constant(0.5), drag: EdgeDrag()).scaleEffect(0.7).frame(width: 170, height: 22)
                Spacer()
                Text("儲存版本").font(mono(9, .bold)).padding(.horizontal, 8).frame(height: 16)
                    .background(RoundedRectangle(cornerRadius: corner * 0.7, style: .continuous).fill(heat))
            }
            .padding(.horizontal, 10).frame(height: 30).background(paper)
            HStack(spacing: 8) {
                ForEach(["B", "I", "U", "螢光", "顏色", "連結"], id: \.self) { Text($0).font(.system(size: 9, weight: .medium)) }
                Spacer()
            }
            .padding(.horizontal, 10).frame(height: 22).background(paper2)
            HStack(spacing: 0) {
                ZStack(alignment: .topLeading) {
                    FieldGrid(ground: wordGround)
                    FormTag("WORD", blue).scaleEffect(0.8).padding(6)
                    Color.white.frame(width: 70, height: 72).offset(x: 40, y: 28)
                }
                ZStack(alignment: .topLeading) {
                    FieldGrid(ground: slidesGround)
                    FormTag("SLIDES", pink).scaleEffect(0.8).padding(6)
                    Color.white.frame(width: 120, height: 66).offset(x: 30, y: 30)
                }
            }
            HStack { Text("38,967 字").font(mono(8)).foregroundStyle(muted); Spacer() }
                .padding(.horizontal, 10).frame(height: 18).background(paper2)
        }
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }
}

private struct WritingSettings: View {
    @AppStorage("CANContentPaged") private var paged = true
    @AppStorage("CANContentOutline") private var outline = true

    var body: some View {
        Form {
            Picker("Word 的顯示方式", selection: $paged) {
                Text("頁面（和匯出的 Word 一樣分頁）").tag(true)
                Text("連續（一欄寫到底）").tag(false)
            }
            Toggle("顯示大綱", isOn: $outline)
        }
        .formStyle(.grouped).padding(12)
    }
}

private struct SlidesSettings: View {
    @AppStorage("CANSlidesZoom") private var zoom = 1.0

    var body: some View {
        Form {
            Picker("投影片大小", selection: $zoom) {
                ForEach([0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 3.0], id: \.self) { z in
                    Text(z == 1 ? "符合寬度" : "\(Int(z * 100))%").tag(z)
                }
            }
            Text("放映時按 → 或空白鍵下一張，← 上一張，B 黑幕，Esc 結束。").font(.system(size: 11)).foregroundStyle(muted)
        }
        .formStyle(.grouped).padding(12)
    }
}

/// The settings window, one for the app.
@MainActor enum SettingsWindow {
    private static var window: NSWindow?

    static func show() {
        if let window { window.makeKeyAndOrderFront(nil); return }
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 820, height: 620), styleMask: [.titled, .closable], backing: .buffered, defer: false)
        w.title = "設定"
        w.isReleasedWhenClosed = false
        w.contentViewController = NSHostingController(rootView: SettingsView().preferredColorScheme(.light))
        w.center()
        window = w
        w.makeKeyAndOrderFront(nil)
    }
}
