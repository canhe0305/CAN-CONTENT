# 給接手的 agent

本地離線的寫作桌面 App。先讀這份，再讀你要改的那一區。產品的取捨與理由在 `README.md`，原始需求在 `docs/WHITEPAPER.md`，還沒做的在 `HANDOFF.md`。使用者定下的設計原則在 `docs/PRINCIPLES.md`，改介面前先讀。

## 分工

一個 agent 認領一區，只改那個資料夾、它的樣式和它的測試，彼此就不會撞到。

| 區 | 前端 | 桌面命令 | 核心（檔案邏輯） | 測試 |
|---|---|---|---|---|
| 正文 | `src/editor/` | `document.rs` | `blocks.rs` `project.rs` `assets.rs` | `editor` `titled` `ribbon` `ink` |
| 投影片 | `src/slides/` | — | `drift.rs` | `deck` `caret` `ink` `ui` |
| 版本、回到之前與對照 | `src/versions/` | `document.rs` | `keeping.rs` `versions.rs` `history.rs` `align.rs` | `before` `ui` `arrange`，Rust 的 `keeping` |
| Daily | `src/daily/` | `daily.rs` `windows.rs` `pour.rs` `flow.rs` | `daily.rs` | `orb` `grab` `weave` `session` |
| 匯入與匯出 | `src/transfer/` | `transfer.rs` `print.rs` | `merge.rs` `office.rs` `word.rs` `powerpoint.rs` `docx.rs` `export.rs` | `pdf` `pptx` |
| 首頁 | `src/home/` | `home.rs` | `shelf.rs` | `app` |
| 設置 | `src/settings/` | — | — | `app` `language` |
| 插件 | `src/plugins/`，每個插件一個資料夾 | `agent.rs` `browser.rs` `original.rs` | `tidy.rs`、`crates/word-original/` | `plugins` `tidy` `original` `browser` |
| 組裝 | `src/app/` | `main.rs` | — | `app` |

**大家共用、一次只能一個人改的**：`src/shared/`、`src/app/App.tsx`、`src/editor/editor.ts`、`src/settings/sections.ts`、`src/plugins/` 最上層的檔案、`src-tauri/src/main.rs` 的 `generate_handler`、`src/style.css` 的順序。要動它們就先單獨提交，再讓別人接著做。

## 誰可以用誰

```
shared  ←  editor  ←  slides  ←  versions  ←  transfer  ←  daily
shared  ←  home
shared、editor  ←  plugins  ←  settings
全部    ←  app
```

箭頭右邊的可以用左邊的，反過來不行。插件只能用自己的資料夾、`plugin.ts`、`shared` 和 `editor`，不能用別的插件；外面也不能直接用插件裡面的檔案。兩區都要用的東西放 `shared/`。`tests/structure.test.ts` 會檢查，也會檢查每個檔案都寫在下面的「檔案說明」裡；新增檔案就補一行。

## 檔案說明

### `src/shared/` 共用，不認識任何一區

- `api.ts` 所有桌面命令的唯一入口，和兩邊共用的型別
- `extra.ts` 匯出選單多出來的一項長什麼樣，插件給、選單畫
- `loose.ts` 中文緊貼標點的粗體；`render.ts` Markdown → HTML 與純文字
- `language.ts` 介面的每一句話，中文與英文並排寫；畫面用 `say.…`，不直接寫字
- `Setting.tsx` 設置裡的一列與選單框；`languages/index.ts` 別人翻譯的語言，怎麼加見 `languages/README.md`
- `session.ts` 一份檔案的保存、重試與衝突
- `width.ts` 正文、左欄與右邊的插件多寬
- `writing.ts` 多久自動保存一次、可以撤回幾次
- `weave.ts` 三方合併，兩邊的字都留；`edits.ts` 只找出真正不同的地方
- `paste.ts` 複製來的網頁、Word、試算表變成 Markdown
- `ink.ts` 顏色與字號；`today.ts` 日期小標題；`arrange.ts` 兩份文字的比對與標色
- `ask.ts` 系統的選檔視窗，知道它是不是開著；`drag.ts` 拖放；`glide.ts` 滑動；`grow.ts` 清單分批畫；`dock.ts` 圓靠在哪裡
- `Popup.tsx` 選單與字號顏色；`Pair.tsx` 兩段並排挑一段
- `base.css` 色調變數、按鈕；`menus.css` 選單

### `src/editor/` 正文

