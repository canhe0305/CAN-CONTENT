# CAN CONTENT · Agent 入口

這是接手 CAN CONTENT 的第一份文件：先讀這裡，再動手。2026-12-16 更新，對應 **0.3.60（build 63）**。

CAN CONTENT 是寫論文的 macOS App：同一份文稿，左邊是 Word（分頁紙張），右邊是 Slides（由段落轉成的投影片），中間用 W────S 滑桿調整兩欄比例。一篇論文是一個 `.cantent` 套件（`content.md`、`assets/`、`history/`），預設放在 `~/Documents/CAN CONTENT/`。

## 一、先確認在哪裡

- 這個資料夾就是 GitHub 倉庫 `canhe0305/CAN-CONTENT` 的工作副本，分支是 **`main`**（2026-12-17 倉庫由 `CAN-WORD` 改名，舊網址會轉過來）。不要再另開工作副本或本地分支去追同一條 `origin/main`，否則編輯器會出現好幾個 pull。`~/Documents/GitHub/CAN-WORD` 是同一個倉庫的主目錄，目前沒有簽在分支上，不要在那裡提交。
- 程式碼都在 `can-word-m0-m1/`；本檔、README、CLAUDE.md、HANDOFF.md、can-manifest.json 在倉庫根目錄。
- 分支名 M3.1 是歷史，功能進度早已超過；以版本號為準。每個發布都有本地標籤 `can-content-0.3.X`，可以退回。
- 開始前先 `git status`，保留使用者和其他工作階段的改動。

## 二、目前到哪一步（0.3.60）

做好、已驗證的：

