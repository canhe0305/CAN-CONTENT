import AppKit

/// CAN CONTENT has one window owner. Finder, Dock and the menus all target this workspace.
@MainActor
final class ContentDesktopDelegate: NSObject, NSApplicationDelegate {
    private let register: @MainActor () -> Void
    private var reviewing = false
    private var model:DemoWorkspace? {ContentWorkspaceWindow.activeModel}
    init(register:@escaping @MainActor () -> Void){self.register=register}

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.appearance = NSAppearance(named:.aqua)
        installMenu()
        if CommandLine.arguments.dropFirst() == ["--content-smoke"] {
            Task { await ContentWorkspaceWindow.runSmoke() }
            return
        }
        register()
        ContentWorkspaceWindow.show()
        NSApp.activate(ignoringOtherApps:true)
    }
    func applicationShouldOpenUntitledFile(_ sender:NSApplication)->Bool{false}
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows:Bool)->Bool{
        ContentWorkspaceWindow.show()
        return true
    }
    func application(_ application:NSApplication,open urls:[URL]){
        Task {
            for url in urls where url.isFileURL {await ContentWorkspaceWindow.openFile(url)}
        }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool{true}
    func applicationShouldTerminate(_ sender:NSApplication)->NSApplication.TerminateReply{
        guard !reviewing,!ContentWorkspaceWindow.isBusy else{return .terminateCancel}
        guard ContentWorkspaceWindow.hasDraft else{return .terminateNow}
        reviewing=true
        Task {
            let ready=await ContentWorkspaceWindow.prepareToQuit()
            reviewing=false
            sender.reply(toApplicationShouldTerminate:ready)
        }
        return .terminateLater
    }
    @objc private func newFile(){Task {await model?.newDocument()}}
    @objc private func open(){Task {await model?.chooseImport()}}
    @objc private func save(){ContentWorkspaceWindow.saveVersion()}
    @objc private func export(){Task {await model?.exportCurrent("pptx")}}
    @objc private func images(){model?.chooseImages()}

    private func installMenu(){
        let bar=NSMenu()
        func menu(_ title:String)->NSMenu{
            let m=NSMenu(title:title)
            bar.addItem(withTitle:title,action:nil,keyEquivalent:"").submenu=m
            return m
        }
        let app=menu("CAN CONTENT")
        app.addItem(withTitle:"關於 CAN CONTENT",action:#selector(NSApplication.orderFrontStandardAboutPanel(_:)),keyEquivalent:"")
        app.addItem(.separator())
        app.addItem(withTitle:"隱藏 CAN CONTENT",action:#selector(NSApplication.hide(_:)),keyEquivalent:"h")
        app.addItem(withTitle:"結束 CAN CONTENT",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
        let file=menu("檔案")
        for (title,selector,key) in [("新增文稿",#selector(newFile),"n"),("開啟…",#selector(open),"o"),("儲存版本",#selector(save),"s"),("插入圖片…",#selector(images),"i"),("匯出 PowerPoint…",#selector(export),"e")] {
            file.addItem(withTitle:title,action:selector,keyEquivalent:key).target=self
        }
        file.addItem(.separator())
        file.addItem(withTitle:"關閉",action:#selector(NSWindow.performClose(_:)),keyEquivalent:"w")
        let edit=menu("編輯")
        for (t,s,k) in [("復原","undo:","z"),("重做","redo:","Z"),("剪下","cut:","x"),("複製","copy:","c"),("貼上","paste:","v"),("全選","selectAll:","a")] {
            edit.addItem(withTitle:t,action:NSSelectorFromString(s),keyEquivalent:k)
        }
        let windows=menu("視窗")
        windows.addItem(withTitle:"最小化",action:#selector(NSWindow.performMiniaturize(_:)),keyEquivalent:"m")
        windows.addItem(withTitle:"縮放",action:#selector(NSWindow.performZoom(_:)),keyEquivalent:"")
        NSApp.windowsMenu=windows
        NSApp.mainMenu=bar
    }
}
