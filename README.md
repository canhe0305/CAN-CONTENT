# CAN-INPUT

本地離線的寫作桌面 App。正文是資料夾裡一份純淨的 `main.md`，任何編輯器都能同時打開。

## 現況

第 1 步已完成：讀寫與自動保存、外部修改熱重載、衝突處理、字數與閱讀時長、版本快照與還原。
尚未開始：投影片、匯出、匯入、Excalidraw。

## 開發

```sh
pnpm install
pnpm tauri dev      # 開發
pnpm test           # 核心測試
pnpm tauri build    # 產物在 target/release/bundle
```

也可以帶資料夾路徑啟動：`can-input /path/to/project`。

## 結構

- `crates/core`：全部檔案邏輯，不依賴 Tauri。`blocks` 塊索引與哈希、`history` 快照、`project` 讀寫與回滾、`watch` 監聽
- `src-tauri`：薄命令層
- `src`：介面。`session.ts` 管保存與衝突，`editor.ts` 是 CodeMirror

## 與白皮書不同之處

- 防回環不用 2 秒 TTL 登記表，改為比對「介面已知的磁碟哈希」。TTL 會漏掉外部在 2 秒內改回舊內容的情況。
- 還原前若有未入快照的內容，會先自動存一筆（trigger 為 `before_rollback`）。
- 中文字之間的折行不計入哈希，重新折行不會誤報。
- 漂移比對必須看全文相似度，不能只看原位置；綁定來源的卡片一律保存原文 `snapshot`（第 2 步實作）。
- v1.0 不做投影片 PDF，避免維護第二套版面引擎。