- **Word 欄**：分頁編輯、格式列（字體、字號、粗斜底刪、上下標、螢光、顏色、清單、縮排、對齊、行距段距）、頁首頁尾與頁碼（各自靠左／置中／靠右）、封面、註腳、題注、目錄、交互參照、大綱、表格（儲存格可帶格式）、PDF 匯出與列印。
- **Slides 欄**：段落自動成為投影片；文字框、圖片、形狀可自由擺放；表格可在投影片上雙擊改字、選取後改顏色；講者備註；放映（講者畫面、排練）；縮圖列排序；投影片自己的對齊。
- **兩邊同一份資料**：在任一邊改格式或文字，另一邊跟著變；投影片專用的字留在投影片。
- **匯出**：DOCX、PPTX、Markdown（含附件）、PDF；PPTX 未修改時位元組一致回寫。
- **W────S 滑桿與全貌條**：拖動中看到真實頁面，每一步不超過一幀（120 Hz）；吸附可開關（「顯示 › 滑桿吸附」）。
- **投影片欄是一張圖**（0.3.49–0.3.50）：分隔線移動時，投影片內容、講者備註、卡片間距都只等比例縮放，不重新換行、不移位。
- **主題**：介面配色可自訂，只影響 App 外觀，不影響匯出。
- **投影片獨立字號與原文備註去重**（0.3.60）：新增投影片專用尾端字號標記 `<!-- can:size=N -->`（Word 與 DOCX 自動隱藏，PPTX 原樣匯出，移動／釘位／拆段隨物件保留），在 Slides 調整文字框字號不再污染 Word 12 pt 正文，且統一覆寫既有繼承自 Word 的單一字號 span；格式列字號讀數優先反映目前選取的投影片文字框實際渲染點數（並可一鍵清除舊檔遺留的整段 `font-size` span）；當 `can:point~` 僅屬排版換行或輕微措辭微調（與原文非空白字元重疊率達 75% 以上且非過期狀態）時，不再於講者備註重複塞入整段「原文」。
- **頂欄重排與精簡 Word 工具列**（0.3.59）：將視圖漸層滑桿移至頂欄左側交通燈旁並移除兩側 `W`/`S` 與比例文字（保留純漸層滑軌與滑塊，比例與快捷鍵收進懸停提示，拖動手感與紅線規則不變），文件標題選單移至頂欄正中並移除旁側 7 碼版本雜湊（主題預覽同步對齊）；自 Word 紙張工具列移除長年反灰的「重用選區」入口並更新右側「引用」抽屜空狀態說明。
- **Word 欄零溢位、分頁置中與 Slides 捲動條歸位**（0.3.58）：`ContentEditor` 與 `DotTiles` 補上 `sizeThatFits`（並於 `PageScroll` 覆寫 `intrinsicContentSize`/`fittingSize`），修復 Word 欄較窄時向右／向左溢位壓蓋「結構」大綱右側並隱藏捲軸的問題；`PageScroll` 在 `fitPage()` 與捏合縮放後同步 `DropEditor` 寬度至 `max(contentView.bounds.width, A4.width + 24)`，解決無大綱或窄欄下 A4 紙張貼死左側、右側無法對齊或水平平移的問題；移除 `SlideColumn.keepAboveFold()` 對 `scrollerInsets` 重複扣除 `below` 的寫法並統一設 `.overlay`，修復投影片捲動條（水平平移條與垂直捲軸）縮進投影片內容中的錯位。
- **純標題投影片不掛預設「輸入正文」**（0.3.57）：移除 `SlidePlan.fields` 在單標題頁（如封面頁、章節過場頁）自動補上的虛擬「輸入正文」佔位框，僅在整份文稿完全空白時保留初始輸入提示。
- **單頁停用論文備註、改為純自訂文字**（0.3.56）：每張投影片可獨立開關 `<!-- can:notes=own -->`（Word 與 DOCX 完全忽略，換頁與複製隨投影片移動），停用該頁所有由論文帶來的「其餘／原文／只在 Word」備註而不刪 Word 內容，只留使用者自己寫的講者提示（支援多行換行），卡片備註、放映講者畫面與 PPTX 匯出三處一致；入口位於備註列右側（「不用論文備註」／「已隱藏論文備註 · 恢復」）、投影片右鍵選單與縮圖列右鍵選單。
- **拆段零跳頂與投影片視口頁碼追蹤**（0.3.55）：在已有定位物件的投影片上拆段（`splitParagraph`、`splitSentenceToSlide`、`splitAtSentence`、`editPaper`、`splitSlideBox`）時自動沿原位向下堆疊並寫入非重疊座標；`placeObjects`／`moveObjects` 釘住既有自動段落改用實際渲染高度 `drawnRect` 而非偏高的引擎估算值，並於 `keepPages` 補頁後同步更新選取行號；Rust `can_conversion::layout` 亦為未定位段落避開已定位 Word 物件，並修復文末 `<!-- can:page -->` 後接 `<!-- can:only -->` 未開新頁的問題；投影片欄新增 `viewedSlide`／`currentSlide` 追蹤視口可見頁與點擊頁，捲動到第 5 頁時頂欄頁碼、`+ 投影片`、背景／形狀／文字框與縮圖列皆即時對準第 5 頁（不干擾 Word 游標）。
- **連續畫布跨頁拖曳、落點零壓蓋與備註零拉伸**（0.3.54）：拖動物件離開原投影片邊界後，直接升至 `SlideColumn` 頂層成為帶真實內容與陰影的浮動物件，在相鄰投影片間連續滑移並於視口上下緣 52 pt 內自動捲動；放手時以實際拖放座標落位，同時釘住目標頁既有自動排版物件，避免與頁頂文字重疊（選單搬移自動找空位）；修正 `Baked.setFrameSize` 以 `.resize` 拉伸靜態卡片備註（`+ 講者提示` 變形）的問題，改為維持 `.topLeft` 並在尺寸變更時即時重繪。
- **縮放零重疊、任意位置插頁與跨頁拖拽**（0.3.53）：修復縮放（如 54%）與增刪投影片時 `live` 卡片殘留舊尺寸溢出／壓蓋相鄰卡片的問題（`Baked` 邊界裁切與縮放重繪、`NotesArea`／`RichLabel` 量尺寸前先同步資料、`SlideColumn` 縮放時切回純 AppKit `StillCard`、頁數與內容變動同步重算高度、透明 `room` 穿透點擊）；`+ 投影片` 改為預設在目前這張後面插入獨立空白投影片（附選單可插在前面、加章節投影片或在最後新增，右鍵與縮圖列同步提供）；物件拖動狀態從 `SlideCard` 隔離至 `SlideDragState` 並鎖住拖動中的卡片切換，消除上下拖拽卡頓，支援單選與多選向上／向下跨多頁拖拽（拖出最後一張直開新投影片）並顯示即時落頁提示。
- **講者備註與段落拆分**（0.3.52）：濃縮段落的畫布句不再重複出現在備註裡（備註改顯示未上畫布的「其餘」句子）；英文分句支援縮寫與編號保護（如 `Figure 2.`、`e.g.`、`Dr.`、`et al.`）並改按視覺字重觸發濃縮；備註編輯允許空行拆段，每句可一鍵「拆成文字框」或右鍵前後拆段；畫布工具列與編輯框游標處支援按換行／按句拆成多個文字框或移進講者備註（`⌘↩`／`⌥⌘↩`）；修復 `NotesView` 提示框 `owner` 未持有強引用導致的閃退。
- **圖示**（0.3.51–0.3.52）：使用者給的折紙雕塑。`ContentLogo.png` 是 1024、背景已去掉的透明圖；打包時 `tools/content_icon.swift` 以寬軸比例放進白色圓角方塊（macOS 圖示規格），產生各尺寸。換 logo 要換這張已去背的圖（雕塑位置寫在腳本裡的 `sculpture`）。

