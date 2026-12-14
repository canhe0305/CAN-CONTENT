# CAN CONTENT 當前狀態與交接

> **2026-12-15 · 目前版本 0.3.50。** 現況與接手方式見倉庫根目錄的 [AGENTS.md](../../../AGENTS.md)，各版細節見 [HANDOFF.md](../../../HANDOFF.md)。本頁以下是 0.3.39 以前的歷史記錄。

**2026-12-14 · [分欄效能本地 WIP](../../../DRAG-120HZ.md)** 已安裝版仍為 0.3.39。重複放開與落點回歸通過，120 Hz 未達標。[三輪測量](evidence/drag-20261214.json)。

**2026-12-13 · [0.3.5 Word 與 Slides](M3.5.md)** 目前僅保留雙欄介面。轉換規則由 can-conversion 獨立維護，舊版表格與畫布只保留資料相容性。下方為歷史記錄。

**2026-12-13 · [0.3.4 單視窗預覽](M3.4.md)** 已安裝並啟動，支援本機圖片、內容形態切換及雙向 PPTX。歷史應用與舊安裝包已清理，以下舊路徑只作歷史記錄。下一步驗證畫布與輸出的位置和尺寸映射。

2026-12-13 · [Markdown ↔ PPTX 獨立交換預覽](SLIDES.md) 支援新建、提取、原包複製和簡單文字局部回寫。[驗證記錄](evidence/slides-20261213.json)。未整合進 0.3.3 視窗，M3.4、M3.5 和 M4 尚未整體驗收。

更新日期 2026-12-12。**M3.3 開發包 0.3.3** 支援未儲存草稿直接切換，表格多欄編輯及畫布新增、移動文字框。94 項 Rust 測試、Swift 無視窗測試、解壓簽名與 v2/v3/v4/v5 升級回退通過。桌面互動仍待實測。[使用及回退](M3.3.md)

**M3.2 開發包 0.3.2** 已加入文字、表格和畫布切換、批次投影與獨立布局版本。91 項 Rust 測試、Swift 工作空間測試、解壓簽名檢查及 v2/v3/v4 回退通過。AppKit 啟動驗收受阻。詳見 [M3.2 操作及驗收](M3.2.md)。

**M3.1 開發包 0.3.1** 已完成物件映射與回寫。85 項 Rust 測試、Swift 無視窗驗證及舊資料回退通過。AppKit 視窗驗收仍待補。上次通過完整桌面驗收的版本為 M2 macOS Demo 0.3.0。原 CAN WORD 的主線 checkout 仍在 `3c60cc2`。

| 項目 | 位置或狀態 |
| --- | --- |
| 原始倉庫 | `~/Documents/GitHub/CAN-WORD` |
| M3.3 功能 | `07baa17` · `can-word-m0-m1/target/m33-delivery/CAN-CONTENT-0.3.3-macOS-arm64.zip` |
| M3.2 功能 | `c00b291` · `can-word-m0-m1/target/m32-delivery/CAN-CONTENT-0.3.2-macOS-arm64.zip` |
| M3 開發分支／工作副本 | `CAN-CONTENT-M3.1` · `~/Documents/GitHub/CAN-CONTENT-M3.1`，自 `8ba4547` 分出，未合併 |
| M3.1 核心／Swift | `f1f2be7` · `4560dc5` · [驗收、使用與回退](M3.1.md) |
| M3.1 開發包 | `can-word-m0-m1/target/m31-delivery/CAN-CONTENT-0.3.1-macOS-arm64.zip` |
| M2 舊分支／工作副本 | `CAN-CONTENT` · `~/.codex/worktrees/CAN-CONTENT/CAN-WORD` |
| 構建與測試根目錄 | 工作副本內的 `can-word-m0-m1/` |
| M2 功能／驗收提交 | `fc47fc8` · `b798d90` |
| M2 App | `can-word-m0-m1/target/content-m2/CAN CONTENT.app`，Bundle ID `app.can.content` |
| M1 App | `can-word-m0-m1/target/content-m1/CAN CONTENT.app`，0.2.0，供 v2 資料回退 |
| 本機發現 | 檢查時 `~/.can/apps/can-content.json` 指向 M1 0.2.0。M2 驗收直接執行 0.3.0 App，當前 App 位置以上表為準。 |

## M2 及以前的已交付與驗證

- M0 提供共享文字存儲、版本、分支及固定選區。M1 加入跟隨／外部引用、來源、索引和可驗證備份。
- M2 將兩個原生編輯入口接到同一 Rust Store。舊 DOCX、Markdown 和 CAN WORD 專案可選擇匯入並回退。v2 工作空間升級會留下原 M1 CLI 可讀的 SQLite 副本。
- 73 項 Rust 測試通過。驗證 AppKit 寫作、DOCX 原件位元組一致、編輯版 DOCX 在 LibreOffice 開啟、PDF 匯出，以及 v2 升級回退和帶資源的 v3 備份還原。100 KiB 基準的持久提交 p95 為 2.105 ms，歷史讀取 p95 為 1.590 ms。片段資料庫為全文對照的 40.28%，20% 探索目標仍未達成。

[驗收與原始數據](M2-TESTS.md) · [架構決策](ADR-003-native-workspace.md) · [遷移與回退操作](M2.md)

## 續做次序

1. **M3.3**　用 0.3.3 實測中文輸入、鍵盤導覽、貼上、雙擊及拖動。再檢查大表性能、插刪行列與布局定位。保留 v6 備份與舊版回退。
2. **M3.4–M3.5**　在現有 AppKit 中打通文本、基礎表格和序列畫布對同一內容版本的映射，再驗證可編輯 PPTX 新建匯出。對照軟體須能開啟，文本框和圖片須能編輯。
3. **M4**：PPTX 原包局部回寫、XLSX 讀取及區域引用。沿用原包、版本和來源機制。

Windows、最低支援 macOS 14、Microsoft Word 的複雜版面保真、App 本身的交互性能與故障實機驗收仍待實測。保留舊文檔、原工作空間和 M1 App，使用隔離資料做遷移及回歸。
