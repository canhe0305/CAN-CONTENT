# CAN CONTENT 0.3.52 · Claude 工程交接

> 接手請先讀 [AGENTS.md](AGENTS.md)：現況、在哪裡改、紅線、驗證與發布都在那裡。本檔是各版改動的細節，最新的在最上面；下方「進行中」「計畫」等段落是當時的記錄，以 AGENTS.md 為準。

**2026-12-16 · 0.3.52 已發版**（build 55，安裝包 `CAN-CONTENT-0.3.52-macOS-arm64.zip`）：(1) **修復講者備註閃退**：`Slides/NotesView.swift` 的 `addToolTip(_:owner:userData:)` 原本傳入臨時橋接的 `NSString`（AppKit 不強引用 `owner`），滑鼠停留觸發 `-[NSToolTipManager displayToolTip:]` 時存取已釋放記憶體導致 PAC trap 閃退（見 `CanContent-2026-12-15-122426.ips`）；改為 `owner: self` 並實作 `NSViewToolTipOwner` 持有提示字典。(2) **畫布與講者備註零重複、英文分句與門檻修正**：`crates/conversion/src/lib.rs` 濃縮門檻由裸字元 80 改為視覺字重 `weigh >= 880`（中文仍 80 字、英文約 147 字元）；分句器新增縮寫與編號保護（`Figure 2.`、`Table 1.`、`e.g.`、`Dr.`、`et al.` 不誤切，句尾年份如 `2023.` 照常斷句）；濃縮段落的 `Block.full` 不再重複包含已在畫布顯示的那句，只留未上畫布的其餘句子（改寫版仍保留「原文」），卡片備註、放映講者畫面與 PPTX 匯出三處一致；`StillCard` 與 `SlidesPane` 的備註標籤改為「其餘」（濃縮）或「原文」（改寫），並補齊 Swift 端英文 `.` 與 `\n` 分句（`DemoWorkspace.splitSentences`）。(3) **手動段落拆分與移入備註**：`Core/SlidePlan.swift` 的 `editPaper` 取消強制合併 `\n\n`，在備註裡按空行即可拆成多段（`只在 Word` 各段保留 `<!-- can:notes -->`）；備註每句按鈕「拆成文字框」（`splitSentenceToSlide`）改為真正切出為獨立文字框並從備註移除（零重複），右鍵支援「在這句前面／後面拆成兩段」；畫布物件列與右鍵新增「拆分」選單（按換行拆成多個文字框、按句子拆成多個文字框、這句留畫布其餘進備註）；畫布雙擊編輯文字框（`RichText.swift`）支援游標處右鍵與快捷鍵 `⌘↩` 拆成另一個文字框、`⌥⌘↩` 將游標後移進講者備註。(4) **納入 12-15 折紙圖示更新**：一併提交 `ContentLogo.png` 與 `content_icon.swift` 寬幅裁切調整。驗證：`cargo test --workspace --locked` 137 通過；`notes`、`m35`（新增去重／英文分句／拆分檢查）、`m34`、`still`、`sizes`、`table`、`pagewords` 全過；`drag` 連跑三輪全過（拖動最長主執行緒等待 ≤ 4.8 ms）。

**2026-12-15 · 0.3.51 已發版**（0.3.51 新圖示：使用者給的雕塑圖（`apps/desktop/Resources/ContentLogo.png`，原圖 2048 縮成 1024），`tools/content_icon.swift` 放進白色圓角方塊、加陰影與細邊，產生各尺寸；README 頂端也放上。AGENTS.md 重寫為接手入口（現況、修改位置、紅線、驗證、發布）。打包腳本支援 Developer ID 簽名與公證（`CAN_SIGN_IDENTITY`、`CAN_NOTARY_PROFILE`），未設時照舊 ad-hoc。debug 版因 0.3.46 模組化編不過（只在 DEBUG 的匯入測試用到 Core 內部），改由 `ContentEngine.importForSmoke` 提供。0.3.50 投影片上的內容在任何卡片大小都和使用者設定的一樣，W────S 移動時不再重新換行：拿掉畫面字至少 10 點（正文）、8 點（表格）的下限；條列符號與旁邊的空隙用投影片點數；文字換行寬度直接由投影片上的框寬算（`WordsPlan.wrap`、`SlideWords.wrap`），不經過畫面寬度與像素對齊；表格格子改用投影片點數排版（格子裡自訂字級也跟著縮放），列高以投影片點數累加再縮放（`SlideTable.rows`），不再每列進位累積誤差。靜態卡片與可編輯卡片同一套算法。新增 `tools/content_slide_sizes_check.swift`：卡片 1040 到 300 點每 20 點一種，兩種卡片，每個文字框換行位置須完全一致、位置差不超過 0.75 點（使用者論文 24 頁 1824 張卡片最多差 0.5 點）；`tools/content_notes_check.swift` 檢查縮放後備註的點擊位置。因為文字不再隨寬度重排，放開後不必重排字。0.3.49 投影片的講者備註和投影片一樣是一張圖：在 `NotesView.reference`（560 點寬的卡片）排版一次，其他寬度只等比例放大縮小，不再重新換行；卡片之間的空白也跟著縮放（`SlideColumn.room/gap/top`，物件列的空間不小於物件列本身），所以 W────S 放開時投影片欄跟拖動中看到的一樣，下面的卡片不會跳，捲動位置按比例保持。備註點擊、提示框按縮放換算。放大後的備註圖較大，改為高的圖分條畫（`Baked.bakeSome`，每條 320 點），放開後新進入畫面的卡片一次建一張，都照每幀預算，放開時最長等待與改動前相當（拖動檢查 7–14 ms，改前 7–12.5 ms）。使用者要求，紅線內的行為變更。0.3.48 表格：Word 畫面的表格認得格式（顏色、粗體等），引擎替表格儲存格標出格式位置（can-conversion `table_marks`），標記藏起來、欄寬照看得到的字算；投影片上的表格雙擊儲存格就能改字（寫回論文那一格，Word 一起變，Esc 取消，游標在字尾、保留顏色），選取表格時格式列的顏色等套用到每一格、正在改某一格時只套那一格，表格不會被包壞。雙擊由 AppKit 事件監聽接住（第一下選取表格會重畫，SwiftUI 雙擊會中途失效），監聽視圖放在表格後面，不擋單擊。新增 `tools/content_slide_table_check.swift`（離屏真實滑鼠鍵盤事件）。0.3.47 0.3.47 頁首頁尾與對齊對上了：頁首有自己的靠左、置中、靠右（`halign=`），頁尾那一行（文字和頁碼一起）也有（`falign=`），沒開頁碼也能設；畫面、PDF 與匯出的 Word 位置一致，舊文件的 `numbers=left/right` 照讀。Word 格式列的對齊按鈕會標出游標段落目前的對齊。新增 `tools/content_page_words_check.swift`，逐項比對頁面、PDF 與 Word 檔的頁首、頁尾、頁碼、封面、起始頁和段落對齊。0.3.46 程式拆成 Kit ← Core ← Word、Slides ← Workspace 五個 Swift 模組，依賴只往下走，行為不變；W────S 拖動自 0.3.45 定為紅線，見 AGENTS.md。檢查工具改用 `tools/content_check_build.sh` 編譯。0.3.45 關掉滑桿吸附時，分隔線 0–100 連續可拖：不再有 20/80 的限制，也不再有 Word 312 點、Slides 326 點的最窄寬度；真正到 0 或 100 才切成單一檢視，依使用者要求。打開吸附時一切照舊。0.3.44 關掉滑桿吸附時，滑塊一路跟著滑鼠，越過一欄最窄處也不停；放開時分隔線停在最窄處、滑塊回到那裡；拖到最端點仍切成單一檢視，皆依使用者選擇。0.3.43 拖動中 Word 縮小時補畫下方紙張的每一條改成按實測速度決定高度，每步約 2.5 ms；使用者真實論文一條曾達 45 ms，是拖動 W────S 時「莫名其妙頓一下」的原因，用 `sample` 在使用者的 App 上找到。0.3.42 0.3.41 加上「顯示 › 滑桿吸附」開關，預設打開；關掉時 W────S 與全貌條停在放開的位置，只有拖到最端點才切成單一檢視，使用者想試試體感）　[分欄拖動最新結果](DRAG-120HZ.md) 取代下方拖動計畫。
- 投影片文字在背景預先排版，卡片排版約 1 ms。
- 檢視和分欄比例改存記憶體、在背景寫入偏好設定。
- 指標靜止 0.12 秒後，卡片才換成可編輯卡片。
- 放開後 Word 紙張重畫那一格（5–14 ms），使用者決定接受（2026-12-14）。拖放測試只記錄、不算失敗，理由與試過的做法見 DRAG-120HZ.md。
- 0.3.40 有本地標籤 `can-content-0.3.40`，可隨時退回。

