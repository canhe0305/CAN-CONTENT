# CAN CONTENT 存儲格式

## M0 基礎格式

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

## M1 SQLite schema v2

M1 保留 blob、node、revision、branch 與 checkpoint 編碼和 ID。[M1 DDL](../../crates/content/src/schema_m1.sql) 新增：

| 表 | 內容 |
| --- | --- |
| `branch_keys` | 穩定分支 UUID，改名時跟隨，刪除後保留身份 |
| `changes` | 父版本到子版本的位元組替換或移動 |
| `sources`、`origins` | 來源 UUID、原始摘要、初始 occurrence／revision、衍生選區 |
| `source_bindings` | 本機授權的外部路徑和檔案身份 |
| `links` | 固定、跟隨、外部引用與來源選區，涵蓋升級自 `pinned_references` 的引用 |
| `embeds` | 版本化插入點、順序、引用、解析結果及外部摘錄校驗 |
| `relations` | 具主詞、謂詞、受詞、證據及前版 UUID 的權威關係 |

全文索引 `search.sqlite` 是派生資料。可執行 `reindex` 重建，或在所有視窗關閉後清除這個獨立檔案。引用、來源和關係存於 `content.sqlite`。

## M2 SQLite schema v3

[M2 DDL](../../crates/content/src/schema_m2.sql) 延續 v2 的文字及引用格式。

| 表 | 內容 |
| --- | --- |
| `managed_documents` | 出現 UUID、匯入版本、來源格式、檔名及可選分頁提示 |
| `asset_versions` | 宣告版本具有完整的資源清單，包括空清單 |
| `revision_files` | 原件或資源的相對路徑、版本、檔案雜湊及長度 |
| `attachment_blobs` | 最長 64 KiB 的二進位片段，按 BLAKE3 鍵去重 |
| `file_chunks` | 每個檔案依順序連到二進位片段 |

原件固定於匯入版本。資源清單沿最近的祖先版本繼承，新的完整清單和文稿同交易提交。獨立複製會延用資源片段並建立新的出現身份。`verify` 檢查檔案及片段雜湊，並驗證原件、版本與清單的連結。`gc --dry-run` 把未被引用的二進位片段列入估算。`pack` 登錄 v3 的五張表。`restore` 仍可讀 v2 格式並建立 v3 工作空間。

## 可攜交換格式 `can.workspace/v1`

備份為 UTF-8 JSON Lines。首行 `type: "manifest"` 含 `workspace` 物件，其中有格式、SQLite schema 版本、workspace UUID、分段大小和外部來源 UUID 列表。後續 `type: "row"` 記錄包含 `table` 和 `fields`。欄位依各資料表明列的順序，值為 JSON 字串、整數、null 或 `{"hex":"…"}`，hex 為小寫。表清單、欄位與排序定義在 [portable.rs](../../crates/content/src/portable.rs)。結尾 `type: "end"` 含 `records` 和 `blake3`。摘要覆蓋首行及所有資料行的原始位元組（包括 LF）。各行限制 64 MiB。相同快照產生相同備份位元組。

還原使用預定義資料表和完整校驗，檢查外鍵、祖先、文字映射、選區和依賴。搜尋資料與本機外部存取路徑不進入備份，歷史已固定的外部摘錄則隨備份回復。

## M3.1 SQLite schema v4

[DDL](../../crates/content/src/schema_m3.sql) 新增 `mapped_objects(id, kind, link, writable)`。主鍵是 16-byte UUID。類別限定為 `text`、`cell`、`text-box`。多個物件可以指向同一筆 `links.id`。引用保留原來的工作空間、出現身份、分支身份與來源選區。物件不保存來源文字。校驗會拒絕對固定、外部或空選區的寫入授權。

v4 備份按物件 ID 排序，v2/v3 舊包仍可還原。舊格式不得帶入新表。首次開啟 v3 工作空間會建立 `m2-before-m3-*.sqlite`，v2 直接升級則留下 `m1-before-m2-*.sqlite`。舊 App 只能讀取對應舊版副本，不可用來開啟 v4。詳見 [ADR 004](ADR-004-object-mapping.md)。

## M3.2 SQLite schema v5

[DDL](../../crates/content/src/schema_m32.sql) 新增不可變布局表 form_layouts，主鍵為分支 UUID 及從 1 起連續的布局版本。revision 記錄儲存布局時的文字版本。items 為有序 JSON 陣列，每筆包含物件 ID、從零起始的頁碼及頁內座標 x、y。物件必須來自同分支，ID 不得重複。還原時校驗布局版本、物件、頁碼及座標。v2 至 v4 備份可還原至 v5，舊格式不接受新表。操作與回退見 [M3.2](M3.2.md)。
