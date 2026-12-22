# CAN-INPUT

本地離線的寫作桌面 App。正文是資料夾裡一份純淨的 `main.md`，任何編輯器都能同時打開。

## 現況

已完成：

- 正文：讀寫與自動保存、外部修改熱重載、衝突處理、版本快照與還原。Markdown 標記只在畫面上隱藏，游標移入才現原文
- 投影片：pick / distill / standalone 三種卡片、五套布局、L→M→S 有界字號與溢出告警、原文漂移提示、50 步撤銷、放映

尚未開始：匯出、匯入與資產體檢、Excalidraw、講者檢視。

## 開發

```sh
pnpm install
pnpm tauri dev      # 開發
pnpm test           # 前端與核心測試
pnpm tauri build    # 產物在 target/release/bundle
```

也可以帶資料夾路徑啟動：`can-input /path/to/project`。

## 結構

- `crates/core`：全部檔案邏輯，不依賴 Tauri。`blocks` 塊索引與哈希、`history` 快照、`project` 讀寫與回滾、`watch` 監聽
- `src-tauri`：薄命令層
- `src`：介面。`session.ts` 保存與衝突，`editor.ts` / `live.ts` 編輯器與即時預覽，`deck.ts` 投影片資料，`slide.ts` / `slide.css` 固定畫布（日後匯出共用）

## 與白皮書不同之處

- 防回環不用 2 秒 TTL 登記表，改為比對「介面已知的磁碟哈希」。TTL 會漏掉外部在 2 秒內改回舊內容的情況。
- 還原前若有未入快照的內容，會先自動存一筆（trigger 為 `before_rollback`）。
- 中文字之間的折行不計入哈希，重新折行不會誤報。
- 漂移比對看全文相似度，位置只作輔助。原案只看原位置，刪掉一段後會把下一段誤報成「已更新」。
- 一拆二先於單塊判定，否則對半拆開的段落會被當成「已更新」，採用後丟掉一半。
- 所有綁定來源的卡片都存原文 `snapshot`，只有哈希無法計算相似度。
- v1.0 不做投影片 PDF，避免維護第二套版面引擎。