2026-12-16 ｜ macOS arm64，build 55 ｜ 本機已安裝，開發分支 CAN-CONTENT-M3.1

**先確認工作目錄。** 這是 CAN-WORD 倉庫的獨立 Git worktree。正式開發入口是下方目錄。不要在相鄰的 CAN-WORD/main 或舊 M2 工作樹上改本版本。M3.1 是分支名，目前功能進度是 M3.5。從本機工作樹繼續，未推送到遠端。

**交接瞬間。** 上次看到測試分支 draft-4bc68b24 有未儲存的兩頁文字與一張測試圖，切回原分支的操作未確認完成。使用者可能已繼續操作。開始前確認畫面，保留任何未儲存變更。原長文稿只讀開啟，測試未寫回。不要為了跑測試重啟使用者的 App 或直接操作其資料庫。以下第一組指令可在不改動草稿的情況下執行。

**進行中（2026-12-14）：拖動改為「每欄獨立畫面層」，目標 120 Hz（每畫面主執行緒 ≤ 8.3 ms）。** 0.3.39 已打本地標籤 `can-content-0.3.39`，可隨時退回。起因：使用者以 Blender 為參照——Blender 拖分隔線不卡，因為介面全由它自己用 GPU 畫、寬度改變只換一個矩形、資料早在 GPU；我們卡在 SwiftUI 元件樹比對、AppKit 系統元件量尺寸、CPU 重新斷行與點陣化文字。0.3.39 的「拍圖再移動」只學到一半：拍圖本身要 CPU 重畫（40 ms 以上），才需要停留時預拍、分段、畫面外排版等一串補救。計畫：(1) Word 欄、Slides 欄（含各自標題列）各自放進獨立的 `NSHostingView`，成為各自的 CALayer 樹；(2) 拖動中只對這些現成、已畫好的圖層做 GPU 位移與縮放（容器圖層的 `sublayerTransform` 與遮罩），不拍圖、不預備，按下即可動；縮小時新露出的區域逐畫面在預算內補畫；(3) 放開時分畫面完成：先 Word、下一畫面 Slides，各自 ≤ 8.3 ms；投影片文字量測按寬度快取；(4) 拿掉 `EdgePictures` 的預拍機制；(5) `tools/content_drag_check.swift` 的 `Watch`（每 2 ms 一個計時器，記主執行緒最長無回應時間）分別量停留、拖動、放開三段，三段都要 ≤ 8.3 ms。

**0.3.39 更新（2026-12-14）。** **拖動 W────S／全貌條時看到的是真實頁面，而且順滑**（取代 0.3.38 的色塊預覽，使用者說「偷懶」、要看實際頁面）。做法是「烘焙」：`EdgePictures`（`App/Field.swift`）把兩欄區域用 `cacheDisplay` 拍成一張圖，切成 Word 標題列、Word 紙張、全貌條、Slides 標題列、投影片；拖動中只在視窗框架視圖裡移動、縮放這些 `CALayer`，SwiftUI 不做任何事，放開才 `FormSlider.commit` 排版一次。紙張按 `PageScroll.fit(width:)` 縮放並置中（連續模式不縮放），投影片按 `EdgePictures.slideWidth` 縮放並置中，標題列不縮放、只平移與裁切（右側補標題列底色）。縮小時下方要露出的內容也是真的：紙張從 `DropEditor` 多拍可見範圍以下一段；投影片在畫面外另排一份同寬、捲到同一位置、較高的 `SlideList` 拍下方幾張。拖動前看不到的那一欄：「只看 Word」時在畫面外排一份完整 `SlidesPane`；「只看 Slides」時直接拍 `PageScroll`；沒拍到時（滑鼠沒停留就拖），該欄先在原寬度畫一次、用底色蓋住，下一步拍下。拍圖在滑鼠停在滑桿或全貌條上 0.12 秒後分段做（`EdgeHandle` 追蹤進出；整片＋紙張下方約 40–55 ms、投影片下方約 60 ms、看不到的一欄約 125 ms，每段之間讓出主執行緒；文字、游標、目前投影片或版面一變就作廢、版面移動就重來）。`LiveEdge` 只留給還沒拍到的欄；點陣格改為 `DotTiles`（圖層平鋪，改寬度不重畫）。量測（離屏）：拖動每步主執行緒中位數 0.1 ms、最慢 0.2 ms（0.3.37 為 6.5／13.7 ms）；拖動測試每步上限平均 < 4 ms、最慢 < 16.7 ms，停留後拖動 6 種情況第一步 ≤ 4 ms、之後 1 ms，最慢 16 ms；不停留直接拖時第一步 42–55 ms（當場拍）。`tools/content_drag_check.swift` 檢查拖動中有真實頁面的圖、邊緣位置即放開後位置、放開後圖消失；並在視圖被拖動以外的方式改變、或視窗移動時印出呼叫堆疊。**未解決**：約 40 次執行各出現 1 次「第一次拖滑桿後視圖變成 Slides（比例 0.70 正確）」與「測試視窗移動」，之後 30 次（含上述堆疊記錄）未重現，原因未確認。放開那一下的重排（35–110 ms）沒有改。

**0.3.38 更新（2026-12-14）。** **拖動 W────S 與全貌條不再經過 SwiftUI**：0.3.37 拖動時兩欄仍以 SwiftUI 位移跟隨，每一步都要跑一輪 SwiftUI 更新與整片合成，肉眼仍覺得卡。現在按下時在視窗框架視圖（`NSThemeFrame`，不在 SwiftUI 的視圖裡）蓋一層 `EdgeGhost`：Word 平面（寫「WORD 70%」或「只看 WORD」）、深色分隔、Slides 平面，全是 `CALayer`，拖動只改這幾個圖層的 frame（關閉隱式動畫、取整到整點）；滑桿的滑塊在拖動時也改由 `SliderMouse` 自己的圖層畫，SwiftUI 的滑塊與讀數暫時隱藏（`EdgeDrag.active`）。兩欄在拖動中完全不動，放開時 `FormSlider.commit` 重排一次，60 ms 後移除預覽層。`FollowEdge`／`EdgeGrounds`／`EdgeDrag.share` 都拿掉了。量測（離屏、按滑鼠節奏每 16 ms 一步，主執行緒 CPU）：中位數 0.1–0.4 ms、95% 0.2–0.7 ms、最慢 0.2–1.0 ms（0.3.37 為 6.5／10.2／13.7 ms）；`tools/content_drag_check.swift` 新增「拖動中預覽層在、放開後消失」，每步上限收緊為平均 < 4 ms、最慢 < 16.7 ms，連續 10 次通過；`SHOT_MID=1` 存下拖動中的畫面。放開那一下的重排（35–110 ms）沒有改。

