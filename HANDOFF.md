# 交接

更新於 2026-12-24。寫給接手的 agent；你看不到先前的對話，需要知道的都在這個資料夾裡。

## 2026-12-24 · GitHub Releases 三代版本歸檔

- 已於遠端 `canhe0305/CAN-CONTENT` 補齊並公開三代歷史 Releases（全程維持本機工作區與已安裝 App 不動）：
  - **`v0.1.0`（`CAN CONTENT 0.1.0`，`Latest`）**：由 `origin/main`（`d10d5e2`）編譯並以 ad-hoc 簽名封裝 `CAN-CONTENT-0.1.0-macos-arm64.dmg`、`CAN-CONTENT-0.1.0-macos-arm64.zip` 與 `SHA256SUMS.txt`；`target/release/bundle/macos/CAN CONTENT.app` 暫存副本已依紀律移除。
  - **`v0.0.2`（`CAN CONTENT 0.0.2`）**：掛於上一代建置提交 `6a09fa5`，由 GitHub Actions run `49954630777` 補發 `CAN-CONTENT-0.3.60-macOS-arm64.zip`、`canword-0.3.60-macos-arm64.tar.gz`、`canword-0.3.60-linux-x64.tar.gz`、`canword-0.3.60-linux-arm64.tar.gz` 與 `SHA256SUMS.txt`。
  - **`v0.0.1`（`CAN WORD 0.0.1`）**：將原先因主線切換而失落 tag 的草稿恢復公開（遠端掛於 `0c0c737`），保留原有三個舊版檔案。
- 本機 `main` 的文件快照提交未推送至遠端；遠端 `v0.0.1`、`v0.0.2`、`v0.1.0` 標籤僅存在於 GitHub，未拉回本機。

## 2026-12-23 · 本機收口（圖示統一、正式安裝與快取治理）

- 工作區位於 `~/Developer/GitHub/CAN SERIES/CAN-CONTENT`；總索引見 [../AGENTS.md](../AGENTS.md)。
- 圖示已統一至 `CAN PDF` 風格冷白灰漸層（`#FCFCFD` → `#E3E7EC`）、macOS `824×824` 圓角矩形（`r=185`）與外陰影；原 `src-tauri/icons/source.png` 未改動。先前安裝版本為 `0.1.0`（舊識別碼已更名為 `app.can.content`），並已移除 `target/release/bundle/macos/CAN CONTENT.app` 暫存副本。
- 全域已啟用 `sccache 0.20.1`（`~/Library/Caches/Mozilla.sccache`，上限 `20 GiB` LRU）與 `~/.cargo/config.toml`（`debug = "line-tables-only"`、第三方依賴 `debug = false`）；沙盒內若 `sccache` 報 `Operation not permitted`，改用 `RUSTC_WRAPPER="" cargo ...`。本專案 `target/` 已放入 `.metadata_never_index`。
- `target/debug`（8.3 GB）目前仍為啟用瘦身規則前留下的舊全量 debug 快取，未強制清除（已安裝 App 使用 `release`）；後續新建置會依新規則縮小。

| 先讀 | 內容 |
|---|---|
| `AGENTS.md` | 檔案在哪裡、怎麼分工、不能破的規矩、怎麼檢查 |
| `docs/PRINCIPLES.md` | 使用者定下的設計原則 |
| `README.md` | 產品怎麼運作、為什麼這樣做、手感的數字 |
| `docs/WHITEPAPER.md` | 原始需求 |

## 名字

這個軟件叫 **CAN CONTENT**，取代以前同名的專案（已不用，不必去找）。程式套件、Rust crate、`Cargo.toml`、`package.json`、Tauri identifier（`app.can.content`）、鑰匙圈服務名稱（`app.can.content.agent`）、暫存前綴與文件已全部統一為 `can-content` / `app.can.content`。文件在 `~/Documents/CAN CONTENT`。

## 進度

| 步驟 | 狀態 |
|---|---|
| 1 骨架：讀寫、熱重載、衝突、版本 | 完成 |
| 2 投影片：來源連接、五套布局、放映 | 完成 |
| 3 匯出：正文 PDF / Word / 網頁，投影片 PowerPoint / PDF / 網頁 | 完成 |
| 4 匯入：.docx / .pptx / .pdf，資產體檢 | 完成 |
| 5 Excalidraw、跨平台打包 | 未開始 |

白皮書之外，後來加上的都已完成：Daily（右欄、小紙、⌥D）、螢幕邊的圓、關掉與縮小時視窗流進圓裡、首頁與正文之間的過場、中英文介面、Agent 插件、Word 原檔插件。

