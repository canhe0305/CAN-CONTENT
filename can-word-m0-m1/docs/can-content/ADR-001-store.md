# ADR-001 · 本地 SQLite 和不可變片段向量

日期 2026-12-12。狀態為採用於 M0。

## 決策

以新的 `can-content` crate 為 CAN CONTENT CLI 的權威存儲。CAN WORD 的 Markdown、OOXML、文件版本與 FFI 由原有路徑處理。兩者使用各自的工作空間。CAN CONTENT 的引用只解析內部文字；桌面接入須先決定文件導入與權威遷移策略。

M0 根是單一不可變文字節點，包含一個穩定的 `OccurrenceId` 及依序排列的 `Span`。每個 span 引用 UTF-8 blob 的位元組區間。匯入與每次替換的新增文字按 UTF-8 邊界分段，預設 16 KiB，並比較 4 和 64 KiB。相鄰且落在同一 blob 的連續 span 合併。讀取從版本根直接組合文字，無需重播歷史。更改一個版本會重寫片段向量，舊 blob 與相同的根可共享。

| 表示法 | M0 取捨 |
| --- | --- |
| 全文快照 | 為每一版本保存完整 UTF-8 位元組；以同樣的 SQLite WAL/FULL 條件建立儲存、提交及讀取對照 |
| 現有 CAN WORD Arc 區塊樹 | 區塊索引共享，修改時路徑複製並重建受影響區塊的字串；直接用原 crate 的 UTF-16 接口比較同一連續文字的內存操作 |
| 片段向量 | 編碼簡單，可逐版本校驗；局部改動共享 blob，但有成本隨片段數線性增加的根重寫和完整重讀 |
| 平衡 Piece Tree | 有機會讓跨版本結構共享局限於修改路徑；需另外定義平衡、節點編碼、切分、恢復與壓縮策略。M0 保留對照基礎 |

## 事務與身份

`BlobId` 是 BLAKE3 內容摘要，節點使用獨立雜湊域。獨立匯入產生新的出現身份，即使文字 blob 全部相同；同一出現身份沿編輯和分支延續。`RevisionId` 是 UUID，每次提交有獨立的版本行，內容相同時仍可保留不同歷史。單一父版本支援分支，共同祖先可由父指標查詢。M0 的固定引用保存來源版本、出現身份及位元組區間，獨立於可變的分支指標。

SQLite WAL 與 `synchronous=FULL` 承擔本地持久化。寫入以 `BEGIN IMMEDIATE` 序列化，先在事務內比較分支頭的 `expected_revision`，再保存新 blob、根、revision 與分支指標。過期時返回當前分支頭。失敗會回滾；已提交的狀態由重開測試驗證。CLI 分支操作只建立新的指標。初始化要求新目錄，後續開啟拒絕資料庫與已存在的 sidecar 符號連結。M0 以可信本機工作目錄為操作前提。

## 依賴

執行依賴為 `blake3` 1.8.9、`rusqlite` 0.43.0、`uuid` 1.29.3、workspace 已使用的 `serde` 和 `unicode-segmentation`。SQLite 透過 `libsqlite3-sys` 0.40.0 隨 CLI 編譯，SQLite 本體為 public domain，Rust 包裝為 MIT。BLAKE3 為 CC0-1.0 / Apache-2.0 with LLVM exception 雙授權，UUID 為 Apache-2.0 / MIT。鎖檔及 `tools/resource_report.py` 記錄整體依賴與 feature。Arc 樹只作測試對照。Swift 的 FFI crate 維持原依賴方向。

## 實測後的決策

[M0 驗收與實測](TEST-MATRIX.md) 記錄完整 SQLite 用量、延遲、峰值 RSS 和不同分段大小。片段向量留作後續持久化樹的正確性與性能對照。比較不同分段策略時須一起觀察結構元資料、交易寫入量和歷史讀取，資料去重比例無法單獨解釋成本。