尚未完成、已知的事：

- **正式簽名與公證**：目前是 ad-hoc 簽名，只能在本機開啟；別人從 GitHub 下載會被 Gatekeeper 擋下。需要使用者的 Apple Developer ID 憑證，做法見「六、發布」。
- **GitHub 發布**：`.github/workflows/release-content.yml`（推送 `can-content-*` 標籤時執行）。桌面 App 只有 macOS 版（AppKit）；Linux（x64、ARM64）與 Windows（x64、ARM64）發的是命令列工具 `canword`（同一個 Rust 引擎）。這個流程寫好時還沒在 GitHub 上跑過；Rust 測試在 Linux、Windows 上的結果以第一次執行為準，任何一台失敗就不發布。舊的 `release.yml`（`v*` 標籤）是原 CAN WORD 的，不要動。
- **拖動檢查**偶爾有一項「偏好設定保存時機」不過（背景寫入時間），改動前就有，重跑會過；其他項目不可放寬。
- **待辦**（使用者說不急）：批註、修訂追蹤、公式、拼字檢查等，設計寫在 [BACKLOG.md](can-word-m0-m1/docs/can-content/BACKLOG.md)。
- 資料夾在 iCloud 同步的「文件」裡：同名檔案刪掉又重建時，iCloud 會留下「 2」「 15」之類的副本（`target/` 裡出現過），看到就刪。
- 卡片很窄時投影片上的小字會很小：這是投影片的真實比例，使用者要求如此（不是 bug）。

## 三、紅線（使用者定版，不可更改；要改先問使用者）

1. **W────S 滑桿與全貌條的拖動，0.3.45 定版。** 只能修 bug 或提速，不能改行為與手感。
   - 吸附關閉：分隔線 0–100 連續可拖，沒有 20/80 限制和最窄寬度；滑塊全程跟著滑鼠；只有到 0 或 100 才切成單一檢視。
   - 吸附打開：30／50／70 吸附；離兩端約 8% 內切成單一檢視；欄寬 20–80%，Word 至少 312 點、Slides 至少 326 點。
   - 拖動中一律顯示**真實頁面**（烘焙好的圖層），不准換成佔位、色塊或簡化預覽。
   - 拖動中每一步主執行緒 ≤ 8.3 ms。放開後 Word 紙張重畫那一幀（5–14 ms）使用者已接受（理由見 [DRAG-120HZ.md](DRAG-120HZ.md)）。
2. **投影片內容就是使用者設定的樣子**（0.3.50）。任何卡片大小都只是整張縮放：字級、換行、位置、表格列高都用投影片點數算，不准再加「畫面上至少幾點」之類的規則；講者備註同樣只縮放、不重新換行（0.3.49）。
3. **守門測試不可放寬**：`content_drag_check.swift`、`content_slide_sizes_check.swift`、`content_still_check.swift` 的門檻只能收緊。測試不過就修程式，不改測試。
4. **模組化**（0.3.46 起）：依賴只往下走，見下一節。新功能先決定放哪一層。
5. **使用者資料**：不刪、不覆蓋使用者的論文、圖片原件、備份和設定。測試用複本或暫存資料夾。可以唯讀開啟使用者的論文做比對。
6. **操作規矩**：
   - 只 commit 到本機，**不要 push**（除非使用者當下明說）。要推就推 `origin/main`，不要再開遠端功能分支。標籤 `can-content-*` 會啟動發布，沒有當下說明就不要推。commit 訊息結尾依序寫上這四行，不要只留 Claude：`Co-Authored-By: Claude <noreply@anthropic.com>`、`Co-Authored-By: Grok <noreply@x.ai>`、`Co-Authored-By: Gemini <noreply@google.com>`、`Co-Authored-By: GPT <noreply@openai.com>`。
   - 結束 App 只能正常退出：`osascript -e 'tell application id "app.can.content" to quit'`，不准強制結束。
   - 不准在使用者桌面上注入滑鼠、鍵盤事件；互動測試一律用離屏視窗（見 tools 裡的檢查程式）。被動的 `sample` 可以。
   - 每次升級驗證通過後，刪除過時的 App 和安裝包，只留目前版本。
   - 產品裡不加 AI、動畫、圖表。
   - 不要用無標籤的 `git stash`（stash 與其他 worktree 共用）。
   - 回覆使用者用繁體中文。