遠端是公開的 `canhe0305/CAN-CONTENT`，分支 `main`。沒有被要求就不要推送；提交一律用 GitHub 的 noreply 信箱。

## 接手第一件事

```sh
git status && git log --oneline -10
pnpm install
pnpm test && pnpm feel
```

`pnpm feel` 需要 WebKit 測試瀏覽器，沒有時它會告訴你怎麼裝。示範專案 `examples/demo` 刻意包含壞連結、溢出頁、表格、巢狀列表；匯出時提示「1 個內部連結找不到」是預期結果。

## 資料夾以外的東西

搬動這個資料夾不會影響它們，也不會帶走它們。

- `~/Documents/CAN CONTENT/`：使用者真的文件，Daily 也在裡面。測試時換一個 `HOME`，不要碰。
- `~/Library/Application Support/app.can.content/`：記得哪些資料夾與最近的文件。
- `~/Library/WebKit/app.can.content/`：介面偏好（語言、圓的位置、插件開關）。
- 鑰匙圈的 `app.can.content.agent`：Agent 插件的金鑰。
- `~/.claude/projects/<路徑換成 - >/memory/`：Claude Code 對這個資料夾的記憶，跟著路徑走，所以搬家要另外抄。

## 換位置

```sh
pnpm move "/Volumes/新的磁碟/放專案的資料夾"
```

會把整個專案（含完整的 git 歷史）抄過去、重新安裝、在新位置跑完檢查，最後說接下來開哪裡。原來的資料夾一個字都不動，確認沒問題再自己刪。`target/`（可到十幾 GB）與 `node_modules/` 不帶，它們會重新產生，而且裡面記著舊路徑。

- 外接磁碟要用 APFS。exFAT、FAT 沒有執行權限，套件與打包會壞。
- 使用者平常打開的是 `/Applications/CAN CONTENT.app`，搬資料夾不影響它。換新版：打包、從選單「完全結束」、用新的蓋過去再打開。只有本機簽名，每次換版 macOS 都可能再問一次能不能讀「文件」，要請使用者按「允許」。
- 開著 agent 的工作樹時不能搬，先合併或收掉。
- 資料夾改名或搬走後，`crates/core/tests/language.rs` 會因為舊的編譯結果還記著舊路徑而失敗。先 `cargo clean -p can-content-core` 再跑測試。

## 已驗證

- 自動測試與手感測試全過；怎麼跑見 `AGENTS.md`「檢查」。
- 在打包後的 App：熱重載、自動保存、快照與還原、五套布局、放映、混合匯入、體檢與移到垃圾桶。
- 六種匯出都成功，匯出前後專案檔案的雜湊一致；PowerPoint 與 Word 開過，沒有要求修復。
- 圓與紙開關逐格錄影，每一格連續；視窗流進圓裡約每格 16.7 毫秒。
- Agent 插件：模型的回覆亂掉三千次，字一個都沒少；鑰匙圈能存能讀；Gemini、OpenAI、DeepSeek 對假金鑰都回「金鑰不正確」。

## 尚未驗證

- **Agent 插件沒有用真的金鑰與模型跑過**，整理得好不好還不知道。要下載模型得先得到同意。
- **Word 原檔插件**：沒有在打包後的 App 裡操作過，存回去的檔案也還沒用真的 Word 開過。樣本見 `AGENTS.md` 的 `examples/sample.rs`。
- 圓靠在左邊、小紙往上開：網頁測試過了，沒有在真的 App 錄過。
- 縮小時從按下到看見動，錄影時約 110–130 毫秒，標準是 100。
- 實體鍵 ⌘M、第二個螢幕、系統的「減少動態效果」、快照失敗時直接切換。
- 兩個視窗同時打字；圓上按右鍵。
- 真人用 Office 做的複雜檔案、掃描版與加密 PDF。
- 衝突列的按鈕、壓縮舊版本、由投影片產生正文草稿：只有自動測試。
- 跨平台（Windows / Linux）：已拆分 `tauri.macos.conf.json`、`tauri.windows.conf.json`、`tauri.linux.conf.json`，補齊 PDF 匯出（WebView2 / WebKitGTK）、資源回收桶／垃圾桶、憑證管理員／`secret-tool`、系統匣與選單、`Ctrl+,` 設置快捷鍵、剪貼簿圖片讀取、HTTPS 圖片下載及 `.github/workflows/release.yml` 建置流程；實機表現仍待在 Windows 與 Linux 桌面環境驗證。

## 已知限制