**0.3.37 更新（2026-12-14）。** (1) **拖動順滑**：拖 W────S 或全貌條時只改 `EdgeDrag.share`（`@Observable`，Word 佔比）。只有 `FollowEdge` 修飾器（兩欄與全貌條的位移、透明度）、`EdgeGrounds`（空出來的地方畫各自的底色與標題列色帶）和滑桿本身讀它，所以每一步只改位移，不重算工具列、格式列、兩欄內容；`Spectrum` 改成 `Equatable`（比較 model 與 drag 的身分），不再每步重算整份文件的區塊。放開才 `FormSlider.commit` 一次重排（35–110 ms）。`FormSlider.settle` 統一兩端與 30／50／70 吸附。量測（離屏、按滑鼠節奏每 16 ms 一步，主執行緒 CPU）：中位數 4–7 ms、95% 7–10 ms、最慢 13–14 ms；先前每一步都重排兩欄。(2) **切換視圖的掃光動畫拿掉**：`FormFlash` 原本以 60fps 畫 1.25 秒，改成右下角一塊靜止標籤，不再逐格重畫，也不跟打字或拖動搶時間。(3) **拖滑桿不再拖動視窗**：`dressAsField` 設 `isMovable = false`；工具列空白處（`DragArea`）自己跟著滑鼠 `setFrameOrigin`，雙擊仍是縮放。(4) **工具列**：「分支、結構、開啟、新增」合併到左上角文件名選單（新增、開啟、最近的文件、文稿與分支、從這個版本建立分支、重新命名、Finder）；滑桿用 `overlay` 固定在工具列正中，不隨標題長度移動（先前載入前後差 7.5 pt）；文件名最寬 240 pt；「歷史版本 · 唯讀／回到最新」移到右側。(5) **Word 欄標題列**：拿掉 WORD／SLIDES 標籤；大綱開關移到這裡；「分頁｜連續」合成一顆切換鈕（深色是目前的方式）；兩者模式也有紙張、方向、邊界、頁首頁尾；窄時可左右捲動。(6) **格式列**：段落樣式改成可見的「正文 H1 H2 H3 引用」按鈕，三種模式都有；兩者模式改為與 Word 相同的完整兩列；Slides 的說明改成完整句子。(7) **新測試** `tools/content_drag_check.swift`：在離屏視窗以真實滑鼠事件拖滑桿與全貌條，每次按下前確認落點、結束後確認版面與比例、每步須小於一個畫面、視窗不得移動、滑桿在載入前後不得移動；`BENCH=1` 另量連續與按滑鼠節奏的每步時間。**未解決**：76 次執行中有 1 次第一個拖動沒有生效（落點確認正確，事件未產生效果），發生在新編譯程式的第一次執行；控制實驗（先拖全貌條、視窗非作用中、高負載、新程式首次執行）都未能重現，原因未確認。

**0.3.36 更新（2026-12-14）。** W────S 滑桿縮短：軌道 200 → 96 pt，比例文字欄 92 → 84 pt；軌道變短，吸附範圍從 ±2.5% 放寬到 ±4%（約 ±4 pt）。設定預覽裡的滑桿跟著縮。

**0.3.35 更新（2026-12-14）。** (1) **全貌條當分隔**：`Spectrum` 從最左移到 Word 與 Slides 交界（兩者時在兩欄之間，只看 Word 時在右緣，只看 Slides 時在左緣），取代原本的豎線。`StripClicks` 分辨手勢：點一下（放開時）或上下拖動跳到該處；左右拖動（橫移 > 4pt 且大於縱移）移動交界，`ContentView.moveEdge` 依位置換算 `split`（20–80%），離兩端 8% 內切成單一視圖，所以從邊緣把它拖進來就會打開另一邊。橫移用視窗座標算，因為條本身會跟著動。兩側 7pt 游標是左右箭頭。(2) **W────S 可拖**：滑桿在標題列裡，SwiftUI 的 `DragGesture` 會被視窗搶去拖動整個視窗；改由 `SliderMouse`（NSView，`mouseDownCanMoveWindow = false`）自己處理按下、拖動、放開與雙擊。拿掉 30／50／70 的點（吸附仍在）。(3) 投影片欄的工具列在窄欄時改成可左右捲動（`ViewThatFits`），不再兩邊溢出、被全貌條蓋住。離屏測試以合成滑鼠事件驗證：滑桿拖到 0.3 → 兩者 70%、拖到兩端切單一視圖、雙擊回 50%，全貌條右拖 200pt 跟著移動、拖到右緣切成 Word，點擊跳位不改版面，視窗位置都沒動。

**0.3.34 更新（2026-12-14）。** 自己設計的主題、W────S 滑桿、介面不再用線。(1) **主題**（`App/Theme.swift`）：`Theme` 是 12 個用途明確的顏色（底色、面板、文字、次要文字、Word／兩者／Slides、正在進行、選取、暖／亮／冷）加底色帶形式色的比例、圓角、點格、等寬字；預設「印刷」「報紙」「螢光」「安靜」。`ThemeStore.shared` 存在 UserDefaults（`CANTheme`、`CANThemes`），換主題時 `palette` 一次算好並發 `ThemeStore.changed`，Word 編輯器據此換游標色並重排樣式。`Field.swift` 的顏色名稱（`paper`、`ink`、`pink`…）改成讀目前主題的計算屬性，其餘程式不用改。主題只管 App 外觀，不影響匯出與投影片配色。(2) **設定視窗**（⌘,，`App/Settings.swift`）：外觀（主題清單、即時縮圖預覽、每個顏色的取色器、比例與圓角滑桿、點格與等寬字開關；改預設主題會自動建立「副本」；匯入／匯出 `.cantheme` JSON，壞檔拒收）、寫作（頁面／連續、大綱）、投影片（預設大小、放映按鍵）。(3) **W────S**（`FormSlider` 取代 `FormSwitch` 與兩欄間的分隔線）：最左只看 Word，最右只看 Slides，中間是兩者，滑塊越靠 W，Word 越寬（20–80%）；30／50／70 吸附，離兩端 8% 內直接切成單一視圖；雙擊回到 50；點 W、S 字母直接切；⌘1–3 照舊。(4) **去線**：工具列、格式列、狀態列、側欄、大綱、投影片列之間的線全部拿掉，改用面板與第二面板（`paper2`）兩種明度分層；群組之間用留白；Word 頁面拿掉裁切記號，頁碼改成頁面左上角外側一塊 Word 色標籤，紙張尺寸放右上；投影片、縮圖、講者提示不再有灰框，只有目前與滑過時有顏色框。注意：格式列的底色要 `ignoresSafeAreaEdges: []`，否則沒有分隔線時它會往上蓋住工具列。

**0.3.33 更新（2026-12-14）。** 速度。以約 3.9 萬字、56 節、41 張投影片的論文量測（離屏視窗）：Word 頁面打字每鍵 533 ms → 約 22 ms（最慢 58 ms）；切到 Slides 430 → 約 115 ms；切到兩者 300 → 約 200 ms。(1) **排版只動有變的地方**：`DropEditor.style` 在複本上算好屬性，再用 `applyChanges`（`CFAttributedStringGetAttributes` + `CFEqual`）只把不同的段寫回；先前每鍵重設全文題注、交互參照屬性，讓分頁版面（不可分段排版）從頭重排。字形 delegate 改用 CF 字典，不再把每段屬性橋接成 Swift 字典。(2) **只畫看得到的**：`shownCharacters`（`glyphRange(forBoundingRectWithoutAdditionalLayout:)`）過濾引言線、表格格線、題注與交互參照編號、圖片、邊欄標記；先前問遠處文字的位置會把整份排到那裡。(3) **投影片計畫在背景做**：打字時 `slidePlan` 標為過期，`Task.detached` 做 Rust 計畫與 JSON 解碼（約 7 + 10 ms），好了呼叫 `planned` 讓編輯器補樣式；任何地方讀 `slidePlan` 時若過期就當場做，結果一定正確。顯示用的讀取（`pickedFontSize`、`activeSlide`、字體名稱）在過期時改用已顯示的 `slides`。(4) **SwiftUI 不再每鍵重算**：`firstLine`、`pageLines`、`draftEmpty`、`characters` 只在值改變時設定，標題、版面列、頁首頁尾、空白提示、狀態列字數不再讀整份 `draft`；大綱與字數以 `slidesEpoch` 快取；左側全貌條拆成可比較的 `StripArt` 與只畫游標的 `StripCaret`，拿掉游標移動的 0.9 秒動畫。(5) **Slides 切換**：縮圖列改 `LazyVStack` 並固定縮圖大小；Word 時投影片欄維持原寬度放在畫面外（寬度 0 時每張卡片高度近 0，Lazy 清單會把全部卡片建立並量測）。(6) 投影片講者備註的全文也把 `[[圖：…]]` 換成編號。