## 四、在哪裡改

### Swift App：`can-word-m0-m1/apps/desktop/Sources/CanContent/`

五個 SwiftPM 模組，依賴只往下走，由編譯器把關；Word 與 Slides 互不依賴。跨模組的宣告標 `package`，下層需要上層時用協定或回呼。

| 模組 | 資料夾 | 放什麼 |
| --- | --- | --- |
| Kit | `Kit/` | 外觀、主題（`Theme.swift`）、檢視選擇（`PaneChoice.swift`） |
| Core | `Core/` | 文稿與模型 `DemoWorkspace`、段落設定與對齊（`Layout.swift`）、格式（`Formatting.swift`）、投影片計畫與格式套用（`SlidePlan.swift`）、投影片字型（`SlideType.swift`）、表格（`Tables.swift`）、`.cantent` 存取（`Cantent.swift`）、引擎呼叫（`ContentEngine.swift`） |
| Word | `Word/` | 分頁編輯器（`ContentEditor.swift`：排版、表格、頁首頁尾 `drawPageWords`）、格式列與頁面設定（`FormatBar.swift`）、大綱、PDF 與列印（`PaperOutput.swift`） |
| Slides | `Slides/` | 投影片欄（`SlideColumn.swift`：卡片排列、放開後分批排版）、可編輯卡片（`SlidesPane.swift`：`SlideCard`、`FreeObject`、`SlideTable`）、靜態卡片（`StillCard.swift`）、文字排版（`RichText.swift`、`WordsAhead.swift` 的 `WordsPlan`）、講者備註（`NotesView.swift`）、烘焙圖層（`Baked.swift`）、放映（`Show.swift`）、縮圖（`SlideArt.swift`） |
| Workspace | `App/` | 視窗與兩欄（`ContentView.swift`）、W────S 拖動與放開後的整理（`Field.swift`、`SplitField.swift`）、設定 |

要點：

- 靜態卡片（`StillCard`，AppKit 圖）與可編輯卡片（`SlideCard`，SwiftUI）必須畫得一模一樣；改其中一邊，另一邊一起改，並跑 `content_still_check`。
- 投影片文字一律在投影片點數排版（`WordsPlan`、`SlideWords.wrap`、`SlideTable.rows`），再乘上 `scale`。
- 拖動與放開的流程（`EdgeDrag`、`SplitField.settle`、`SlideColumn.settleSome`）在紅線內：只修 bug 或提速。

### Rust 引擎：`can-word-m0-m1/crates/`

| crate | 做什麼 |
| --- | --- |
| `format` | Markdown 草稿解析，保留原文；版面行 `<!-- can:layout … -->`、頁首頁尾 `<!-- can:header/footer … -->` 等中繼資料 |
| `conversion` | Word 段落 → 投影片的規則、格式標記（marks、`table_marks`）、講者備註 |
| `ooxml` | DOCX／PPTX 讀寫（`generate.rs`） |
| `content` | 有版本的本機工作空間（`Store`） |
| `engine-ffi` | 給 Swift 呼叫的 C 介面（連結為 `libcan_engine_ffi.a`） |
| `cli` | `canword` 命令列，打包進 App 為 `canword-engine` |
| `document-core`、`layout` | CAN WORD 時期的文件核心與分頁引擎 |

改了 crate 要跑 `cargo test --workspace --locked`（0.3.52：137 通過）。

## 五、怎麼驗證

在 `can-word-m0-m1/` 執行。檢查程式把全部 Swift 原始碼和檢查一起編成一支程式，用離屏視窗，不碰使用者的桌面和資料：

```sh
S=$(mktemp -d)   # 輸出路徑不可是已存在的資料夾
sh tools/content_check_build.sh tools/content_drag_check.swift "$S/drag" && "$S/drag"
```

| 檢查 | 看什麼 |
| --- | --- |
| `content_drag_check.swift` | W────S 與全貌條拖動：每步 ≤ 8.3 ms、放開後的位置、真實頁面 |
| `content_slide_sizes_check.swift` | 卡片 1040→300 點：每個文字框換行一致、位置差 ≤ 0.75 點；可加一個 `content.md` 參數用真實論文（複本） |
| `content_still_check.swift` | 靜態卡片與可編輯卡片逐像素相同 |
| `content_notes_check.swift` | 縮放後的講者備註點擊位置 |
| `content_slide_table_check.swift` | 投影片上表格雙擊改字、Esc、改顏色、復原 |
| `content_page_words_check.swift` | 頁首頁尾頁碼、對齊、表格顏色：畫面、PDF、DOCX 三方一致 |
| `content_m34_smoke.swift`、`content_m35_smoke.swift` | 大範圍冒煙：存檔、匯入匯出、格式、投影片、復原等 |

