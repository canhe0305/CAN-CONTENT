import AppKit

/// CAN CONTENT has one window owner. Finder, Dock and the menus all target this workspace.
@MainActor
final class ContentDesktopDelegate: NSObject, NSApplicationDelegate, NSMenuItemValidation {
    private let register: @MainActor () -> Void
    private var reviewing = false
    private var model:DemoWorkspace? {ContentWorkspaceWindow.activeModel}
    init(register:@escaping @MainActor () -> Void){self.register=register}

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.appearance = NSAppearance(named:.aqua)
        installMenu()
        watchObjectKeys()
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
    @objc private func heading1(){model?.formatParagraph("# ")}
    @objc private func heading2(){model?.formatParagraph("## ")}
    @objc private func heading3(){model?.formatParagraph("### ")}
    @objc private func quoteBlock(){model?.formatParagraph("> ")}
    @objc private func footnote(){model?.insertFootnote()}
    @objc private func contents(){model?.insertContents()}
    @objc private func figureCaption(){model?.insertCaption("圖")}
    @objc private func tableCaption(){model?.insertCaption("表")}
    @objc private func newTable(){model?.insertTable()}
    @objc private func tableRow(){model?.addTableRow()}
    @objc private func tableColumn(){model?.addTableColumn()}
    @objc private func dropTableRow(){model?.deleteTableRow()}
    @objc private func dropTableColumn(){model?.deleteTableColumn()}
    @objc private func bullets(){model?.formatParagraph("- ")}
    @objc private func numbers(){model?.toggleNumbered()}
    @objc private func bold(){model?.toggleInline("**")}
    @objc private func italic(){model?.toggleInline("*")}
    @objc private func underline(){model?.toggleWrap("<u>","</u>")}
    @objc private func strike(){model?.toggleInline("~~")}
    @objc private func superscript(){model?.toggleScript("sup")}
    @objc private func subscript_(){model?.toggleScript("sub")}
    @objc private func link(){model?.toggleLink()}
    @objc private func bigger(){model?.changeSize(2,by:1)}
    @objc private func smaller(){model?.changeSize(2,by:-1)}
    @objc private func showView(_ item:NSMenuItem){
        UserDefaults.standard.set(PaneLayout.allCases[item.tag].rawValue,forKey:"CANContentPaneLayout")
    }

    // Edit commands: text being typed (Word, a slide text box, a dialog) keeps the standard
    // behaviour; otherwise they act on the workspace: its one undo history and the selected slide object.
    private var mainWindow:NSWindow? { ContentWorkspaceWindow.window }
    private var typingTarget:Bool {
        guard let key=NSApp.keyWindow else { return false }
        if key !== mainWindow { return true }
        return key.firstResponder is NSText
    }
    private func forward(_ action:String,_ sender:Any?){ NSApp.sendAction(NSSelectorFromString(action),to:nil,from:sender) }
    @objc private func undoEdit(_ sender:Any?){
        if typingTarget && (NSApp.keyWindow !== mainWindow) { forward("undo:",sender); return }
        model?.undo.undo()
    }
    @objc private func redoEdit(_ sender:Any?){
        if typingTarget && (NSApp.keyWindow !== mainWindow) { forward("redo:",sender); return }
        model?.undo.redo()
    }
    @objc private func cutEdit(_ sender:Any?){ typingTarget ? forward("cut:",sender) : model?.cutObject() }
    @objc private func copyEdit(_ sender:Any?){ typingTarget ? forward("copy:",sender) : model?.copyObject() }
    @objc private func pasteEdit(_ sender:Any?){ typingTarget ? forward("paste:",sender) : model?.pasteObject() }
    @objc private func deleteEdit(_ sender:Any?){ typingTarget ? forward("delete:",sender) : model?.deleteObject() }
    @objc private func selectAllEdit(_ sender:Any?){ if typingTarget { forward("selectAll:",sender) } }