**0.3.32 更新（2026-12-14）。** Word 寫論文（第二批）。(1) **PDF 與列印**（`Word/PaperOutput.swift`、`PaperPrint.pdf`）：「匯出」選單的「PDF（論文頁面）…」與「列印論文…」（⌘P）。另開一個不顯示的分頁編輯器（`forPaper`），只畫紙上的東西：不顯示游標段落的語法、只在投影片的文字框與提示、分頁記號字樣、裁切標記與頁面標籤；每頁以紙張實際大小（點）向量輸出，系統色在淺色外觀下解析。列印把同一份 PDF 交給 PDFKit 的列印對話框。(2) **頁首、頁尾、頁碼格式**：隱藏行 `<!-- can:header 文字 -->`、`<!-- can:footer 文字 -->`（`can_format::page_text`），版面行新增 `numbers=left|center|right`、`numstyle=plain|dash|page|total`（1、- 1 -、第 1 頁、1 / 總頁數）、`numstart=N`、`cover=on`（第一頁不顯示）。DOCX 寫 `header1.xml`／`footer1.xml`、`PAGE`／`NUMPAGES` 欄位、`pgNumType w:start`、`titlePg`；頁面檢視與 PDF 同樣畫出（`PageWords`）。版面列「頁首頁尾與頁碼」開設定面板。(3) **文獻引用**（`Core/References.swift`）：Word 插入列「引用」：從文末「參考文獻」清單選一筆插入引用，或填作者、年份、標題、出處、網址新增一筆（APA 7：中文「王小明（2020）。標題。出處。」、英文「Smith, J., & Lee, K. (2020). Title. Source.」）。清單自動排序（中文依筆畫在前、英文依字母在後），每筆上方 `<!-- can:p left=480;hang=480 -->` 懸掛縮排（Word 檢視也認 `hang`）；沒有清單時建在文末、註腳與設定行之前。引用是一般文字（（王小明等人，2020）、(Smith & Lee, 2020)、三位以上「等人」／et al.），Word、投影片、PDF 都照寫。(4) **交互參照**：`[[圖：研究流程]]` 讀作「圖 2」，跟著題注編號（`can_format::caption_numbers`、`resolve_refs`；DOCX 寫成文字、投影片在 `plan()` 最後替換 runs；Word 檢視隱藏括號與題注文字，在標籤後畫編號，藍色；找不到的題注顯示紅色「?」）。插入列「交互參照」列出文中所有圖題、表題。限制：交互參照在 DOCX 是靜態文字而不是 REF 欄位；PDF 圖片沿用 Word 檢視的縮圖大小。

**0.3.31 更新（2026-12-14）。** Slides 可以拿去用（第一批）。(1) **放映**（`Slides/Show.swift`）：投影片欄「放映」選單：從頭、從這一張、排練。兩個螢幕時觀眾畫面在另一個螢幕、講者畫面（目前、下一張、講者備註、計時、時鐘）在 App 所在螢幕；單螢幕只有觀眾畫面；排練只開講者畫面。→↓空白 Return PageDown 下一張，←↑ Delete PageUp 上一張，Home／End，B 黑幕、W 白幕，Esc／Q 結束（`ShowState.key`，`NSEvent` 本地監聽）。唯讀繪製共用 `SlideRender`（`Slides/SlideArt.swift`）。(2) **投影片管理**：只看 Slides 時左側縮圖列（`SlideStrip`），點一下前往（`goToSlide`），拖曳排序（`moveSlide`），右鍵上移／下移／複製／刪除整張（`duplicateSlide`、`deleteSlide`）。整張搬動用 `slideRanges` 切出每張在論文裡的範圍再重組，非第一張且開頭不是標題或分頁記號時補 `<!-- can:page -->`；複製與刪除會連同 Word 段落（訊息有說，⌘Z 可復原）。(3) **縮放**：投影片欄的 −／符合寬度／+ 與觸控板捏合（`CANSlidesZoom`）。(4) **排列**：物件工具列與格式列的「排列」：靠左、水平置中、靠右、靠上、垂直置中、靠下、水平／垂直平均分布（`arrangePicked`；單選時對齊投影片）。(5) **形狀**：`can:shape` 新增 `round`、`line`、`arrow`、`back`、`flip`、`stroke=RRGGBB`、`weight=N`、`alpha=N`；PPTX 用 `roundRect`、`p:cxnSp` 線條加 `tailEnd`／`headEnd` 箭頭、`a:alpha`。直線存成 1 pt 高，畫面上給 16 pt 可點範圍（`drawnRect`、`storedShapeRect`）。(6) 物件工具列固定在投影片上方，不再蓋住內容。(7) 修正：在有多張投影片時新增形狀、文字框或背景，會因 `insertSlideLine` 呼叫 `keepPages`（以行號比對，插入後行號位移）而多出空白投影片；已拿掉並加測試。

**0.3.30 更新（2026-12-14）。** 格式列依檢視不同（`FormatBar(model:layout:)`）。**Word**：完整兩行（字體、字號、標記、上下標、螢光、顏色、插入：連結、表格、分頁、註腳、題注、目錄、尋找；清單、縮排、首行縮排、對齊、行距、段距、預設字號），頁首有紙張、方向、邊界、頁碼。**Slides**：兩行，第一行同 Word 的文字格式加連結；第二行清單、縮排、**投影片自己的對齊**（`alignOnSlide`／`slideAlignNow`，作用在選取或正在編輯的文字框，論文不變；之前格式列的對齊在投影片上沒有效果）、預設字號，並註明段距等只在 Word 版面。**兩者**：一行，只放兩邊同時看得到的：樣式、字號、粗斜底刪、螢光、顏色、清除格式、連結、清單；Word 欄上方只留「頁面／連續」，紙張等選單只在 Word 檢視。`BarButton` 改為模組內可見。

**0.3.29 更新（2026-12-14）。** 投影片文字格式只剩一套規則：格式列。之前在投影片上改顏色、粗體、字號等，會把那個框變成「投影片自己的字」（`can:point~` 改寫），Word 不變；在 Word 改又不會進到已改寫的框；文字框裡還能用系統的顏色／字體面板改顏色，但存不下來。現在：(1) 框裡顯示的是 Word 的原文（`paperWords`：非改寫、非精簡、非僅投影片），格式就直接寫進 Word 原文，Word 和投影片一起變。選取框時是整段；正在編輯框時，選取的字用 `marks` 對回 Markdown 位置（`sourceRange`），只改那幾個字。(2) 框裡的字是投影片自己的（改寫過、精簡、僅投影片），格式才留在投影片上。(3) `SlideTextView` 關掉系統字體／顏色面板（`usesFontPanel = false`，`changeColor`、`changeFont`、`changeAttributes` 不作用，右鍵選單拿掉「字體」）。`editSlide` 收到只改格式的存檔（同樣的字）時不再另存改寫。smoke 測試「bold every picked object」改成新規則。

**0.3.28 更新（2026-12-14）。** 依使用者回報補齊常用辦公功能。(1) **格式列兩行**，照 Word「常用」分組：第一行是樣式、字體、字號（A− 數字 A+）、粗斜底刪上下標、螢光（多色）、顏色（標準色＋沉穩色）、清除格式、插入（連結、表格、分頁、註腳、題注、目錄、尋找）；第二行是清單、縮排、首行縮排、對齊、行距、段距、預設字號。(2) **單段字號與字體**：`<span style="font-size:24pt">`、`<span style="font-family:Songti TC">`，螢光任意色用 `background-color`（黃色 `<mark>` 會被取代而非巢狀）。conversion::Span 新增 `size`、`font`；can-format 的 inline_marks 現在也帶 size_half_pt 與 font_family（之前漏了，Word 檢視看不到字號）。Word 檢視、投影片、DOCX、PPTX 四處一致。(3) **分頁** `::pagebreak`：頁面檢視裡該行填滿本頁、後文從下一頁開始（`.canPageBreak` 屬性＋排版委派），投影片也從這裡換頁。(4) **Word 頁面一直可見**：「頁面／連續」改成真的切換（`CANContentPaged`，兩者模式也能分頁），頁面依窗格寬度等比縮小（`PageScroll` 的 magnification，可捏合縮放），頁首顯示紙張、方向、邊界、頁碼選單，改了立刻看到。(5) **投影片**：拿掉「主題」（舊 `can:theme` 行保留但不再讀）；新增**形狀** `<!-- can:shape x,y,w,h,RRGGBB[,ellipse][,front] -->`，可改色、矩形/圓形、文字前/後、上移/下移一層；**背景**是一個 0,0,960,540 的底層形狀（每頁各自）。繪製順序：背景 → 文字後形狀 → 文字圖片 → 文字前形狀（`can_conversion::layer`，App 與 PPTX 同一套）。文字框的高度改用實際文字量測（不再估得太高）。新文字框與形狀放在沒有東西的位置（`freeSpot`），不會疊住原有文字。(6) **切換不卡**：開文稿、切分支、看歷史版本不再播放「版本 · 已寫入」掃光（只有儲存才播）；`busy` 超過 300 ms 才讓按鈕變灰（`slow`、`canEdit`），快速切換不再整個視窗閃一下。

