# CAN CONTENT M2 驗收

源碼 `fc47fc88e9f35ffbc7cbdf861026d2c92a9ab8bd`，App 0.3.0。實測環境為 Apple M5、24 GiB、macOS 26.3.1 (a)、Rust/Cargo 1.96.0、Swift 6.2.4。操作使用隔離的 App 資料目錄及合成文件。原 CAN WORD 的 main checkout 為 `3c60cc2`。

| 驗收 | 實測結果 |
| --- | --- |
| Rust 回歸 | 工作區 73 項通過。另有兩項既有的崩潰注入子程序入口標為 ignored，由父測試調用。格式、Clippy、release build 與依賴審計通過。 |
| 原生連續編輯 | 簽名 release App 的 AppKit 視窗實際輸入中英、組合字、Emoji 和 CRLF，選區由 Rust 校驗。從歷史分支、編輯隔離、固定／跟隨引用、來源、搜尋、備份還原通過。 |
| 原生分頁編輯 | Debug App 打開同一 Rust 版本的分頁投影。用 TextKit 插入正文與圖片並走 NSDocument 保存，檢查分支新版本、投影文件及原件。產出可解析的 PDF。 |
| 舊 DOCX | 直接匯入的未改動樣例與原包 SHA-256 完全一致。編輯版 XML 含新增正文及媒體，LibreOfficeDev 26.8.0 alpha 讀入後成功輸出 PDF。舊 CAN WORD 專案另測原包保留、局部文字回寫及拒絕新增區塊。 |
| 舊文檔與原界面 | 專案回退副本的 Markdown、原歷史檔案和資源逐位元組相同。原有 AppKit 獨立寫作、Markdown 重開、DOCX 含表格圖片的專案保存重開，以及 A4/PDF 流程通過。 |
| 工作空間回退 | 實際用 M1 App 的 CLI 建立 v2 工作空間和備份。M2 開啟後版本及引用一致。原 M1 CLI 可讀升級前 SQLite 副本，M2 亦可還原原始 v2 備份。含原件與媒體的 v3 備份還原後，分支頭、正文及重新打包的完整位元組一致。 |

[Rust 測試輸出](evidence/rust-m2.log) · [App 與遷移原始數據](evidence/m2-release.json) · [資源統計](evidence/m2-resources.json)

## Release 性能

100 KiB 語料、1,000 次分散替換與 1,002 次歷史讀取，沿用 M0 獨立基準同一語料。數字按操作取 p50／p95，採 nearest-rank 計算 p95。基準測 Rust 工作空間，計時範圍涵蓋片段編輯計畫、落盤或版本重組，依各欄分別給出。

| 表示法 | 建立編輯計畫 p50／p95 | 持久提交 p50／p95 | 歷史讀取 p50／p95 | Checkpoint 後 DB |
| --- | ---: | ---: | ---: | ---: |
| M2 片段向量，16 KiB | 0.0098／0.0169 ms | 0.940／2.105 ms | 0.494／1.590 ms | 42,168,320 B |
| SQLite 全文快照 | 0.0008／0.0013 ms | 0.164／0.225 ms | 0.056／0.062 ms | 104,697,856 B |

片段資料庫為全文快照的 40.28%，高於 20% 探索目標。片段組峰值 RSS 為 9.11 MiB。這組工作負載未建立全文索引。含媒體的小型備份為 32,998 B，單次打包／驗證／還原分別為 9.84／11.45／13.39 ms，包含 CLI 啟動。已簽名 App 邏輯大小為 7,719,643 B，M1 App 為 5,859,947 B。兩者均含獨立 CLI。

[基準 JSON](evidence/m2-local-100k.json) · [基準 CSV](evidence/m2-local-100k.csv)

## 重現

```sh
cargo fmt --all -- --check
cargo clippy --workspace --locked --all-targets -- -D warnings
cargo test --workspace --locked
export MACOSX_DEPLOYMENT_TARGET=14.0
cargo build --release --workspace --locked
cargo build --release --locked -p can-content --example benchmark
python3 tools/content_benchmark.py --workload local-100k --out target/content-m2-benchmark
python3 tools/resource_report.py --out target/content-m2-resource

m2_check=$(mktemp -d)
sh tools/build_content_demo.sh "$m2_check/release/CAN CONTENT.app"
sh tools/build_content_demo.sh --debug "$m2_check/debug/CAN CONTENT.app"
python3 tools/content_m2_acceptance.py \
  --release "$m2_check/release/CAN CONTENT.app" \
  --debug "$m2_check/debug/CAN CONTENT.app" \
  --m1 "$PWD/target/content-m1/CAN CONTENT.app" \
  --soffice soffice --out "$m2_check/results.json"
```

`--soffice` 需要 LibreOffice，也可省略只跑 CAN CONTENT 驗收。`--m1` 應指向原版 0.2.0 的 App。

## 尚待驗證

Windows 與最低支援 macOS 14 未在本輪原生運行。Microsoft Word 的逐頁視覺還原、複雜 Office 物件、新的 M2 App 編輯延遲 p95、App 峰值 RSS、閒置 CPU、實體磁碟滿及斷電仍待實測。帶未映射物件的 DOCX 原包可回退，編輯版是否能匯出取決於格式診斷。白皮書的三形態與 PPTX 驗收屬 M3，XLSX 相容屬 M4。
