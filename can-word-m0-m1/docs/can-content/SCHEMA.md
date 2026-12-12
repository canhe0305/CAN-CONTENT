# CAN CONTENT M0 存儲格式

權威資料位於工作目錄的 `content.sqlite` 及 SQLite 活動交易使用的 WAL。格式由 [DDL](../../crates/content/src/schema.sql) 和 `PRAGMA user_version=1` 定義，`PRAGMA application_id=0x43435431` 用於辨認工作空間。UUID 為 16 個原生位元組，雜湊為 32 個原生位元組，命令列以 UUID 或十六進位格式輸出。

| 表 | 內容 |
| --- | --- |
| `workspace` | 單一工作空間 UUID 和固定的分段大小 |
| `blobs` | BLAKE3 `derive_key("can.content blob UTF-8 v1", bytes)`、原始位元組、長度、`utf8/v1`；最長 65,536 bytes |
| `nodes` | BLAKE3 `derive_key("can.content node v1", encoding)` 與節點編碼 |
| `revisions` | 單調插入序號、版本 UUID、可空父版本 UUID、根雜湊 |
| `branches` | 名稱和可更新的當前版本 UUID |
| `checkpoints` | 名稱和固定版本 UUID |
| `pinned_references` | 名稱、來源版本 UUID、出現 UUID、左閉右開的 UTF-8 位元組區間 |

節點編碼由 4 bytes ASCII `CCT1`、16 bytes 出現 UUID 及 0 個或多個 40-byte span 組成。每個 span 依序為 32 bytes blob 雜湊、4 bytes 起點、4 bytes 非零長度，整數採小端序。空文檔有根且 span 數量為 0。個別 span 必須位於 blob 內的合法 UTF-8 邊界。拼接後的文本才是字素範圍的判定上下文，因此可選取跨越多個 span 的完整字素。原始 CRLF、組合字及所有其他 UTF-8 位元組照原樣存放。

SQLite 外鍵連結版本、根、分支、checkpoint 和引用。向量內的 blob 連結由編解碼器與 `verify` 校驗。不可變資料表拒絕 UPDATE。M0 只有分支頭提供更新路徑，各版本和引用持續保留。讀取校驗讀到的 blob 與根雜湊；`verify` 執行 SQLite integrity/foreign-key checks，全量校驗物件，檢查祖先、出現身份和固定範圍。

## CLI 回應

成功回應的 JSON 包含 `schemaVersion: 1`、`operation`、`status: "ok"` 及 `data`。錯誤為 `status: "error"` 與 `error.code`、`error.message`。固定引用輸出名稱、選區（workspace/revision/occurrence/start/end）及選區文字。命令列 `diff` 輸出一個以完整字素為邊界的連續替換，相同文字時 `patch` 為 `null`。

| 退出碼 | 含義 |
| --- | --- |
| 0 | 成功 |
| 1 | I/O 或存儲異常，包含 `disk_full` |
| 2 | 無效輸入、範圍、路徑或未知名稱 |
| 3 | 分支版本衝突 |
| 4 | 權限拒絕 |
| 5 | 操作或 schema 未支援 |
| 6 | 檢測到的資料損壞 |
| 7 | 工作空間忙碌 |

這是 M0 本地格式。交換規範、備份還原和跨版本遷移留待後續階段驗收。