**0.3.27 更新（2026-12-13）。** 格式列修正，來自使用者回報：文字不清楚、「字1」看不懂、找不到文字顏色。(1) 文字顏色選單在 0.3.26 根本沒有畫出來：macOS 的選單按鈕只畫文字和圖片，0.3.26 的標籤是 SwiftUI 的 Circle 形狀。現在標籤是 NSImage 畫的「A 加一條彩色線」，旁邊寫「顏色」；選單裡每個顏色前面是畫好的色點圖片（`swatch`）。**選單（Menu）的標籤只能用 Text 或 Image。** (2) 縮寫改成完整的詞：註¹ → 註腳，題 → 題注，Tₓ → 清除格式，A4 → 版面 A4。(3) 格式列文字與圖示用全黑（之前是 0.8 透明度）。

**0.3.26 更新（2026-12-13）。** 使用者看了 0.3.25：黑色沒有活力。給的參考是明亮的印刷色海報（淺灰底、粉紅、藍、黃、綠、橘、條紋與漸層）。之後又補充：整個版面要有活力，但 Word 與 Slides 背後的背景不能密，要是一套好的視覺系統。所以 0.3.26 改成淺色印刷色系統（App/Field.swift）：
- 介面：淺色外觀，頂列、格式列、面板和狀態列都是近白的 `paper`。
- 顏色分工：每種形態一個顏色，WORD 藍、兩者綠、SLIDES 粉紅。
  - 頂列的 01／02／03 是彩色膠囊。
  - 窗格名稱是彩色標籤（FormTag），「結構」用黃色。
  - 底色：Word 窗格淡藍（`wordGround`），Slides 窗格淡粉紅（`slidesGround`），只加極淡的點陣。
- 拿掉的東西：0.3.25 背後鋪的原始碼層（MaterialField）和大數字都拿掉了，背景不放內容。
- 活力放在這幾處：
  - 「儲存版本」有東西可存時是粉紅、橘、黃的漸層膠囊，沒有時只畫外框。
  - 文件全貌條在深色上用彩色：黃線是標題、粉紅條紋是整段上了投影片、淺藍是濃縮成一句、藍是只留在 Word、綠圓是圖片、綠點是只在投影片，游標是萊姆綠。
  - 切換檢視或儲存時，一條彩虹漸層掃過，結果寫在黃色膠囊裡。
  - 滑過命令時出現黃色底，選中的面板按鈕是黑底白字。
- 頁面：裁切標記改成黑色，游標粉紅。

**0.3.25 更新（2026-12-13）。** 介面改成「場」（App/Field.swift）。使用者的方向：要媒體藝術、有激情，不要辦公用具；這個項目的出發點就是批判 Office 把物理世界（桌面、紙、資料夾、文具）整套模擬進數位世界。所以畫面以外的地方不再模擬桌面，而是顯示材料本身。(1) 深色場（void #0B0B0C）加細十字格；唯一的強調色是訊號紅 `signal`（#FF4F1F），用於游標、上了投影片的內容與正在發生的事。舊的 `green`／`paper`／`shell`／`rule`／`muted` 名稱保留，值改在 Field.swift。(2) 材料層 MaterialField：論文的 Markdown 原始碼（含隱藏標記 `<!-- can:… -->`，標記行以紅色顯示）帶行號，鋪在頁面與投影片底下，從目前投影片的段落開始；只在 slides 更新時重繪（DemoWorkspace.slidesSource）。(3) 左側「文件全貌」條 Spectrum（34 pt）：整份文件從上到下，白線＝標題，紅＝上了投影片的段落，紅頂灰塊＝濃縮成一句，灰＝只留在 Word，紅點＝只在投影片，紅線＝游標（移動時發出脈衝）。點一下或拖動跳到該段（AppKit StripClicks，視窗不在前景也接受第一下）。(4) Word 頁面拿掉陰影，改為裁切標記與「01 / 11」「210 × 297 MM」標示：頁面是一種格式，不是桌上的紙。編輯器保持淺色外觀（scroll.appearance = aqua），游標為訊號紅。(5) 頂列與標題列合一（透明標題列、fullSizeContentView，高 32 pt 對齊紅綠燈；不要加 NSToolbar，macOS 26 會把標題列撐到 66 pt 並蓋住頂列），命令用文字不用圖示：分支、結構、開啟、新增、01 WORD／02 兩者／03 SLIDES、圖片、匯出、···、版本、儲存版本（沒有可存的內容時只畫外框）。標題旁顯示版本號。DragArea 讓頂列空白處可拖動視窗、雙擊縮放。(6) 切換檢視或儲存版本時，一條紅線掃過場並寫出「→ SLIDES · 14 張」「版本 xxxxxxxx · 已寫入」（FormFlash；系統「減少動態效果」時不播）。(7) 格式列的文具圖示（螢光筆、橡皮擦、調色盤、文件、註記）改成字形：ab、Tₓ、●、A4、註¹、目錄、題。大綱改名「結構」，帶 01／01.1 編號。狀態列為等寬資料讀數。截圖測試在離屏 harness（scratchpad/sw/main8.swift）。

**0.3.24 更新（2026-12-13）。** 一份論文一個檔案：`名稱.cantent`（套件，Finder 顯示為單一檔案；UTType `app.can.content.cantent`）。內容：`content.md`（論文 Markdown，App 外也能讀）、`assets/`（圖片，路徑和 content.md 的連結一致）、`history/`（版本庫，原本的 content store，是權威來源；`history/mirror.sha256` 記錄上次寫出的 content.md）。每次在 main 分支儲存版本後重寫 content.md 與 assets/。content.md 在 App 外改過時，下次開啟載入為未儲存草稿（看過一次就不再提示；捨棄後會用論文重寫 content.md）。新文件與匯入的 Word／PowerPoint／Markdown 都建立在「文件／CAN CONTENT」；「開啟」按鈕的箭頭列出最近的文件、重新命名、在 Finder 中顯示。第一次啟動會把舊的共用工作空間（Application Support/CAN CONTENT/workspace）裡每份非空文稿搬成各自的 .cantent（目前文字與圖片；舊版本記錄留在原資料庫，不刪除、不再開啟）。程式：Core/Cantent.swift；測試：content_m35_smoke 的 paper files 段落。`CAN_CONTENT_DEMO_HOME` 時檔案放在該目錄的 Papers/。

**0.3.23 更新（2026-12-13）。** 還沒寫內容的註腳（只有 `[^1]: `）不再被當成「Word 無法匯出」而擋住 DOCX 和 PPTX 匯出，現在算一個空白註腳（can_format 的 FootnoteDef 允許空內容）。下一步：每份論文一個 `.cantent` 文件（套件資料夾：content.md、media/、history.sqlite），使用者已同意。

**0.3.22 更新（2026-12-13）。** (1) 投影片主題：Slides 工具列「主題」可選六組配色，或自訂背景、標題文字、內文文字顏色，以及標題字體、內文字體（黑體／宋體／楷體／系統）。設定存在文稿最後的 `<!-- can:theme bg= ink= title= head= font= -->` 一行，Word 與 DOCX 不受影響，匯出 PPTX 一併套用（表格保持白底黑字）。(2) 編輯文字框時直接看到格式（SlideTextView）：選取部分文字按 B／I／U／刪除線／上下標／顏色，只改這幾個字，而且只改投影片（存成投影片自己的文字 `can:point~hash:…`，論文不變）。存檔時把文字段交給引擎的 `can_content_markup` 轉回 Markdown。選取整個框（沒在編輯）按格式鍵，也只改投影片。(3) 投影片對齊：物件列的靠左／置中／靠右，或格式列的對齊按鈕（選取投影片物件時），只改投影片，記在行尾 `<!-- can:align=center -->`；只在投影片的文字框記在 `can:only x,y,w,h,center`。匯出新的 PPTX 寫 `algn`；既有簡報改對齊需重建。(4) 視窗標題不再顯示隱藏標記。

**0.3.21 更新（2026-12-13）。** (1) 擺放後的文字框高度貼合文字，會長也會縮（標記裡的 h 不再當作最小高度），匯出 PPTX 時外框也一樣。(2) 投影片文字可以打空格：存檔時不再去掉頭尾空格（setPoint、slide_line 只拿掉 `-->` 前的那一個空格）。(3) 講者備註可以編輯：點鉛筆或雙擊。提示只改備註；論文段落（全文、只留在 Word）改的是論文原文（editPaper），投影片跟著更新。(4) 縮放改成同一個手勢處理：按下時若在控制點上（contentShape 向外擴 12 pt，涵蓋凸出物件邊緣的控制點）就縮放，否則選取或移動；控制點本身不接收點擊。之前控制點有一半在可點範圍外，而且會和移動手勢搶。