- `editor.ts` 編輯器本體：開檔、游標與捲動位置、插入、標記段落
- `format.ts` 分段、換行、粗體、斜體與連結
- `field.ts` 投影片上改一塊字的小編輯器：符號永遠不現出來，表格直接改格子
- `aim.ts` 請 AI 改的是哪一段，以及那一段的樣子
- `live.ts` 隱藏 Markdown 標記；`table.ts` 表格直接改格子；`titled.ts` 大標題放到頂欄；`inks.ts` 上色
- `bonds.ts` 正文和右欄連成一塊；`ribbon.ts` 連接的曲線（純計算）
- `TextMenu.tsx` 右鍵選單
- `editor.css` `live.css`
- `tidy.ts` 使用者還在寫的時候替換段落：動過的不碰、看著的那一行不動、⌘Z 一次收回

### `src/slides/` 投影片

- `deck.ts` 資料與所有改動，純函式加上 `DeckStore`（撤銷在這裡）
- `slide.ts` 一頁的 HTML，畫面、放映、匯出共用；`slide.css` 固定畫布 1280×720
- `SlideView.tsx` 顯示一頁；`Slides.tsx` 整欄；`Tools.tsx` 目前這頁的版面、顏色、備註與原文改動；`Pieces.tsx` 直接在頁上改字、拖動、換順序，改字用 `editor/field.ts`，看不到 Markdown 符號；`Present.tsx` 放映
- `slides.css` `present.css`

### `src/versions/` 回到之前與對照

- `History.tsx` 以前的每一刻，依日子排；看得見的版本列在左側清單（`home/Tree.tsx`）；`Reading.tsx` 右欄外框與動作；`Beside.tsx` 逐段對照
- `versions.css`

### `src/daily/` Daily

- `Pad.tsx` 那張紙，右欄、小紙與 ⌥D 都是它；`journal.ts` 每個視窗一份的讀寫佇列
- `Days.tsx` 右欄；`Mini.tsx` 小紙；`Ball.tsx` 螢幕邊的圓與從它長出來的紙；`orb.ts` 圓的畫法（今天的紙帶）
- `grab.ts` 把拖來或貼上的東西變成 Markdown
- `daily.css`

### `src/transfer/` 匯入與匯出

- `Import.tsx` 匯入視窗；`pdf.ts` 讀 PDF；`Devour.tsx` 匯入時的動畫
- `ExportMenu.tsx` 匯出選單；`export.ts` 六種匯出；`export.css` 網頁與 PDF 的樣式
- `transfer.css`

### `src/home/` 資料夾樹與位置選擇

- `Tree.tsx` 左側可折疊的真實檔案樹（資料夾、舊式 `main.md` 文件與純 `.md` 單檔）；`Folders.tsx` 切換資料夾；`Browse.tsx` 選位置
- `tree.css` `folders.css`

### `src/settings/` 設置，從選單列打開

- `Settings.tsx` 只有外框：左邊的頁、開關、焦點與 Tab，提示這時也畫在它裡面；`caret.ts` 關掉時把游標還回去
- `sections.ts` 有哪幾頁、每頁有哪些段落；`section.ts` 一頁與一段長什麼樣
- `Language.tsx` 語言；`Appearance.tsx` 黑白模式；`Width.tsx` 頁面寬度；`Writing.tsx` 自動保存與撤回次數；`Daily.tsx` Daily 放在哪個資料夾；`Differ.tsx` 比對的顏色；`Upkeep.tsx` 開著的那份文件的整理
- `settings.css`

### `src/plugins/` 可開可關的插件，怎麼加見 `src/plugins/README.md`

- `index.ts` 有哪些插件，和在匯入寫好、匯入後、打開匯出選單時輪流叫它們；`plugin.ts` 一個插件長什麼樣、開關與選擇記在哪裡；`Plugins.tsx` 設置裡的開關；`plugins.css`；`README.md`
- 內置瀏覽器：`browser/index.ts` 登記用的說明；`browser/Web.tsx` 右欄上面那一條；`browser/seat.ts` 網頁疊在哪裡、什麼時候讓開；`browser/address.ts` 打進去的字是網址還是搜尋；`browser/Options.tsx` 搜尋用哪一家、全部登出；`browser/words.ts` 它的字。
- Agent，請模型在正文裡改一段或寫一段，匯入後整理段落：`agent/index.ts` 登記用的說明；`agent/Ask.tsx` 貼著選取的那一格：回答、看改了哪裡、答應；`agent/write.ts` 帶著前後文去問，分辨是回答還是改法，答應了才換上去，並核對數字、連結與圖片；`agent/tidyImport.ts` 做完一段換一段；`agent/Options.tsx` 服務、網址、金鑰、模型與測試連線；`agent/words.ts` 它的字
- Word 原檔，匯入時留著 .docx，改完把字存回去：`original/index.ts` 登記用的說明；`original/back.ts` 留下、檢查、存回；`original/words.ts` 它的字

