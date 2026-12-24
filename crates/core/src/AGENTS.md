# 這個資料夾裡的文件

每個子資料夾是一份文件，由 CAN CONTENT 打開。可以直接修改檔案，CAN CONTENT 會立刻載入，並把改動前後並排給作者看；改動前的內容已自動留存。

- `main.md`：正文，標準 Markdown（CommonMark 與 GFM）。
- `slides.json`：投影片。沒有投影片時這個檔案不存在。
- `_assets/`：圖片。在正文裡寫成 `![說明](_assets/檔名)`。
- `_word/`：匯入時留下的 Word 原檔，不要改也不要刪；沒有時這個資料夾不存在。
- `版本 1.md`、`版本 2.md`……：以前的樣子，可以讀來參考，不要改。
- 檔名帶「（原版）」的：匯入時的原檔，不要改也不要刪。
- `.can-history.jsonl`：自動留底，不要讀寫。

## 修改時

- 只改作者要求的段落，其餘一字不動，包括空行。不要重新排版，也不要整份重寫。
- 段落之間空一行。標題用 `#`、`##`、`###`。
- 不要新增別的檔案，不要刪除 `_assets/` 裡的圖片。
- 正文與投影片各自獨立。改了正文，不必跟著改投影片，除非作者要求。

## slides.json

```json
{
  "schema_version": 1,
  "title": "簡報名稱",
  "aspect": "16:9",
  "slides": [
    {
      "id": "s-001",
      "layout": "text",
      "align": "left",
      "valign": "top",
      "mode": "standalone",
      "title": "這一頁的標題",
      "body": "這一頁的內容，Markdown。\n\n段落之間空一行。",
      "media": "_assets/圖片.png",
      "notes": "講者備註"
    }
  ]
}
```

- `layout`：`cover` 封面、`text` 文字、`split` 圖文、`grid` 卡片、`quote` 引言。
- `align`：`left`、`center`、`right`。`valign`：`top`、`middle`、`bottom`。
- `media`：一張圖是字串，多張是陣列，最多四張。沒有圖就不寫。
- `id` 不可重複，既有的 `id` 不要改。
- 新的一頁用 `"mode": "standalone"`，不寫 `source`、`snapshot`、`parts`。
- 既有的頁若是 `"mode": "pick"`，畫面上的字來自 `snapshot`；要改它的字，把 `mode` 改成 `"distill"`，再把新的字寫進 `body`。
- 其他欄位原樣保留。
