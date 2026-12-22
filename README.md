# CAN-INPUT

本地離線的寫作桌面 App。正文是資料夾裡一份純淨的 `main.md`，任何編輯器都能同時打開。

## 現況

已完成：

- 正文：讀寫與自動保存、外部修改熱重載、衝突處理、版本快照與還原。Markdown 標記只在畫面上隱藏，游標移入才現原文
- 投影片：pick / distill / standalone 三種卡片、五套布局、L→M→S 有界字號與溢出告警、原文漂移提示、50 步撤銷、放映
- 匯出：正文 PDF / Word / 網頁，投影片 PowerPoint / PDF / 可放映網頁。只能存到專案資料夾之外
- 匯入：Word / PDF 併入正文，PowerPoint 轉成投影片並自動連到重合的正文；跨檔去重，相似段落由用戶決定去留，整批可反悔
- 設置：資產體檢（移到系統垃圾桶）、壓縮版本歷史、由投影片產生正文草稿

尚未開始：Excalidraw、講者檢視。

## 開發

```sh
pnpm install
pnpm tauri dev      # 開發
pnpm test           # 前端與核心測試
pnpm tauri build    # 產物在 target/release/bundle
```

也可以帶資料夾路徑啟動：`can-input /path/to/project`。

## 結構

- `crates/core`：全部檔案邏輯，不依賴 Tauri。`blocks` 塊索引與哈希、`history` 快照、`project` 讀寫與回滾、`watch` 監聽、`docx` 產生 Word、`office` 讀取 Word / PowerPoint、`merge` 匯入去重、`audit` 資產體檢、`align` 逐段對齊兩個版本
- `src-tauri`：薄命令層；`print.rs` 用系統 WebView 把 HTML 印成 PDF
- `src`：介面。`session.ts` 保存與衝突，`editor.ts` / `live.ts` 編輯器與即時預覽，`deck.ts` 投影片資料，`slide.ts` / `slide.css` 固定畫布，`export.ts` 匯出（與畫面共用同一套 HTML）

## 與白皮書不同之處

- 防回環不用 2 秒 TTL 登記表，改為比對「介面已知的磁碟哈希」。TTL 會漏掉外部在 2 秒內改回舊內容的情況。
- 還原前若有未入快照的內容，會先自動存一筆（trigger 為 `before_rollback`）。
- 中文字之間的折行不計入哈希，重新折行不會誤報。
- 漂移比對看全文相似度，位置只作輔助。原案只看原位置，刪掉一段後會把下一段誤報成「已更新」。
- 一拆二先於單塊判定，否則對半拆開的段落會被當成「已更新」，採用後丟掉一半。
- 所有綁定來源的卡片都存原文 `snapshot`，只有哈希無法計算相似度。
- PDF 不內建 Typst，改由同一份 HTML 交給系統 WebView 列印，因此投影片 PDF 不需要第二套版面引擎。目前只支援 macOS，其他平台會提示改用網頁匯出。
- PowerPoint 檔在 PptxGenJS 產生後會再修正結構（`export.ts` 的 `repair`），否則 PowerPoint 會要求修復檔案。
- 讀取 Office 用 `roxmltree` 而不是 `quick-xml`：檔案不大，直接查樹比串流解析簡單得多。
- 去重只在不同檔案之間進行；同一份檔案內的重複視為作者原意。少於 12 字的段落要連前後文都相同才算重複。
- 版本歷史、匯入相似段落、投影片原文改動都用同一套左右對照：以段落為單位配對，搬動過的也對得上。
- 正文裡的圖片是一個整體，點擊選取、刪除鍵整張移除，不再現出 Markdown 原文。
- 匯入一律接在既有 `main.md` 之後，不會改寫既有段落。
- 資產清理是移到系統垃圾桶，不直接刪除；目前只支援 macOS。
- 「壓縮舊差異為新基線」會保留最近 20 個快照，更舊的移除，執行前需確認。