**0.3.20 更新（2026-12-13）。** 投影片是論文的濃縮。(1) 要點：正文段落 ≥ 80 字且至少兩句時，投影片只顯示一句（預設第一句），全文進講者備註（PPTX notesSlide）。尾端標記 ` <!-- can:point=K -->`／`=full`／`:自訂文字` 放在位置標記之前（can_conversion::point、Block.point、Block.full）；Swift setPoint，在投影片上編輯濃縮段落只會寫入自訂要點，論文不動；placeObjects 會保留要點標記。(2) 只在投影片的文字框：獨立一行 `<!-- can:only x,y,w,h 文字 -->`；講者提示：`<!-- can:note 文字 -->`。can_format 解析時略過這兩種行，所以不會進 DOCX；can_conversion 依行號插回投影片（slide_only），Block.only 為真。Word 編輯器把它們顯示成淡灰色，左側標「投影片」或「提示」。(3) 介面：Slides 標題列有「文字框」「圖片」按鈕，空白處雙擊也能新增文字框；選中物件時上方出現工具列（編輯、要點/全文、換一句、只留在 Word、刪除）；每頁下方的講者備註逐句列出，滑過一句可以「放上投影片」，也可以加入講者提示。(4) 從 PPTX 匯入的簡報：選擇其他要點句會改為另存新簡報；投影片上的改寫在匯出時直接寫進原簡報那一頁（patch 以 expected 比對）。(5) Word 是唯一來源：在投影片上編輯任何 Word 文字都只寫入投影片版本 ` <!-- can:point~hash:文字 -->`（hash 為原文的 FNV-1a，原文改過後 Point.stale 為真，工具列顯示「Word 已更新」），論文不變；工具列提供「還原原文」與「寫回 Word」。標題不把原文放進備註。投影片文字裡的 `<br>` 是換行（slide_spans），框高會計入換行（Block.breaks）。編輯框改用 TextEditor，Enter 換行，Esc 結束編輯。

**0.3.19 更新（2026-12-13）。** Slides 物件操作對標 Keynote。(1) 按下即選：FreeObject 以 DragGesture(minimumDistance: 0) 在按下時選取，雙擊編輯改用 simultaneousGesture；原本單擊與雙擊並存時 SwiftUI 要等雙擊逾時才觸發單擊，點框因此發卡。(2) 釘住整頁：DemoWorkspace.placeObjects 一次寫入多個物件（由後往前、一步復原）；第一次手動擺放某頁物件時，同頁其他未擺放物件以目前位置一併寫入標記，移動一個不再讓其他物件往上補位；表格與 Word 圖片指令不擺放。右鍵「整頁回到自動版式」（resetSlide）。(3) 多選：pickedLines（含 pickedObject 的行），Shift／⌘ 點選加減，空白處拖曳框選；整組拖動由 SlideCard 計算偏移；刪除、複製一次處理全部；格式指令經 fanOut 套到每個選中的文字框（Word 中移動游標會清掉多選）。(4) 對齊參考線：拖動時吸附投影片中線、邊界與其他物件的邊緣和中線（6 px 內），按住 ⌘ 不吸附。(5) 方向鍵微調 1 pt，Shift 10 pt（nudge）；按下物件時 Word 編輯器交出焦點，方向鍵與 Delete 不會改到文字。

**0.3.18 更新（2026-12-13）。** (1) 講者備註／只留在 Word：段尾 ` <!-- can:notes -->`（can_conversion::NOTES）的正文、清單、引文段落不上投影片，Block.notes = true，不參與排版，跟著所在投影片（分頁標記後的備註等下一個物件；沒有後續投影片時併入前一張）。Word 匯出本來就忽略段內 can: 註解。PPTX 新建時寫 notesMaster1（theme2）與 notesSlideN，連結有自己的關聯；從 PPTX 匯入的專案走 patch 時遇到新標成備註的行會拒絕（需新建簡報），讀回 PPTX 仍提示備註只留在原檔。Swift：SlidePlan.fields 排除備註，notes(page) 取備註；DemoWorkspace.keepInWord；Slides 文字框右鍵「只留在 Word（移到講者備註）」，投影片下方列出講者備註，可點選定位或右鍵放回；Word 檢視左側頁邊以灰色虛線標示（drawKeptInWord 畫在 drawBackground，因為文字繪製被裁在文字欄內）。(2) Slides 格式按鈕：單擊文字框會把選取設為整個框，B／I／U／顏色改的是這個框；Formatting.paragraph() 改為找包含游標的區塊（跨多行段落、游標在段尾都可）。(3) 點選效能：SlideCard 收 picked 參數而不是在 body 讀 pickedObject；RichLabel 內容不變不重排；頁腳拆成 StatusBar；Slides 檢視下隱藏的 Word 編輯器（ContentEditor.hidden）暫停同步，回到 Word 再補。量測：Slides 點框 6–14 ms（原約 35），兩者 11–19 ms。(4) 縮放：圖片角落沿對角線投影連續計算、對角固定、受投影片邊界限制，把手 24 pt 可點範圍並用 highPriorityGesture，縮放時顯示尺寸。(5) Word 檢視圖片預覽：圖片行留一個透明字元並以 minimumLineHeight 156 保留空間，圖畫在該行頂端；原本整行隱藏字被排版引擎黏到上一行，緊接標題時預覽會壓到下一段。

**0.3.17 更新（2026-12-13）。** 「兩者」的投影片操作與切換檢視。(1) 卡住的原因：在投影片上拖動跨多行的段落時，SlidePlan.placeObject 用段落第一行的行尾當標記位置，算出負長度範圍並拋出 NSRangeException；AppKit 吞掉例外後狀態半途而廢，接下來的切換就卡住再跳。現在以段落最後一行為準（tools/content_m35_smoke.swift 新增「multi-line box placement」）。(2) 切換檢視：ContentView 只保留一個 Word 編輯器和一個 SlidesPane，用 GeometryReader 擺放與 opacity 隱藏，不再每次重建；Slides 檢視下編輯器維持原寬度與排版模式（editorPaged、heldWidth）。DropEditor.paged 切換時暫停同步重繪排版（switching + setNeedsDisplay avoidAdditionalLayout），只在新寬度排一次；「兩者」欄位用 allowsNonContiguousLayout，Word 頁面仍連續排版；行內邊距固定為 0，改用 inset。切換時頂端那一行保持不動（topCharacter → scrollToTop）。離屏量測 13k 字論文：Slides 33–49 ms、兩者約 85 ms、Word 約 90 ms（原本 50–250 ms 並重建編輯器）。兩欄中間的分隔線可拖動，比例存在 CANContentSplit。(3) 物件操作（Slides/SlidesPane.swift FreeObject）：拖動改在投影片座標空間 "slide" 量測，不再隨物件移動而抖；放開後物件留在放下位置直到新版式到來。圖片四角都能縮放並鎖定比例，文字框左右兩側調寬度，把手可點範圍 18 pt。新建的編輯器不會重播舊的大綱跳轉。

**0.3.16 更新（2026-12-13）。** 大綱側欄（Word/OutlinePane.swift、Core/Outline.swift）：Word 與「兩者」檢視左側列出標題 1–3，點一下跳到該標題並捲到頂端（DemoWorkspace.outlineJump → DropEditor.scrollToTop），游標所在章節高亮；右鍵上移／下移整節（含子標題，文末的 style／layout 設定行不動）、升一級／降一級；底部顯示字數（中日韓字元加其他文字的詞）。大綱只在投影片追上打字後（slides 350 ms 防抖）重算並快取（quietDraft、outlineCache），13k 字約 2 ms，不影響打字。工具列按鈕或 ⌥⌘O 顯示／隱藏，狀態記在 CANContentOutline。

**0.3.15 更新（2026-12-13）。** 段落與版面：段落設定寫在段落上一行 `<!-- can:p align=center;line=360;before=240;after=120;first=480;left=720 -->`（can_format 原有 BlockStyle，DOCX 已支援）；版面寫在文末一行 `<!-- can:layout paper=a4|a5|b5|letter orient=landscape margin=25 或 上下,左右 或 上,右,下,左（mm） numbers=on -->`，can_format 讀入 Metadata.page 與 page_numbers，DOCX 依此寫 pgSz／pgMar 並加 footer1.xml 的 PAGE 欄位。Word 檢視隱藏這兩種行並套用：對齊、行距、段距、縮排；分頁模式的紙張、邊界、頁碼跟著版面行（ContentEditor 的 A4.read／usePaper）。螢光標記 `<mark>`（DOCX w:highlight yellow，PPTX a:highlight，Span.highlight）。清除格式保留連結與段首標記。指令在 Core/Layout.swift；格式選單「段落」「版面」子選單，⌘{ ⌘| ⌘} 對齊、⌘[ ⌘] 縮排、⇧⌘H 螢光、⌃⌘0 清除格式；格式列可橫向捲動。

