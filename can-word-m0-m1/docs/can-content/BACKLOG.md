# CAN CONTENT 待辦存檔

2026-12-13 · 0.3.16 之後。下面這幾項使用者確認「這個版本不急」，先記下設計，之後再做。

## 批註（Comments）

- **寫法：**行內 `<!-- can:comment id=c1 -->被批註的文字<!-- /can:comment -->`，批註內容放在文末，一行一則：`<!-- can:note c1 author=… date=… -->內容`。兩種都是 HTML 註解，Slides 和不認得的讀取器會直接忽略。
- **Word 檢視：**被批註的文字加淡黃底，頁面右側空白處畫批註卡片（同目錄、題注的 draw 疊加做法），點卡片可以編輯、回覆、標為已解決。
- **DOCX：**寫成 word/comments.xml 加 `w:commentRangeStart`、`w:commentRangeEnd`、`w:commentReference`；匯入時讀回同樣的寫法，這樣老師在 Word 裡加的批註能帶回 CAN。
- **PPTX：**先不支援，投影片上不顯示。

## 修訂追蹤（Track Changes）

- **想法：**CAN 已經有版本歷史（儲存版本、分支），先用「和某個版本比較」呈現差異，比在文稿裡內嵌 `<ins>`／`<del>` 簡單，也不會弄亂 Markdown。
- **DOCX：**匯出時可以選「與版本 X 比較」，寫成 `w:ins`／`w:del`（作者、時間來自版本紀錄）。匯入帶修訂的 DOCX 時，提示使用者選「全部接受」或「全部拒絕」後再讀入。
- **先決條件：**文字層級的 diff（目前的歷史是整份快照）。

## 公式（Equations）

- **寫法：**`$…$` 行內、`$$…$$` 獨立一段（LaTeX）。
- **Word 檢視：**用 SwiftMath 之類的排版器，或先只顯示等寬原文。
- **DOCX：**LaTeX 轉 OMML（`m:oMath`），這段最費工。可以先做常用子集（分數、上下標、根號、希臘字母、求和與積分）。

## 拼字檢查

- **做法：**NSTextView 內建，打開 `isContinuousSpellCheckingEnabled` 就有，但要排除 Markdown 語法、網址和註解行（在 `shouldGenerateGlyphs` 隱藏的範圍不標紅，或用 `NSSpellChecker` 的 ignoredWords）。
- **工作量：**最小，可以隨時插進任何一版。

## 其他小事

- **表格：**超過頁寬時，長儲存格會把列擠歪；格子裡按 Return 會打斷表格（可攔截成 `<br>`）。
- **螢光標記：**行距大時，黃底高度蓋滿整行，Word 只蓋文字高度。
- **段落設定：**目前只作用於一般段落和標題，清單、引用、題注還不吃。
- **投影片：**題注顯示原文「圖：」，沒有編號。
- **大綱：**拖曳排序（目前只能用右鍵上移／下移）。