    func validateMenuItem(_ item:NSMenuItem)->Bool{
        guard let model else { return item.action != #selector(undoEdit(_:)) && item.action != #selector(redoEdit(_:)) }
        let outside = typingTarget && NSApp.keyWindow !== mainWindow
        switch item.action {
        case #selector(undoEdit(_:)):
            if outside { return NSApp.target(forAction:NSSelectorFromString("undo:"),to:nil,from:item) != nil }
            item.title = "復原"
            return model.undo.canUndo && model.canWrite
        case #selector(redoEdit(_:)):
            if outside { return NSApp.target(forAction:NSSelectorFromString("redo:"),to:nil,from:item) != nil }
            return model.undo.canRedo && model.canWrite
        case #selector(cutEdit(_:)),#selector(deleteEdit(_:)):
            return typingTarget || model.canEditObject
        case #selector(copyEdit(_:)):
            return typingTarget || model.pickedObject != nil
        case #selector(pasteEdit(_:)):
            return typingTarget || model.canWrite
        case #selector(selectAllEdit(_:)):
            return typingTarget
        default:
            return true
        }
    }

    /// Delete or Backspace removes the selected slide object when no text is being edited.
    private func watchObjectKeys(){
        NSEvent.addLocalMonitorForEvents(matching:.keyDown){ [weak self] event in
            guard let self, event.keyCode == 51 || event.keyCode == 117,
                  event.modifierFlags.intersection([.command,.option,.control,.shift]).isEmpty,
                  !self.typingTarget, NSApp.keyWindow === self.mainWindow,
                  let model=self.model, model.canEditObject else { return event }
            model.deleteObject()
            return nil
        }
    }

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
        for (title,selector,key) in [("新增文稿",#selector(newFile),"n"),("開啟…",#selector(open),"o"),("儲存版本",#selector(save),"s"),("插入圖片…",#selector(images),"I"),("匯出 PowerPoint…",#selector(export),"e")] {
            file.addItem(withTitle:title,action:selector,keyEquivalent:key).target=self
        }
        file.addItem(.separator())
        file.addItem(withTitle:"關閉",action:#selector(NSWindow.performClose(_:)),keyEquivalent:"w")
        let edit=menu("編輯")
        let edits:[(String,Selector,String)]=[("復原",#selector(undoEdit(_:)),"z"),("重做",#selector(redoEdit(_:)),"Z"),
            ("剪下",#selector(cutEdit(_:)),"x"),("複製",#selector(copyEdit(_:)),"c"),("貼上",#selector(pasteEdit(_:)),"v"),
            ("刪除",#selector(deleteEdit(_:)),""),("全選",#selector(selectAllEdit(_:)),"a")]
        for (i,(t,s,k)) in edits.enumerated() {
            if i == 2 { edit.addItem(.separator()) }
            edit.addItem(withTitle:t,action:s,keyEquivalent:k).target=self
        }
        // Shortcuts follow Pages and Word: ⌘B ⌘I, ⇧⌘7 / ⇧⌘8 lists, ⌥⌘1 / ⌥⌘2 headings, ⌘+ / ⌘− text size.
        let format=menu("格式")
        let formats:[(String,Selector,String,NSEvent.ModifierFlags)]=[
            ("粗體",#selector(bold),"b",[.command]),("斜體",#selector(italic),"i",[.command]),
            ("底線",#selector(underline),"u",[.command]),("刪除線",#selector(strike),"x",[.command,.shift]),
            ("上標",#selector(superscript),"=",[.command,.control]),("下標",#selector(subscript_),"-",[.command,.control]),
            ("連結",#selector(link),"k",[.command]),
            ("主標題",#selector(heading1),"1",[.command,.option]),("小標題",#selector(heading2),"2",[.command,.option]),
            ("三級標題",#selector(heading3),"3",[.command,.option]),("引用區塊",#selector(quoteBlock),"q",[.command,.option]),
            ("項目符號",#selector(bullets),"8",[.command,.shift]),("編號清單",#selector(numbers),"7",[.command,.shift]),
            ("放大正文",#selector(bigger),"+",[.command]),("縮小正文",#selector(smaller),"-",[.command]),
            ("插入註腳",#selector(footnote),"f",[.command,.option]),("插入目錄",#selector(contents),"",[]),
            ("插入圖題",#selector(figureCaption),"",[]),("插入表題",#selector(tableCaption),"",[]),
            ("插入表格",#selector(newTable),"t",[.command,.option]),("表格：新增列",#selector(tableRow),"",[]),("表格：新增欄",#selector(tableColumn),"",[]),
            ("表格：刪除列",#selector(dropTableRow),"",[]),("表格：刪除欄",#selector(dropTableColumn),"",[])]
        for (i,(title,selector,key,mods)) in formats.enumerated() {
            if i == 2 || i == 7 || i == 13 || i == 15 || i == 19 { format.addItem(.separator()) }
            let item=format.addItem(withTitle:title,action:selector,keyEquivalent:key)
            item.keyEquivalentModifierMask=mods
            item.target=self
        }
        // Find and replace: the editor's own find bar (⌘F, ⌥⌘R, ⌘G, ⇧⌘G).
        edit.addItem(.separator())
        for (t,tag,k,mods) in [("尋找…",1,"f",NSEvent.ModifierFlags.command),("尋找並取代…",12,"r",[.command,.option]),
                               ("找下一個",2,"g",.command),("找上一個",3,"g",[.command,.shift])] {
            let item=edit.addItem(withTitle:t,action:#selector(NSResponder.performTextFinderAction(_:)),keyEquivalent:k)
            item.tag=tag
            item.keyEquivalentModifierMask=mods
        }
        let view=menu("顯示")
        for (i,layout) in PaneLayout.allCases.enumerated() {
            let item=view.addItem(withTitle:layout.rawValue,action:#selector(showView(_:)),keyEquivalent:String(i+1))
            item.tag=i
            item.target=self
        }
        let windows=menu("視窗")
        windows.addItem(withTitle:"最小化",action:#selector(NSWindow.performMiniaturize(_:)),keyEquivalent:"m")
        windows.addItem(withTitle:"縮放",action:#selector(NSWindow.performZoom(_:)),keyEquivalent:"")
        NSApp.windowsMenu=windows
        NSApp.mainMenu=bar
    }
}