### `src/app/` 組裝

- `App.tsx` 只負責把各區接起來：開檔、離開、切換右欄。新功能不要寫在這裡，寫成下面這樣的一個 `use…`；測試會擋下太長的 `App.tsx`
- `desk.ts` 桌上攤開的東西（編輯器、投影片、哪一份），下面每一個都拿同一份
- `intake.ts` 放進來的檔案與圖片；`folders.ts` 選位置；`revisions.ts` 留一版、看以前的、還原與對調；`daily.ts` 整份打開 Daily、回到剛才那一份、換地方放；`outside.ts` 別的程式改了檔案；`Edge.tsx` 可以拖的邊；`summon.tsx` 把 Agent 叫出來：選完字自己出現、⌘J 與右鍵；`keys.ts` 整個視窗的快捷鍵；`assets.ts` 圖片網址；`notice.ts` 那一句提示
- `Header.tsx` 頂欄；`Title.tsx` 文件名；`Notices.tsx` 下方的提示；`Peek.tsx` 偷看原文；`Recover.tsx` 畫面出錯時存好再重新打開
- `small.ts` 縮成小紙與圓；`fileDrop.ts` 檔案扔進視窗；`guards.ts` 整個視窗共用的按鍵與焦點防護；`tree.ts` 左側檔案樹狀態與操作
- `app.css` `drop.css`

### `src-tauri/src/` 桌面命令，只轉接，不放檔案邏輯

- `main.rs` 啟動、選單、登記命令
- `browser.rs` 右欄的網頁，用系統的引擎；`language.rs` 選單與換語言；`agent.rs` Agent 插件連各家模型與鑰匙圈；`original.rs` Word 原檔插件的留下、檢查、存回；`bytes.rs` 收介面交來的整個檔案；`document.rs` 開著的文件；`daily.rs` Daily；`windows.rs` 圓、小紙、⌥D 與結束；`home.rs` 首頁；`transfer.rs` 匯入匯出
- `pour.rs` 視窗流進圓、從圓流出來的動畫（macOS）；`flow.rs` 它的曲線與時間（純計算）
- `place.rs` 視窗擺放的系統呼叫；`board.rs` 剪貼簿；`print.rs` HTML → PDF

- `../icons/`：`source.png` 是圖示的原圖，`swift src-tauri/icons/make.swift` 由它重做所有尺寸
- `../tauri.conf.json` 共用設定；`../tauri.macos.conf.json`、`../tauri.windows.conf.json`、`../tauri.linux.conf.json` 各平台視窗與打包設定；`../../.github/workflows/release.yml` Windows / Linux 建置與發版工作流程

### `crates/core/src/` 檔案邏輯，不依賴 Tauri

- `lib.rs` 入口；`language.rs` 說中文還是英文；`project.rs` 讀寫與還原；`fsio.rs` 原子寫入；`watch.rs` 監看外部改動
- `blocks.rs` 段落索引；`align.rs` 兩版對齊；`drift.rs` 投影片的來源有沒有變；`history.rs` 留底的檔案格式；`keeping.rs` 什麼時候自動留底、什麼時候算一版、舊的怎麼變稀；`versions.rs` 看得見的「版本 N.md」與原版的檔名和位置；`assets.rs` 圖片；`audit.rs` 資產體檢
- `pen.rs` 問模型或請它改寫時對它說的話；`merge.rs` 匯入；`word.rs` 讀 Word；`powerpoint.rs` 讀 PowerPoint；`office.rs` 兩者共用的；`noise.rs` 匯入時丟掉的格式；`tidy.rs` 匯入後的整理，模型只說怎麼動，由這裡動手並逐字比對；`docx.rs` 產生 Word；`export.rs` 只能寫到專案外
- `shelf.rs` 首頁清單；`daily.rs` Daily 的檔案
- `AGENTS.md` 不是給你看的：它是 App 放進使用者資料夾、給其他 AI 工具看的檔案說明

### `crates/word-original/src/` 「Word 原檔」插件的檔案邏輯，不依賴 Tauri

