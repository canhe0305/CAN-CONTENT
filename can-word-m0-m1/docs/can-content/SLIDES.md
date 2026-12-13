# CAN CONTENT · Markdown ↔ PPTX 雙向轉換預覽

以下是歷史命令列預覽的說明。日常使用請開啟 [CAN CONTENT 0.3.5](M3.5.md)，舊版獨立程式已清理。2026-12-13，Apple Silicon 本機開發版。全程離線，無須模型、HUB 或額外的 Office 安裝。此版獨立於 0.3.3 的編輯視窗。

## 直接試用

1. 完整解壓，雙擊 **CAN-Slides.command**，選一個 Markdown 檔。新簡報會出現在旁邊。已有同名檔案時加流水號。
2. 在簡報軟體移動一個文字框、修改標題，存成新的 PPTX。再次啟動轉換工具，選這份 PPTX。會建立一個以「-Markdown」結尾的資料夾。
3. 用純文字編輯器打開資料夾中的 **document.md**。在同一行修改正文或標題文字，保留行數、標題符號及空白行。儲存為 UTF-8、LF 換行。
4. 再次啟動並選這份 **document.md**。工具核對同目錄的原檔、物件對照和素材，產生 **Revised.pptx**。未修改內容時直接複製原包，修改時只替換符合條件的文字。所有輸出均為新檔。

附帶的 Example/Forest.md 使用示意圖測試圖片交換，並非現場照片。Example/Forest-Markdown 已經完成一次匯入，可以從第 3 步開始。預覽版使用本機簽名，未公證。若檔案選擇視窗不可用，可在終端機將來源路徑作為啟動腳本的第一個參數。

## 編輯範圍

| 情境 | 處理方式 |
| --- | --- |
| 新建 | # 與 ## 起新頁，獨立一行的 --- 也可分頁。每一非空行成為獨立文字框，支援以「- 」起頭的項目。行內強調、連結等標記按字面顯示。程式碼圍欄、表格等複雜結構不在支援範圍 |
| 圖片 | 新建限每頁一張 PNG 或常見 JPEG，單獨一行，例如 `![圖說](assets/image1.png)`。圖片置於文稿旁的 assets 子目錄內，依比例縮放。文字長度和溢出只做估算，請在目標軟體確認字型 |
| 自由擺放圖片（0.3.6） | 右側 Slides 可直接拖動圖片、拖右下角縮放，右鍵「回到自動版式」。位置以投影片點數（960 × 540）記在圖片標題：`![圖說](assets/a.png "can:x,y,w,h")`。擺放後的圖片不佔正文版位。Word 與 DOCX 匯出忽略此標題。既有簡報只更新該圖片的位置與尺寸，其他內容不變；回到自動版式或更換圖片需要另選基本版式重建 |
| 反向提取 | 按簡報頁序、頁內形狀樹順序讀取頂層文字框及內嵌 PNG/JPEG，頁內順序可能有別於視覺閱讀順序。圖片檔名及空行會規範化，無法逐字還原任意 Markdown 語法 |
| 保留原版面 | 原檔在 original.pptx，slides.json 保存摘要、行號、頁碼、物件 ID、位置和可編輯性。位置以 EMU 記錄，可從簡報端調整。圖片及版面留在原包。資料夾包含完整原檔，分享前注意備註等非公開資料 |
| 局部回寫 | 僅支援單段、單一文字 run 的一般文字框。多段文字、混合格式、欄位等可讀但不允許從 Markdown 回寫。請勿調換同類文字行，按原位置改字會被當作該位置的新內容 |
| 複雜物件 | 群組、圖表、動畫、母版與備註等保留在原包，不在 Markdown 中完整展開。查看 slides.json 的 warnings。外部資源不下載。巨集、已簽署檔、非 Transitional 格式及超過 64 MiB 的包或解壓內容可能被拒絕 |

**保留整個匯入資料夾。** 單獨搬走 document.md 後，工具只會按預設範本新建。若要換圖、重排或增刪頁面，先在簡報軟體完成後重新匯入，或將 Markdown 和 assets 複製至新目錄再重建。兩端同時編輯時不會自動合併。

## 工程入口

在已解壓的工具目錄執行以下命令。從源碼建置則在 Rust 工作區執行 cargo build --locked --offline --release -p can-cli，改用 target/release/canword。所有輸出路徑需為新名稱。

```sh
./canword content slides Example/Forest.md --out sample.pptx
./canword content slides sample.pptx --out sample-edit
./canword content slides sample-edit/document.md --out revised.pptx
```

專案資料夾也可直接作為第三步輸入。操作報告中的 new、import、original、patch 分別表示新建、匯入、原包複製、原包局部回寫。這是檔案交換預覽，不會開啟或升級既有 SQLite 工作空間。