**0.3.14 更新（2026-12-13）。** 題注：獨立一段以 `圖：`、`表：`、`Figure:`、`Table:` 開頭（can_format Kind::Caption），Word 檢視置中小字並顯示編號，DOCX 寫成 Caption 樣式加 SEQ 欄位，匯入時把「圖 3：」讀回「圖：」。表格：Word 檢視把 Markdown 表格畫成格線（DropEditor.layoutTable：內部 `|` 以 canCell 當 tab，外框、留白與分隔列以 canGrid 隱藏，游標在表格內也保持格線），Tab／⇧Tab 換格，最後一格 Tab 新增一列；列、欄的新增與刪除在 Core/Tables.swift。格式列「題注」「表格」選單，⌥⌘T 插入表格。

**0.3.13 更新（2026-12-13）。** Word 檢視像 Word 一樣只顯示排版結果，Markdown 符號只在游標所在段落出現（DropEditor 的 canHide／canBullet 與 reveal）。論文功能：註腳 `[^1]` 加一行 `[^1]: 內容`（格式列或 ⌥⌘F 插入，自動編號，內容放文末），引用區塊 `> `（⌥⌘Q），目錄 `::toc`（Word 檢視預覽各級標題），標題 3（⌥⌘3），以及尋找與取代（⌘F、⌥⌘R）。DOCX 匯出為真正的 Word 註腳（word/footnotes.xml）、Quote 樣式和 TOC 欄位（settings 設定 updateFields，Word 開啟時補頁碼）；匯入時讀回 `[^n]`、`> ` 和 `::toc`。Slides 顯示引用區塊與上標註腳編號，註腳內容和目錄只留在 Word。

**0.3.6 更新（2026-12-13）。** 右側 Slides 的圖片可以自由拖動、縮放，像畫布一樣。位置記在圖片標題 `"can:x,y,w,h"`，以 960 × 540 點為單位。解析由 can_conversion::image 和 image_line 負責，Swift 端的對應是 DraftImages.parts。已擺放的圖片不影響文字版位。既有 PPTX 只改寫該圖片的 a:off／a:ext。CAN 新建的圖片命名為 CAN:image（自動）或 CAN:placed（已擺放），其他來源的圖片匯入時會帶出原本的位置。DOCX 匯出會略過 `can:` 標題。文字框也能自由擺放（行尾 `<!-- can:x,y,w,h -->`，由 can_conversion::marker／marker_text 解析）。CAN 新建的已擺放文字框命名為 `CAN:role@`。物件可以搬到上一頁或下一頁（DemoWorkspace.moveObject），每頁仍限一張圖片，以免擺放一張圖片時其他頁面跟著重排。0.3.7 新增通用格式列（FormatBar.swift 是介面，Formatting.swift 是 toggleInline、toggleNumbered、changeSize 這些模型操作）。粗體和斜體由 can_conversion::runs 處理；編號清單的角色是 number，PPTX 用 buAutoNum 的 startAt 記住起始數字；樣式字號由 can_conversion::style／style_line 處理，新建的 PPTX 把字號記在母片 cSld 的 name 上（`CAN:style h1=… h2=… body=…`）。0.3.8：managed.rs 的 export_pptx 照 CAN WORD 的順序處理（原檔 → 寫回原檔 → 自動 rebuilt，並回傳 reason）。slides::patch 改寫帶格式的文字框時會重建該段落的 runs（Runs、with_flags），沿用第一段的 rPr。擺放後的圖片可以共用一頁；隱藏的換頁記號是 can_conversion::PAGE。DemoWorkspace.keepPages 只能用在不改行數的編輯。拖放圖片時用 dropImages。快捷鍵定義在 ContentDesktopDelegate 的「格式」和「顯示」選單：⌘I 是斜體，插圖改成 ⇧⌘I。0.3.9：自動版式的圖片同一頁最多四張（can_conversion::MAX_PICTURES，在 layout 裡分格排列）。Slides 用 RichText.swift 的 RichLabel 顯示粗體和斜體，中文斜體靠 .obliqueness 模擬；formatEpoch 用來結束投影片文字框的編輯；tidyPageMarkers 清除多餘的換頁記號。驗證畫面的方法：把 DropEditor 編進一支小程式，輸出成 PNG 再看。0.3.10（程式碼已提交）：投影片物件改成 Keynote 式操作（SlideCard 的 selected、editing 狀態，FreeObject）。can_conversion::inside 和 placeObject 會把物件限制在 960 × 540 範圍內。使用者原本的文稿裡有一張圖片在 y = 516，幾乎整張在投影片外，這是改動的起因。Word 與 Slides 同步（0.3.10）：can_conversion::plan 改用 can_format::Document::parse 切分區塊，行內格式由新的 can_format::inline_content 讀取。所以 Slides 和 Word 對每一種寫法的理解一致，對照表見 SLIDES.md。Block 新增 spans、cells、fixed、level、picture 欄位；Swift 端的 RichLabel 直接畫 spans，不再自己解析 Markdown。PPTX 寫入在 create.rs 的 runs_xml、table_xml，讀回在 mod.rs 的 read_span、read_table。can_conversion::markup 是 spans 的反函式。Word 無法匯出的寫法照原樣預覽，並給出擋下匯出的 warning。從 PPTX 讀回時，換頁寫成 `<!-- can:page -->`，不再用 `---`，因為 Word 不接受 `---`。格式打磨（0.3.10）：can_format::inline_marks 和 can_conversion::marks 給出每段格式在原文中的位置（Block.marks）。ContentEditor 的 format() 依這些位置顯示格式，取代了原本自己解析 `*` 的 emphasize。Formatting.swift 新增 toggleWrap、toggleScript、toggleLink、setColor，格式列和選單也加上底線 ⌘U、刪除線 ⇧⌘X、上標 ⌃⌘=、下標 ⌃⌘-、連結 ⌘K 和主題色。slides::patch 用 with_children 和 add_link 直接在原檔上寫入顏色和超連結（新增 rIdCAN 關聯）；段內換行仍然需要重建。讀回時由 plain_colour 略過整框共用的顏色。0.3.12：CAN CONTENT 改成獨立的執行檔（apps/desktop 的 CanContent 產品，Sources/CanContentApp/main.swift，自己寫 ~/.can/apps/can-content.json），不再內含 CAN WORD 的程式碼；CAN WORD 仍可單向開啟內容工作空間。Sources/CanContent 依用途分成 Core（引擎、DemoWorkspace、SlidePlan、圖片、格式操作）、Word（ContentEditor、FormatBar）、Slides（SlidesPane、RichText）、App（ContentView、選單、視窗）四個資料夾。使用者決定拿掉 Sheet 與畫布：已刪除 FreeSheet、FreeFormPane、ContentMode、引用片段（share）與物件綁定的 Swift 介面，以及只測這些功能的 m31／m32／m33 冒煙測試；Rust 端的 sheet 資料保留，舊工作空間照樣能開，圖片仍經由 save_sheet 寫入（DemoWorkspace 的 assetVersion、assetItems 原樣保留舊位置）。實測（論文 13,000 字、25 頁）：開工作空間 15 ms，每次按鍵 3.3 ms，冷解碼一張圖 6 ms。0.3.11：復原改由工作空間負責（DemoWorkspace.undo，recordUndo／restore），Word 打字、格式列、投影片操作共用同一份歷史，三種檢視都能 ⌘Z；編輯選單由 ContentDesktopDelegate 分派，正在輸入文字時照標準行為，否則作用在選取的投影片物件（copyObject、cutObject、pasteObject、deleteObject，pickedObject；Delete 鍵也可刪除）。貼上時剪貼簿有文字就貼文字，不再誤貼成圖片。打字時只重排受影響的段落（style(_:near:)），投影片在停頓 0.35 秒後才更新（slides 是畫面用的副本，slidePlan 永遠與草稿一致）；原本每次按鍵都重畫整份文件，約 33 ms，現在 0.05 ms。獨立 Word 檢視改成 A4 分頁（ContentEditor 的 paged、A4，單一 NSTextView，靠 layoutManager 委派把跨頁的行推到下一頁）。工具列提供 Word｜兩者｜Slides 三種檢視（⌘1／⌘2／⌘3，ContentView.swift 的 PaneLayout，以 AppStorage 記住）。切換只改變顯示內容，不轉換草稿。0.3.6 已安裝並驗證，0.3.5 已刪除。使用者已確定：Word 是寫論文用，不需要畫布功能。自由移動只放在 Slides。