- `lib.rs` 收著原檔、逐段說明、放回去；`package.rs` 只換主文件；`sheet.rs` 每個字在原檔哪裡；`inline.rs` 改了哪些字；`pair.rs` 哪一段對哪一段；`why.rs` 放不回去的原因
- `examples/sample.rs` 給真的 Word 開的樣本：`cargo run -p can-word-original --example sample -- <資料夾>`

### `tools/` 測手感，不進 App

- `feel/run.mjs` 一次跑完或挑幾組：`leaf` 圓與紙、`trip` 首頁進出、`flow` 設置、`agent` 插件、`original` Word 原檔插件、`pad` Daily、`bond` 連接的曲線、`quick` 紙開關的毫秒、`perf` 長文的停頓。圖片存在 `target/feel`
- `feel/home.cjs` `feel/paper.cjs` 是假的桌面；`feel/real.cjs` 接真的檔案邏輯（`crates/core/examples/bridge.rs`）
- `film/` 逐格拍打包後的 App：`film.swift` 只拍指定程式自己的視窗，`jump.py` 找出跳動的格，`sheet.py` 排成一張
- `move.sh` 把整個專案抄到別的磁碟並在那裡檢查：`pnpm move <資料夾>`，見 `HANDOFF.md`「換位置」

## 常見的改動

- **新增一個桌面命令**：邏輯寫在 `crates/core` 並加測試 → 對應的 `src-tauri/src/*.rs` 加一個函式 → `main.rs` 登記 → `src/shared/api.ts` 加一行。
- **右邊多一種欄**：`Header.tsx` 的 `Side` 加一個名字，元件寫在自己那一區，`App.tsx` 只接一行。
- **設置多一段**：`src/settings/` 加一個檔案，匯出一個 `Section`，`sections.ts` 加進那一頁。一列用 `shared/Setting.tsx` 的 `Setting`，要選的用 `Pick`。偏好自己存；沒有開著文件時 `tools` 是 `null`，不該出現就回傳 `null`。
- **新增一個插件**：照 `src/plugins/README.md`，一個資料夾加一行。
- **多一種語言**：照 `src/shared/languages/README.md`，一個檔案加一行登記，設置裡就選得到；沒翻到的說英文。
- **新增一句介面上的字**：寫進 `src/shared/language.ts`（插件的寫在自己的 `words.ts`；Rust 用 `say(中文, 英文)`），兩種語言一起寫。使用者的內容與檔案格式不翻譯。
- **改樣式**：改那一區的 `.css`。顏色一律用 `base.css` 開頭的變數。
- **改投影片的樣子**：`slide.css` 同時影響畫面與所有匯出，改完要用真的 PowerPoint 開一次。

## 檢查

```sh
pnpm install
pnpm exec tsc --noEmit && pnpm exec vitest run   # 前端
cargo test -p can-content-core                     # 核心
cargo check -p can-content                         # 桌面命令
cargo test -p can-content                          # 流進圓裡的曲線、Word 原檔從匯入到存回
cargo test -p can-word-original                  # Word 原檔的檔案邏輯
pnpm feel                                        # 手感：在 WebKit 裡操作一遍，量每格與反應；pnpm feel trip 只跑一組
pnpm tauri build                                 # 打包，產物在 target/release/bundle/macos
```

App 會自動保存，試用前先把示範專案複製出去：`cp -R examples/demo /tmp/can-demo`，再用 `--args /tmp/can-demo` 打開。Daily 在 `~/Documents/CAN CONTENT/Daily`，是使用者真的內容；測試時換一個 `HOME`，不要碰它。換 `HOME` 隔不開視窗自己記的「上次那一份」：測完要用 `--args <使用者原本那一份>` 開一次，再把 `recent.json` 裡的測試文件拿掉，否則使用者下次打開會看到測試文件。

## 不能破的規矩

