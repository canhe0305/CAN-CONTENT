import AppKit
import SwiftUI
import CanContentKit
import CanContentCore

/// Where a slide show is: the slide on screen and when it started. Shared by the audience screen
/// and the presenter's screen.
@MainActor @Observable
final class ShowState {
    var page: Int
    let count: Int
    let started = Date()
    /// Black screen (B) or white screen (W), as in Keynote and PowerPoint.
    var blank: Color?
    var onEnd: (() -> Void)?

    init(page: Int, count: Int) {
        self.page = min(max(0, page), max(0, count - 1))
        self.count = count
    }

    func next() { if blank != nil { blank = nil } else if page < count - 1 { page += 1 } else { onEnd?() } }
    func previous() { blank = nil; if page > 0 { page -= 1 } }

    /// Keys for playing slides: → ↓ Space Return PageDown next; ← ↑ Delete PageUp back; Home and
    /// End; B and W black or white screen; Esc or Q ends.
    func key(_ event: NSEvent) -> Bool {
        switch event.keyCode {
        case 124, 125, 49, 36, 76, 121: next()
        case 123, 126, 51, 116: previous()
        case 115: page = 0
        case 119: page = count - 1
        case 53, 12: onEnd?()
        case 11: blank = blank == nil ? .black : nil
        case 13: blank = blank == nil ? .white : nil
        default: return false
        }
        return true
    }
}

/// The speaker notes of a slide, as words: whole paragraphs of condensed points, paragraphs kept
/// in Word only, and the presenter's own prompts.
@MainActor func speakerNotes(_ model: DemoWorkspace, page: Int) -> [String] {
    let own = model.slides.ownNotes(page)
    let condensed = own ? [] : model.slides.fields(page).filter(\.condensed).map { $0.full.map(\.text).joined() }
    let notes = model.slides.notes(page)
        .filter { !own || $0.only }
        .map { $0.only ? DemoWorkspace.commentText($0.text) : $0.runs.map(\.text).joined() }
    return (condensed + notes).filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
}

/// The audience screen: the slide filling the screen on black.
struct AudienceView: View {
    let model: DemoWorkspace
    @Bindable var show: ShowState

    var body: some View {
        ZStack {
            Color.black
            SlideRender(model: model, page: show.page)
            if let blank = show.blank { blank }
        }
        .ignoresSafeArea()
        .contentShape(Rectangle())
        .onTapGesture { show.next() }
    }
}

/// The presenter's screen: the slide now, the next one, the notes, the time, and the buttons.
struct PresenterView: View {
    let model: DemoWorkspace
    @Bindable var show: ShowState

