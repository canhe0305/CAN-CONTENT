# CAN CONTENT M0 驗收

基線 `3c60cc209dd1c8d3c7fb875c54fd8f35cf4a77a2`。本機 macOS 26.3.1 (a)、Apple M5、24 GiB RAM、Rust/Cargo 1.96.0、Swift 6.2.4。操作使用合成文件與工作副本。

| 白皮書檢查 | 結果 | 覆蓋範圍 |
| --- | --- | --- |
| T01 隨機編輯 | 通過 | 10,000 次插入、刪除和替換，每一步和獨立 Rust String 模型逐位元組相符 |
| T02 Unicode | 通過 | 中英、CRLF、組合重音、ZWJ、膚色、旗幟、阿拉伯文字、跨片段字素、UTF-8/UTF-16 雙向映射及非法選區拒絕 |
| T03 歷史和分支 | 通過 | 重開後逐一比對 1,011 個版本，含 1,000 次主分支修改和 10 個派生分支的修改；驗證共用 blob 和分支隔離 |
| T04 引用 | 部分通過 | 固定引用持久化，來源變動後仍解析舊文字。獨立匯入身份隔離與 blob 去重通過。跟隨引用、嵌入循環、選區獨立拷貝未實作及未測 |
| T05 錨點移動與外部來源 | 未執行 | 屬於後續選區追蹤與來源索引 |
| T06 故障 | M0 子集通過 | 在 blob、節點、版本、分支頭寫入後各注入 I/O 錯誤和突發子進程退出；提交後立即退出仍可重開。測到 WAL 未提交幀、SQLite `SQLITE_FULL`、重試、兩寫入者提交同一預期頭與過期版本衝突 |
| T07 搜尋索引和緩存 | 未執行 | M0 未建立搜尋索引 |
| T08 備份和還原 | 未執行 | 可攜交換和備份工具留待後續 |
| T09 形態映射、T10 PPTX | 未執行 | M0 只有文字節點 |
| T11 安全與損壞 | 部分通過 | M0 驗證偵測被改寫的 blob；原有 CAN WORD 自動測試繼續涵蓋其既有拒絕案例。完整安全矩陣未執行 |
| T12 既有功能 | 自動回歸通過 | 基線 49 項通過，分支 60 項通過，含 11 項新增測試；原生寫作煙霧測試通過。舊資料遷移與 Windows 原生回歸未執行 |

故障實驗使用程式退出、合成 I/O 錯誤與 SQLite 頁數上限。實體卷耗盡、斷電與平台檔案系統故障尚未實測。測試輸出的兩項 `ignored` 是舊版及 M0 的退出子程序入口，均由父測試調用。

## 構建證據

`cargo fmt --all -- --check`、`cargo clippy --workspace --locked --all-targets -- -D warnings`、`cargo test --workspace --locked`、`cargo build --release --workspace --locked` 和 `tools/resource_report.py` 為現有 CI 的本地對應檢查。基線與分支的 macOS Rust 檢查通過。Windows MSVC bundle 的 C 工具鏈在本機缺失，Windows 原生 CI 尚未運行。

`swift build -c release` 與 debug build 可用。在 debug AppKit 煙霧測試中，完成 TextKit 多行輸入、插入、dirty tracking、Markdown 重開和保字面 DOCX 匯出。煙霧測試輸出目錄必須是尚未建立的子路徑。

```sh
swift build --package-path apps/desktop
scratch=$(mktemp -d)
apps/desktop/.build/debug/CanWord --writing-smoke "$scratch/output"
```