- 打進去的字絕不能不見。Daily 的每次寫入先拿 `writing()`，再用 `wrote()` 告訴其他視窗。
- `_word/` 是使用者匯入的 Word 原檔，只有「Word 原檔」插件會放進去，任何地方都不改、不刪。
- `main.md` 是純 Markdown，不注入任何標記，也不從投影片反寫。不自動刪 `_assets/`。
- 沒有資料庫。除了使用者自己打開的 Agent 與網頁插件，還有 Daily 取拖進來的網路圖片，App 完全離線；匯入後的整理只給段落的排法，字一個都不能變（`tidy.rs` 逐字比對）。只有使用者開口要改、看過改了哪裡、按了「換進去」，才會改字，而且只改選取的那一段：先留底、寫完整才換、⌘Z 一次收回。問問題一律不動正文；分不清是問還是改，就當成問。金鑰只進系統的鑰匙圈，不進檔案、不回到介面。
- 正文永遠在左、永遠可編輯；開關右欄時，正在寫的那一行不動。
- 介面不用分割線、圖例、說明句，連接永遠是實色。文字有繁體中文與英文兩種，直接寫在畫面裡的字測試會擋下來。
- 關掉或縮小視窗是收成 Daily，不是結束，也不進 Dock。畫面出錯時也一樣：主視窗的關閉一律由 `main.rs` 擋下。
- 段落的編號（`blocks` 的序號）只在同一次分析裡有效。存在 state 裡的，用之前先確認還在範圍內。
- 動畫裡真的視窗要等替身上了螢幕才藏、替身要等真的視窗畫好才收。畫面只用網頁自己的快照，不擷取螢幕，不然系統會跳出錄製權限。
- 手感的數字在 `README.md`「手感的標準」。
- 沒有被要求就不要推送。

## 本機依賴與快取位置

- **工作區總索引**：見上層 [../AGENTS.md](../AGENTS.md)。
- **Rust 快取**：`target/`（含 `.metadata_never_index`，勿刪或執行 `cargo clean`）。全域已透過 `~/.cargo/config.toml` 啟用 `sccache`（`~/Library/Caches/Mozilla.sccache`，上限 `20 GiB`）與 `[profile.dev]`（`debug = "line-tables-only"`、第三方依賴 `debug = false`）；在沙盒內若 `sccache` 報權限錯誤，改用 `RUSTC_WRAPPER="" cargo ...`。
- **Cargo registry**：`~/.cargo/registry`。
- **前端套件**：使用 `pnpm`，共用全域商店 `~/Library/pnpm/store`（本機為 `node_modules/`）。
- **跨倉庫依賴**：無，本專案可獨立建置。
- **安裝紀律**：安裝至 `/Applications/CAN CONTENT.app` 後移除 `target/release/bundle/macos/CAN CONTENT.app` 暫存副本，避免 Spotlight 顯示重複版本。

## 發版與版本譜系（GitHub Releases）

- **保留歷代迭代**：發新版本時只新增 Release 並更新 `Latest`，不刪除先前世代的 Release 與產物。
- **既有遠端譜系**（`canhe0305/CAN-CONTENT`）：
  - `v0.2.0`（`CAN CONTENT 0.2.0`，`Latest`）：修好選著好幾段刪除會閃退、換文件時丟字；加上看得見的版本、正文裡的 AI、內置瀏覽器。四平台，產物種類同 `v0.1.1`。
  - `v0.1.1`（`CAN CONTENT 0.1.1`，`b78f9b2`）：首個四平台同源出版，含 macOS arm64（`.dmg`、`.zip`，ad-hoc 簽名）、Windows x64 MSVC（NSIS `.exe`、`.msi`）、Linux x64 / arm64（`.deb`、`.AppImage`、`.rpm`）與四份 `SHA256SUMS-*.txt`；識別碼統一為 `app.can.content`。
  - `v0.1.0`（`CAN CONTENT 0.1.0`，`d10d5e2`）：macOS arm64 `.dmg`、`.zip` 與 `SHA256SUMS.txt`（ad-hoc 簽名，舊識別碼世代）。
  - `v0.0.2`（`CAN CONTENT 0.0.2`，`6a09fa5`，原 `0.3.60` 歷史建置）：macOS App、macOS CLI、Linux x64 / arm64 CLI 與 `SHA256SUMS.txt`。
  - `v0.0.1`（`CAN WORD 0.0.1`，`0c0c737`）：舊版 `CAN WORD` macOS `.dmg`、`.zip` 與 `SHA256SUMS.txt`。
- **先試再公開**：Windows 與 Linux 在本機編不了。先把分支推上去，用 `gh workflow run release.yml --ref <分支>` 試編，三個都過了才合併、打 `v*` 標籤；標籤會自動編好並放進草稿，補上 macOS 的檔案與說明再公開。
- **發版清理**：用 `pnpm tauri build` 產出安裝包並上傳後，同樣移除 `target/release/bundle/macos/CAN CONTENT.app` 暫存副本；沒有被要求就不要推送本機提交。
