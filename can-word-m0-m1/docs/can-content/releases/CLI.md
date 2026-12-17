# canword · CAN CONTENT 命令列工具

CAN CONTENT 的轉換引擎，可以單獨使用：Markdown 轉 Word（DOCX）和 PowerPoint（PPTX），DOCX、PPTX 讀回 Markdown 和純文字。不需要安裝其他東西，也不聯網。

直接執行 `canword`（Windows 是 `canword.exe`）。macOS 和 Linux 若無法執行，先 `chmod +x canword`。

```sh
canword new 論文.md --out 論文.docx                 # Markdown → Word
canword content slides 論文.md --out 簡報.pptx      # Markdown → PowerPoint
canword import 原稿.docx --out 專案/                # Word → Markdown 專案
canword content slides 簡報.pptx --out 資料夾/       # PowerPoint → Markdown
canword text 原稿.docx                             # 讀出純文字
canword outline 論文.md                            # 大綱（JSON）
canword --help                                    # 全部指令
canword content --help                            # 版本化工作空間
```

輸出一律寫到新的路徑，不會覆蓋原檔。報告是 JSON（`text` 預設印純文字）。

桌面 App（Word 與 Slides 雙欄編輯）目前只有 macOS 版：https://github.com/canhe0305/CAN-CONTENT/releases
