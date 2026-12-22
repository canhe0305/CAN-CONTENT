# CAN-INPUT 交接

更新於 2026-12-22。寫給接手的 agent（Gemini 或其他）；你看不到先前的對話，需要知道的都在這裡。

- 產品是什麼、目錄結構、與白皮書的差異：`README.md`
- 原始需求：`docs/WHITEPAPER.md`（當時叫 CAN CONTENT，使用者後來定名 CAN-INPUT）

## 進度

| 步驟 | 狀態 |
|---|---|
| 1 骨架：讀寫、熱重載、衝突、版本歷史 | 完成 |
| 2 投影片：三種卡片、五套布局、漂移提示、放映 | 完成 |
| 3 匯出：正文 PDF / Word / 網頁，投影片 PowerPoint / PDF / 網頁 | 完成 |
| 4 匯入（.docx / .pptx / .pdf）、X-Ray 向導、資產體檢 | 未開始 |
| 5 Excalidraw、跨平台打包 | 未開始 |

全部在本機 `main` 分支，沒有設定遠端，也沒有推送過。

## 跑起來

需要 Rust、Node、pnpm。已在 macOS（Darwin 25）、Rust 1.96 上驗證。

```sh
pnpm install
pnpm exec tsc                       # 型別檢查
pnpm exec vitest run                # 14 項
cargo test -p can-input-core        # 23 項
pnpm tauri build                    # target/release/bundle/macos/CAN-INPUT.app

# 示範專案請先複製出去再開，App 會自動保存
cp -R examples/demo /tmp/can-demo
open -n target/release/bundle/macos/CAN-INPUT.app --args /tmp/can-demo
```

示範專案刻意包含壞連結、溢出頁、表格、巢狀列表、圖片。匯出時提示「1 個內部連結找不到」是預期結果。

## 已驗證

- 自動測試 37 項全過，正式版 4.6 MB。
- 真機：熱重載、自動保存、快照與還原、漂移處理、五套布局、溢出、鍵盤放映。
- 六種匯出都產生成功，匯出前後專案檔案的雜湊一致。PPTX 用 PowerPoint、DOCX 用 Word 開過，沒有修復提示；可放映網頁用 Chrome 測過鍵盤翻頁。

## 尚未驗證

- 衝突列的按鈕只有自動測試，沒在真機點過。
- 點擊前進放映、拖曳排序卡片、貼上圖片、「選擇圖片」按鈕。
- 匯出選單只實際走過正文 PDF 的儲存對話框，其他五種是用程式觸發同一套流程測的。
- Windows / Linux 完全沒跑過。

## 已知限制

- PDF 匯出只支援 macOS（`src-tauri/src/print.rs`），其他平台回傳錯誤並建議改用網頁。
- 溢出的投影片在 PDF 會被裁切；App 內有告警。
- 沒有講者檢視，投影片只有白色主題。
- 正文檢視的列表符號、表格等即時預覽在游標移入時會顯示原始 Markdown，這是設計。

## 踩過的坑

- **格式檢查器零錯誤不代表 PowerPoint 能開。** PptxGenJS 讓備註母版與投影片母版共用主題檔，檢查器查不出來，PowerPoint 卻要求修復。修正在 `src/export.ts` 的 `repair`，測試在 `tests/pptx.test.ts`。改動匯出後要用真的 Office 開一次。
- **不要用 docx-rs。** 它輸出的元素順序不合規範，因此 `crates/core/src/docx.rs` 直接寫 OOXML。
- **WebKit 列印**不理會 `break-after: avoid`，也不認得非 ASCII 錨點。所以列印版把標題與下一塊包在 `.keep`，並改用 `h0`、`h1` 當錨點。
- **PPTX 座標**是從排好版的 DOM 量出來的，不是另外計算。改 `slide.css` 會同時影響畫面與所有匯出。
- **監聽回環**靠「介面已知的磁碟雜湊」判斷，不要改回 TTL 登記表。

## 使用者定下的原則

- 第一性原理、快、乾淨。不加沒要求的功能。
- 發現缺口就直接修，不要只列出來。
- 編輯器裡 Markdown 標記要隱藏。
- 介面與回覆用繁體中文。
- 不改動隔壁的 `CAN-CONTENT` 倉庫。
- 白皮書第 6 節的紅線仍然有效，特別是：不往 `main.md` 注入任何標記、不從投影片反寫正文、不自動刪除 `_assets/`、不接 LLM、不用資料庫。
- 匯出只能寫到專案資料夾之外。

## 下一步：第 4 步

規格在白皮書 3.1 與 Module 2。建議順序：

1. 評估 `../CAN-CONTENT/can-word-m0-m1/crates/ooxml`（已有 DOCX / PPTX 解析）能否複製過來用。只讀取，不改原倉庫。`zip` 已是核心的依賴。
2. `.docx` → `main.md`，圖片走 `crates/core/src/assets.rs` 既有的雜湊去重。
3. `.pptx` → `slides.json` 草稿（`origin: "imported_pptx"`），保留順序、圖片、備註；與正文重合的段落自動掛 `source`，相似度可沿用 `drift.rs`。
4. `.pdf` 用 PDF.js，失真警告只顯示在介面。
5. 三級去重、X-Ray 向導、項目設置裡的資產體檢。

驗收：資料夾放入內容重複的 `paper.docx`、`talk.pptx`、`ref.pdf`，產出乾淨的 `main.md`、`slides.json` 草稿與去重後的 `_assets/`。