發布前至少跑：Rust 測試、上表全部，拖動檢查連跑三輪。結果寫進 HANDOFF.md 該版的說明。

## 六、發布（每一版都照做）

1. 改 `tools/build_content_demo.sh` 的 `CFBundleShortVersionString` 與 `CFBundleVersion`。
2. 打包：`sh tools/build_content_demo.sh "$S/build/CAN CONTENT.app"`。
   - 正式簽名：先設 `CAN_SIGN_IDENTITY="Developer ID Application: 名字 (TEAMID)"`（鑰匙圈裡要有這張憑證，`security find-identity -v -p codesigning` 看得到）。
   - 公證：先做一次 `xcrun notarytool store-credentials 設定名 --apple-id … --team-id … --password <App 專用密碼>`，再設 `CAN_NOTARY_PROFILE=設定名`；腳本會送公證、釘上票據、用 `spctl` 驗證。
   - 都不設就是 ad-hoc 簽名（只在本機能開）。
3. 壓縮：`ditto -c -k --keepParent "$S/build/CAN CONTENT.app" target/current/CAN-CONTENT-版本-macOS-arm64.zip`。
4. 更新 `tools/Preview-CAN-CONTENT.command` 的檔名與 `expected=`（`shasum -a 256`），跑 `sh tools/Preview-CAN-CONTENT.command --check`（要 exit 0）。
5. 更新版本號：README.md、CLAUDE.md 第一行、can-manifest.json、本檔開頭、HANDOFF.md（標題、狀態行、build、安裝包檔名）。
6. commit，打標籤 `can-content-版本`。
7. GitHub Release：
   - 寫發布說明 `can-word-m0-m1/docs/can-content/releases/版本.md`（給使用者看的，繁體中文；格式照 0.3.51.md）。工作流程找不到這個檔就停下。
   - 使用者同意後才推送：`git push origin HEAD:main` 和 `git push origin can-content-版本`。標籤一推上去，`release-content.yml` 就在 macOS、Linux、Windows 上測試、打包，建立 Release，附上各平台檔案與 `SHA256SUMS.txt`。也可以在 GitHub 的 Actions 頁面手動執行，填入標籤。
   - 正式簽名：在 GitHub 倉庫 Settings › Secrets 設 `MACOS_CERTIFICATE_P12`（.p12 的 base64）、`MACOS_CERTIFICATE_PASSWORD`、`MACOS_SIGN_IDENTITY`；再加 `APPLE_ID`、`APPLE_TEAM_ID`、`APPLE_APP_PASSWORD` 就會公證。沒設就是 ad-hoc，發布說明要寫明第一次開啟要按右鍵「打開」。
8. 開發環境（`target/debug`、`target/release`、`target/slides-check`、`apps/desktop/.build`）不要刪，已在 `.gitignore`；只刪舊安裝包和臨時建置資料夾。
9. 正常退出舊 App → 刪除 `/Applications/CAN CONTENT.app` → `ditto` 新版進去 → `codesign --verify --deep --strict` 與 PlistBuddy 核對版本 → 刪除舊安裝包與建置資料夾 → `open` 新版。

## 七、其他文件

- [HANDOFF.md](HANDOFF.md)：每一版的改動細節（最新的在最上面），以及可執行的示例。
- [DRAG-120HZ.md](DRAG-120HZ.md)：拖動效能做過什麼、為什麼這樣定。
- [can-word-m0-m1/DEVELOPMENT.md](can-word-m0-m1/DEVELOPMENT.md)：開發記錄與模組規則。
- [can-word-m0-m1/docs/can-content/](can-word-m0-m1/docs/can-content/)：白皮書、檔案格式、各里程碑記錄（M1–M3.5 是歷史）、待辦。
- 根目錄的 STATUS.md、benchmark.json、test-log.txt 是 2026-12-05 CAN WORD 原始工程的歷史證據，與 CAN CONTENT 現況無關；內層 `can-word-m0-m1/AGENTS.md` 是 CAN WORD 的工程約束，CAN CONTENT 以本檔為準。
- 系列交接入口在 `~/Documents/GitHub/CAN-HUB/docs/series/HANDOFF.md`。