- macOS 打包目前為 Apple 晶片 ad-hoc 簽名，傳給別人時第一次打開可能被系統擋下。
- 「視窗流進圓裡」的動畫與「視窗當洞縮放」僅實作於 macOS；Windows 與 Linux 退回直接開合視窗，並由系統匣喚回。
- Linux 的金鑰儲存依賴 `secret-tool`（`libsecret-tools`），移到垃圾桶依賴 `gio` 或 `trash-cli`。
- 溢出的投影片在 PDF 會被裁切（App 內有告警）；沒有講者檢視。
- PDF 的表格會拆成一行一段，公式會錯亂；圖表、SmartArt、EMF/WMF 不匯入，會提示數量。
- 圖片的說明文字與大小不能在畫面上改；投影片的字號顏色是整塊一起。

## 踩過的坑

**視窗與網頁元件（macOS）**

- 圓和紙是同一個視窗：網頁固定在螢幕上不動，視窗只是一個會變大變小的洞（`place.rs` 的 `frame_over`）。網頁跟著視窗縮放就會跳。
- 視窗帶著隱形的標題列。沒設 `setTitlebarAppearsTransparent` 時，伸出視窗上緣的網頁會被整頁往下推，圓就不見了；座標看起來全對，只有拍畫面才看得出來。
- 用捲得動的 `overflow: hidden` 藏東西，游標會把它捲走，字就從上面飛進來。要用 `overflow: clip`。
- WebKit 的儲存以 bundle id 區分，不看 `HOME`。測試版要換一個全新的 identifier，否則會讀到、寫到使用者的偏好。
- 視窗藏著時 WebKit 不畫，動畫也不跑。真的視窗要等替身上了螢幕才藏。
- 錄螢幕只能拍指定程式自己的視窗（`tools/film/film.swift`），不要拍整個區域，會拍到使用者的東西。
- `patches/` 修了 `@codemirror/view` 的一個無限迴圈（文件最後是看不見的區塊時，在畫面外打字會整個卡死）；升級前先看上游修了沒有。

**匯出與匯入**

- 格式檢查器零錯誤不代表 PowerPoint 能開。PptxGenJS 讓備註母版與投影片母版共用主題檔，要靠 `export.ts` 的 `repair` 修正。
- 不要用 docx-rs，它的元素順序不合規範；`docx.rs` 直接寫 OOXML。
- WebKit 列印不理會 `break-after: avoid`，也不認得非 ASCII 錨點，所以有 `.keep` 與 `h0`、`h1`。
- PPTX 座標是從排好版的畫面量出來的，改 `slide.css` 會同時影響畫面與所有匯出。
- 監聽回環靠「介面已知的磁碟雜湊」判斷，不要改回時間登記表。

**介面與桌面之間**

- 有一次命令超過 60 秒沒回（例如系統在問能不能讀文件資料夾），Tauri 就改走另一條路直到關掉 App：檔案內容兩個方向都變成一串數字。收檔案的命令一律用 `bytes::of`，送回檔案的在 `api.ts` 用 `whole`。

**Agent 插件**

- 有些網路要靠系統代理才連得出去。`agent.rs` 先走系統代理再直連；本機與同一個網路裡的不走代理。
- 不要替使用者去探他本機或區域網路上的服務，要不要連由他自己按。
- 模型只回指令（合併、切開、標題、清單），由 `tidy.rs` 動手並逐字比對，對不上的那一項就丟掉。

**測試**

- `agent`、`quick`、`perf` 這幾組量的是時間，要單獨跑；和其他組擠在一起會誤報。`run.mjs` 已經分開。
- macOS 的檔名不分大小寫，`Agent.tsx` 與 `agent.ts` 會撞在一起。
- 結束使用者正在用的 App 只能從選單「完全結束」，它會先存檔。

## 還沒決定

- 「開啟資料夾」與「匯入」要不要合成一個「打開」：使用者說過分不清，提議過，還沒得到回答，不要先做。
- 開機時自動啟動、Intel 版與簽章。

## 下一步：第 5 步

規格在白皮書 3.3「Excalidraw 矢量畫板」與 Module 3、4。使用者說開始才動手。

1. Excalidraw 浮層，需要時才載入。存成 `_assets/diagram-<id8>.svg`，內嵌場景，檔名終身不變，原子覆寫。
2. 正文裡建立時在游標處插入相對路徑；投影片裡建立時寫進該頁 `media`，不動 `main.md`。
3. 兩邊都能雙擊編輯，存檔後 250 毫秒內同步（圖片換網址在 `src/app/assets.ts`）。
4. 圖中的字要能離線顯示，並確認匯出的 PDF、PowerPoint 也正確。
5. Windows 打包，與 macOS 簽章。
