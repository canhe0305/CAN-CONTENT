# CAN CONTENT M1 驗收

環境為 Apple M5、macOS 26.3.1 (a)、24 GiB 記憶體、Rust/Cargo 1.96.0、Swift 6.2.4。使用暫存目錄、合成文字與既有合成 DOCX 範例。原 CAN WORD 的 main checkout 仍指向 `3c60cc2`。

## 引用、索引及遷移

| 檢查 | 結果 |
| --- | --- |
| T04 三種引用與循環 | 固定引用跨編輯與重開一致，跟隨引用沿選區替換與移動更新。獨立副本有獨立身份並共用 span。跨分支循環拒絕，歷史版本保留當時引用及順序 |
| T05 來源定位 | 移動、重排、分支改名、刪除與同名重建經驗證。外部原文重複時以相符上下文定位，兩個合格候選時返回 ambiguous，搬動後人工重新指定可恢復。同位元組的不同檔案仍有不同來源 ID |
| T07 索引與來源 | 驗證單字及雙字中文、trigram、引號、NUL 回退、歷史範圍、外部檔案更新。刪除並重建索引後，原始來源、權威語義關係、引用及版本保持一致 |
| T08 備份還原 | 在已有未 checkpoint WAL 及並發寫入時備份，還原到空路徑後驗證一致性。CLI 還原前後的 Markdown 匯出位元組相同，重新打包的 JSONL 亦位元組相同 |
| T11 M1 資料邊界 | 備份摘要遭修改時拒絕發布還原結果，拒絕覆寫現有工作空間，還原不會授予外部檔案讀取權限 |
| T12 M0 遷移及回退 | 用原 0.1.1 App 內附 CLI 建立 v1 範例，再用 M1 自動升級。UUID、根和固定選區逐一相符。從升級前 SQLite 備份複製到另一目錄，原版 CLI 可解析相同引用 |

## 構建與 App 回歸

- `cargo fmt --all -- --check`、`cargo clippy --workspace --all-targets --locked -- -D warnings`、`cargo test --workspace --locked`、`cargo build --release --workspace --locked` 通過。**68 項 Rust 測試通過**，兩項子程序入口為既有的測試驅動。
- App 0.2.0 已打包並通過本機嚴格簽名校驗。用 release App 的 `--content-smoke` 實際操作 AppKit 選區、版本、固定／跟隨引用、嵌入、中文搜尋、外部來源及備份還原。還原後仍能讀到所固定的來源版本，外部路徑仍待授權。
- 用 debug App 重跑 `--writing-smoke` 和 `--project-smoke`。驗證原生輸入、Markdown 重開、DOCX 專案含圖片及表格、提交、重開和匯出。PDF 產物用 `pdfinfo` 檢查為 1 頁 A4（595.28 × 841.89 pt）。
- Windows 原生、斷電及跨裝置寫入未在此輪實測。PPTX、XLSX 和合成形態依 M3/M4 進度。測試指令見 [README](README.md)。

## Release 命令列實測

```sh
cargo build --release --locked -p can-cli
python3 tools/content_m1_acceptance.py --out target/content-m1-evidence.json
```

[原始數據](evidence/m1-release.json) 以 release CLI 實際查詢、打包、驗證、還原與再匯出。延遲含 CLI 進程啟動，屬指定的本機合成工作負載。

| 指標 | 實測 |
| --- | ---: |
| 20 份各 100 KiB 文件、100 次局部修改後的權威資料庫 | 2,887,680 B |
| 可重建搜尋索引（22 個索引文檔） | 11,988,992 B |
| 首查含建索引 | 101.23 ms |
| 暖查四字中文 p50 / p95，25 次 | 8.00 / 10.56 ms |
| 暖查單字中文 p50 / p95，25 次 | 7.68 / 9.16 ms |
| 完整重建索引 | 176.85 ms |
| JSONL 備份（573 筆記錄） | 5,060,865 B |
| 備份／驗證／還原 | 100.72 / 81.98 / 78.81 ms |

此次語料包含長段不重複字串，全文及 trigram 索引使派生索引量高於權威資料庫。兩者分開存放，備份只收錄權威資料。還原後的 Markdown SHA-256 為 `9649099a391e62b9f8a79fdb663cef90cd7a37cb8e688081ab63eae8174d1732`，和還原前相符。生成環境、CLI 雜湊與記錄摘要見原始數據。

[Rust 工作區測試輸出](evidence/rust-m1.log)