## 1. 一分鐘確認本機版本與轉換

```sh
cd "$HOME/Documents/GitHub/CAN-CONTENT-M3.1/can-word-m0-m1"
git status -sb
git log -1 --oneline
app="/Applications/CAN CONTENT.app"
engine="$app/Contents/MacOS/canword-engine"
/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist"
codesign --verify --deep --strict "$app"
"$engine" content slides --help
demo=$(mktemp -d /tmp/can-content-try.XXXXXXXX)
printf '# 夜間觀察\n\n## 道路\n\n- 光線與樹影\n' > "$demo/example.md"
"$engine" content slides "$demo/example.md" --out "$demo/new.pptx"
"$engine" content slides "$demo/new.pptx" --out "$demo/readback"
"$engine" content slides "$demo/readback" --out "$demo/copy.pptx"
cmp "$demo/new.pptx" "$demo/copy.pptx"
cat "$demo/readback/document.md"
```

無需 Office、模型、API 金鑰或 HUB。未修改的 PPTX 往返應位元組一致。需要開啟視窗時執行 `open "/Applications/CAN CONTENT.app"`。⌘N 新建、⌘O 匯入、⇧⌘I 插圖、⌘S 儲存版本、⌘E 匯出 PPTX。選「匯出」亦可取得 DOCX 或 Markdown 與附件。安裝包位於本機工程的 `target/current/CAN-CONTENT-0.3.51-macOS-arm64.zip`，不在 Git 內。

## 2. 使用者已定的方向

- 一個視窗，左側 Word 連續文稿，右側可編輯 Slides。兩欄共用草稿，拖動分隔線調整寬度。表格、獨立畫布和 XLSX 暫停，舊資料相容性保留。避免把歷史三形態路線圖當成本輪需求。
- 轉換是獨立維護的核心能力。CAN CONTENT 負責內容、映射與檔案交換。CAN GRAPHIC 的排版評分和 HUB 的插件調度仍屬草案，基本操作維持離線可用。
- 更新時只留現行 App 與一份當前安裝包。先驗證簽名、啟動、讀寫及 HUB 註冊，再清理已核對的過時發行物。保留工作空間、原稿、圖片、備份、歷史源碼、編譯快取與獨立 CAN WORD。

## 3. 從哪裡改

下列相對路徑以 can-word-m0-m1 為根。Swift 檔案位於 apps/desktop/Sources/CanContent。

| 需求 | 入口與約束 |
| --- | --- |
| 視窗與雙欄 | ContentDesktopDelegate.swift、ContentWorkspaceWindow.swift、ContentView.swift。CanWord/App.swift 依品牌進入工作空間。打包腳本設定 CANContentWorkspace |
| 兩側同步 | DemoWorkspace.swift 持有 draft，變更後重算 SlidePlan。ContentEditor.swift 負責 NSTextView、輸入法與樣式。SlidesPane.swift 顯示 16:9 頁面，SlidePlan.swift 的 editSlide 依文件、行、角色及 UTF-16 範圍改回原文 |
| 分頁與映射 | crates/conversion/src/lib.rs 的 can_conversion::plan。v1 包含頁序、行、角色、來源範圍、960 × 540 點座標及警告。crates/engine-ffi/src/content_abi.rs 的 can_content_slide_plan 對應 CCanEngine/include/can_engine.h。更改契約時同步版本及 Swift 解碼。此模組靜態連結，需重新打包 |
| PPTX | crates/ooxml/src/slides/create.rs 以相同計畫新建。mod.rs 的 inspect、patch 處理原包。crates/cli/src/slides.rs 是命令列入口，crates/engine-ffi/src/managed.rs 是工作空間匯出入口 |
| 儲存與圖片 | DraftImages.swift、ContentEngine.swift、NativeContentSession.swift、crates/content。Rust Store 持有已儲存版本，依預期版本提交並檢查衝突。附件與文字一起儲存。未增加資料庫遷移 |
| 系列資訊 | 本分支 can-manifest.json、相鄰 CAN-HUB/series/registry.json 與 CAN-HUB/docs/series/HANDOFF.md。App 啟動自動寫入 ~/.can/apps/can-content.json。HUB 可用 can apps 查看、can launch can-content 啟動。MCP 只提供既有六個 word_* 工具，投影片請直接用上面的 CLI |

預設資料目錄是 `~/Library/Application Support/CAN CONTENT/workspace`。隔離測試使用臨時工作空間，CAN_CONTENT_DEMO_HOME 改變資料根目錄，CAN_SUITE_HOME 改變註冊根目錄，兩者用途不同。現有 App 若已啟動，重新 open 可能沿用原進程。優先使用下方自建臨時目錄的測試。

## 4. 已驗證及未完成

- 120 項 Rust 通過，0 失敗，2 忽略。fmt、Clippy 和 Swift 33／34／35 通過。實機驗證左側輸入產生兩頁，第二頁改中文字、連續輸入回寫左側，Word 貼入 PNG 後右側顯示圖片。12,969 字文稿可預覽 27 頁。修正縮排阻擋匯出，已用獨立樣本驗證 Tab 和空格往返。未將使用者長稿另行匯出。
- Word 保留 Markdown 標記，尚無完整 Word 分頁。兩級標題或獨立三條短橫起新頁，超長單段需拆開。每頁一圖，第二張自動換頁。程式碼圍欄、表格等仍有匯出限制。Slides 是基本版式，未還原外部簡報的母版與動畫。
- 對既有簡報，普通匯出保留原包，只支援簡單單段文字回寫。新增圖片、增刪頁等結構變動請另選基本版式重建，會失去原版式。未驗證 Microsoft Office 實際顯示、Windows、Finder 跨視窗滑鼠拖放及長文中文輸入法壓力。
- 建議下一輪先回歸跨窗拖圖、圖片重開、中文組字、撤銷及段落重排時的游標，再比較原始 PPTX 的文字框位置與預覽。全篇每次編輯重算計畫，先量測長文延遲，再決定是否做增量更新。等待使用者試用回饋，避免擴大本輪範圍。

## 5. 重跑測試與打包

在 can-word-m0-m1 下執行。離線模式需要本機已有依賴。打包輸出必須是新路徑，在 /tmp 簽名可避開同步資料夾附加的 Finder 屬性。新建置只作驗證，不會直接覆蓋使用者的 App。

```sh
export MACOSX_DEPLOYMENT_TARGET=14.0 CARGO_NET_OFFLINE=true
export CLANG_MODULE_CACHE_PATH="$PWD/target/slides-check/swiftmodules"
export SWIFT_MODULECACHE_PATH="$CLANG_MODULE_CACHE_PATH"
cargo test --locked --offline -p can-conversion
cargo fmt --all -- --check
cargo clippy --workspace --locked --offline --all-targets -- -D warnings
cargo test --workspace --locked --offline --no-fail-fast
for suite in m34_smoke m35_smoke; do sh tools/content_check_build.sh "tools/content_$suite.swift" "target/$suite" && "target/$suite" || break; done
out=$(mktemp -d /tmp/can-content-buildcheck.XXXXXXXX)
sh tools/build_content_demo.sh "$out/CAN CONTENT.app"
codesign --verify --deep --strict "$out/CAN CONTENT.app"
```

現有發行包校驗用 `sh tools/Preview-CAN-CONTENT.command --check`，依賴本機 ZIP。發新版需在 tools/build_content_demo.sh 更新版本與 build，並同步校驗腳本的 ZIP 路徑與 SHA-256、交接文件、產品清單和 HUB 記錄。

[使用指南](can-word-m0-m1/docs/can-content/M3.5.md) · [轉換模組決策](can-word-m0-m1/adr/0007-word-slides.md) · [驗證與雜湊](can-word-m0-m1/docs/can-content/evidence/desktop-035.json) · [工程約束](can-word-m0-m1/AGENTS.md) · [歷史與相容性](can-word-m0-m1/docs/can-content/STATUS.md)