    var body: some View {
        let dark = Color(white: 0.09)
        VStack(spacing: 14) {
            HStack(spacing: 18) {
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    let t = Int(context.date.timeIntervalSince(show.started))
                    HStack(spacing: 18) {
                        Text(String(format: "%02d:%02d", t / 60, t % 60)).font(mono(30, .semibold)).foregroundStyle(.white)
                        Text(context.date, format: .dateTime.hour().minute()).font(mono(16)).foregroundStyle(.white.opacity(0.55))
                    }
                }
                Spacer()
                Text("\(show.page + 1) / \(show.count)").font(mono(20, .semibold)).foregroundStyle(.white)
                Spacer()
                Button { show.previous() } label: { Label("上一張", systemImage: "chevron.left") }.disabled(show.page == 0)
                Button { show.next() } label: { Label(show.page == show.count - 1 ? "結束" : "下一張", systemImage: "chevron.right") }
                Button("黑幕") { show.blank = show.blank == nil ? .black : nil }.help("B：畫面變黑，再按一次回來")
                Button("結束放映") { show.onEnd?() }.help("Esc")
            }
            .buttonStyle(.bordered).tint(.white).controlSize(.large)
            HStack(alignment: .top, spacing: 18) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("現在").font(mono(11, .medium)).foregroundStyle(.white.opacity(0.55))
                    SlideRender(model: model, page: show.page).overlay(Rectangle().stroke(.white.opacity(0.25)))
                    if show.blank != nil { Text("觀眾畫面：黑幕中").font(mono(11)).foregroundStyle(yellow) }
                }
                .frame(maxWidth: .infinity)
                VStack(alignment: .leading, spacing: 10) {
                    Text("下一張").font(mono(11, .medium)).foregroundStyle(.white.opacity(0.55))
                    if show.page + 1 < show.count {
                        SlideRender(model: model, page: show.page + 1).overlay(Rectangle().stroke(.white.opacity(0.25)))
                    } else {
                        Text("最後一張").font(.system(size: 14)).foregroundStyle(.white.opacity(0.55))
                            .frame(maxWidth: .infinity, minHeight: 90)
                    }
                    Text("講者備註").font(mono(11, .medium)).foregroundStyle(.white.opacity(0.55)).padding(.top, 8)
                    ScrollView {
                        let notes = speakerNotes(model, page: show.page)
                        VStack(alignment: .leading, spacing: 12) {
                            if notes.isEmpty {
                                Text("這一張沒有備註").foregroundStyle(.white.opacity(0.4))
                            }
                            ForEach(Array(notes.enumerated()), id: \.offset) { _, note in
                                Text(note).foregroundStyle(.white)
                            }
                        }
                        .font(.system(size: 20))
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .frame(width: 420)
            }
        }
        .padding(24)
        .background(dark)
    }
}

/// A window that plays slides: borderless over a whole screen.
final class ShowWindow: NSWindow {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }
}

/// Plays the slides: the audience screen full screen, and with two screens the presenter's screen
/// on the one the app is on. Rehearsing shows the presenter's screen alone.
@MainActor final class SlideShow {
    static let shared = SlideShow()
    private var windows: [NSWindow] = []
    private var state: ShowState?
    private var options: NSApplication.PresentationOptions = []
    private var monitor: Any?

    var playing: Bool { state != nil }

    func start(_ model: DemoWorkspace, from page: Int, rehearse: Bool = false) {
        guard !playing, !model.slides.pages.isEmpty else { return }
        let show = ShowState(page: page, count: model.slides.pages.count)
        show.onEnd = { [weak self] in self?.stop() }
        state = show
        let here = NSApp.keyWindow?.screen ?? NSScreen.main ?? NSScreen.screens[0]
        let other = NSScreen.screens.first { $0 != here }
        if rehearse {
            open(PresenterView(model: model, show: show), on: here, show: show)
        } else if let other {
            open(AudienceView(model: model, show: show), on: other, show: show)
            open(PresenterView(model: model, show: show), on: here, show: show)
        } else {
            open(AudienceView(model: model, show: show), on: here, show: show)
        }
        // The show's keys, whichever of its windows has them.
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak show] event in
            guard let show, event.window is ShowWindow, !event.modifierFlags.contains(.command) else { return event }
            return show.key(event) ? nil : event
        }
        options = NSApp.presentationOptions
        NSApp.presentationOptions = [.hideDock, .hideMenuBar]
        NSCursor.setHiddenUntilMouseMoves(true)
        windows.last?.makeKeyAndOrderFront(nil)
    }

    private func open<V: View>(_ view: V, on screen: NSScreen, show: ShowState) {
        let w = ShowWindow(contentRect: screen.frame, styleMask: [.borderless], backing: .buffered, defer: false, screen: screen)
        w.contentViewController = NSHostingController(rootView: view.preferredColorScheme(.dark))
        w.setFrame(screen.frame, display: true)
        w.level = .statusBar
        w.backgroundColor = .black
        w.isReleasedWhenClosed = false
        w.collectionBehavior = [.fullScreenAuxiliary, .canJoinAllSpaces]
        w.orderFront(nil)
        windows.append(w)
    }

    func stop() {
        for w in windows { w.orderOut(nil) }
        windows = []
        state = nil
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
        NSApp.presentationOptions = options
    }
}
