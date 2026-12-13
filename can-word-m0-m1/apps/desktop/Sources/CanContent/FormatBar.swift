import AppKit
import SwiftUI

/// One bar for all three views.
struct FormatBar: View {
    @Bindable var model: DemoWorkspace

    var body: some View {
        HStack(spacing: 14) {
            Group {
                Button("H1") { model.formatParagraph("# ") }.help("主標題 · 開始新投影片")
                Button("H2") { model.formatParagraph("## ") }.help("小標題 · 開始新投影片")
                Button { model.formatParagraph("- ") } label: { Image(systemName: "list.bullet") }.help("項目符號")
                Button { model.toggleNumbered() } label: { Image(systemName: "list.number") }.help("編號清單")
                rule.frame(width: 1, height: 18)
                Button { model.toggleInline("**") } label: { Image(systemName: "bold") }
                    .keyboardShortcut("b", modifiers: .command).help("粗體（⌘B）· 未選取時套用整段")
                Button { model.toggleInline("*") } label: { Image(systemName: "italic") }
                    .keyboardShortcut("i", modifiers: [.command, .shift]).help("斜體（⇧⌘I）· 未選取時套用整段")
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

/// Markdown emphasis as an attributed string for display; markers are hidden.
func emphasized(_ text: String) -> AttributedString {
    var out = AttributedString()
    var bold = false, italic = false
    var buffer = ""
    func flush() {
        guard !buffer.isEmpty else { return }
        var piece = AttributedString(buffer)
        var intent: InlinePresentationIntent = []
        if bold { intent.insert(.stronglyEmphasized) }
        if italic { intent.insert(.emphasized) }
        piece.inlinePresentationIntent = intent
        out += piece
        buffer = ""
    }
    let chars = Array(text)
    let opens = chars.filter { $0 == "*" }.count
    var i = 0
    // Unbalanced markers stay literal, as in can_conversion::runs.
    guard opens > 0, balanced(text) else { return AttributedString(text) }
    while i < chars.count {
        if chars[i] == "*" {
            flush()
            if i + 1 < chars.count, chars[i + 1] == "*" { bold.toggle(); i += 2 } else { italic.toggle(); i += 1 }
        } else { buffer.append(chars[i]); i += 1 }
    }
    flush()
    return out
}

private func balanced(_ text: String) -> Bool {
    var bold = false, italic = false
    let chars = Array(text)
    var i = 0
    while i < chars.count {
        if chars[i] == "*" {
            if i + 1 < chars.count, chars[i + 1] == "*" { bold.toggle(); i += 2 } else { italic.toggle(); i += 1 }
        } else { i += 1 }
    }
    return !bold && !italic
}
