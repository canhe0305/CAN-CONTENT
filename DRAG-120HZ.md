# W──S 拖動 120 Hz：現況與卡點（2026-12-14）

給接手的人看。目標是使用者的要求：「所有都要解决，保证帧率在120hz」。按下、拖動、放開，每一幀都要在 8.3 ms 內，而且拖動時看到的是真實頁面，不是佔位圖。

基準是 commit `d93fa5c`（0.3.39 之後的計畫）。這份記錄連同程式改動是一個本地 WIP commit，用 `git diff d93fa5c` 就能看到全部改動。

## 一句話

**拖動已經達標。放開還要 50–60 ms，最慢約 130 ms，遠超過 8.3 ms。** 原因是放開時要把整個視窗的 SwiftUI 版面按新寬度重排一次。這是一次同步呼叫，切不開；放開的時間有一大半花在 SwiftUI 自己的版面計算裡。

## 已經做到的（拖動中）

做法和 Blender 一樣：每一欄有自己的圖層樹。拖動時只讓 GPU 搬移、縮放已經畫好的圖層，放開才重排。

- `App/Field.swift`
  - `EdgeDrag`：把畫面分成五塊（Word 標題列、Word 內文、文件條、Slides 標題列、Slides 內文），每塊包在 `PaneLayer`/`PaneView` 裡。
  - 拖動時：
    - 標題列和文件條只做平移。
    - 兩欄內文改用 `sublayerTransform` 平移加縮放。
  - 縮放有個陷阱：只要祖先圖層的縮放一變，AppKit 就會把底下所有圖層標記成要重畫。為了避開它，按下時把內文圖層樹複製一份 `Still`（共用 `contents`，自己不會重畫）拿來顯示，真正的圖層在拖動期間改成透明。
- 縮小時下方露出的部分也是真實內容：
  - **Slides**：內文平時就在可見範圍外多排 0.8 倍高度（`fold`，搭配 `.contentMargins`），露出的就是真的下一張投影片和備註。
    - 這區平時由 `PaneView` 的遮罩擋住，而且點不到（`hitTest`）。
    - 不能用裁切，因為 AppKit 不畫被裁掉的部分。
    - 因此 `ContentView` 外層的 `.clipped()` 已經拿掉。
  - **Word**：AppKit 不畫視窗外的內容，放大預畫範圍或用 fold 都沒用（都試過了）。
    - 改成 `PaneView.paperBelow`：拖動中每一步用 `cacheDisplay` 再畫一段約 180 pt 的紙面，畫好的段落接在原畫面下方，每步大約 1 ms。
    - 每段往上重疊 3 px，避免縮放後出現接縫。
- `Slides/RichText.swift`：`RichLabel` 不再用 `NSTextField`，改用 `SlideWords`，把字畫成點陣圖放進圖層。這樣可見範圍外的投影片也有字。
  - 和原本的文字框比對過，水平位置逐像素一致，垂直差 0.5 pt。
- `Word/ContentEditor.swift`：圖說、交互參照、目錄等標籤改用快取的 `CTLine` 繪製。
- `Core/SlidePlan.swift`：投影片文字高度加了快取（`TextHeights`）。

### 測試數字

測試是 `tools/content_drag_check.swift`，跑在螢幕外的視窗，不碰使用者桌面。

| 項目 | 結果 |
|---|---|
| 拖動每步耗時 | 約 1 ms，最多 8 ms |
| 拖動中主執行緒最長等待（含按下時複製圖層） | 3.9–7.4 ms |
| 連跑三次 | 全部 `RESULT PASS` |

放開的時間目前**只記錄、還沒斷言**。它不會過，加了斷言測試就會失敗。

## 卡住的地方：放開

測試的六個情境裡，放開的耗時如下：

| 情境 | 放開耗時 |
|---|---|
| 一般情況 | 50–65 ms |
| 從 Word 拉到 S 端（整欄投影片第一次排出來） | 約 130 ms |

用 `RELEASE_PROFILE=1` 跑測試會產生 `sample-release.txt`。它是 `sample` 的取樣結果，每 1 ms 取一次，共放開 24 次。

- `EdgeDrag.finish` 共 576 個樣本，平均每次放開約 24 ms，**100% 在一次 `layoutSubtreeIfNeeded` 裡**。
- 其中約 60%（347）在 `NSHostingView.layout()`，也就是 SwiftUI 的 `ViewGraph` 更新和重排：
  - `StackLayout`、`ScrollView` 和 `LazyVStack` 重新量測每張投影片卡片（`measureEstimates`）；
  - `PlatformViewRepresentable.sizeThatFits`、`intrinsicContentSize`；
  - 少量 CoreText 排字。
- 我們自己的程式碼（`SlideCard.body` 等）只佔個位數樣本，真正貴的是 SwiftUI 框架本身。
- 剩下的時間在 `finish` 之後的那一幀：重畫 `NSTextView` 紙面（`DropEditor.draw`）、`SlideWords.updateLayer` 和 CA 提交。這就是測得 50 ms 與取樣 24 ms 之間的差距。

**為什麼切不開：** 兩欄寬度都來自同一個狀態（`layout`/`split` 決定 `left`/`right`）。狀態一改，SwiftUI 就在同一個 transaction 裡把整棵樹重排，沒有辦法說「這一幀排 Word，下一幀排 Slides」。單獨重排一欄 Slides 也要冷 22 ms、熱 6 ms，Word 重新縮放後重畫約 4–5 ms。

## 可以試的方向（沒做完）

1. **分幀提交**：
   - 放開時先不改 `layout`/`split`，讓 `Still` 圖層停在最終位置繼續顯示。
   - 每欄的寬度改成各自的狀態，下一幀改 Word、再下一幀改 Slides。
   - 哪一欄排好，就把哪一欄的 `Still` 換回真圖層。
   - 前提是單欄重排要壓進 8 ms 以內，Slides 目前做不到，要搭配第 2 點。
2. **投影片卡片不隨寬度重排**：
   - 卡片固定用一個繪製寬度排版（`DrawnWidth` 已經有雛形），再用 `scaleEffect` 縮放到實際寬度。
   - 這樣改寬度時 SwiftUI 不必重新量測字和卡片。
   - 字體大小會因此固定，要確認縮放後的字夠清楚，可能要在之後的閒置幀裡逐張重畫。
3. **把 Slides 內文的列表從 SwiftUI 的 `ScrollView`/`LazyVStack` 換成 AppKit 自己管**，例如 `NSCollectionView`。版面計算變成我們可以控制、可以分幀做的東西。改動最大，但最接近 Blender 的做法。
4. 放開是靜止的一刻，若接受「放開那一幀稍慢」可以停在現在的狀態。**但使用者明確要求每一幀 120 Hz，所以這條目前不能當作解法。**

## 其他未解

- **偶發失敗**：「slider to 0.3 → 兩者 W 70」有一次結束在 Word 0.70，更早還出現過「VIEW 兩者 → Slides」和「視窗沒移動」。原因不明，可能是測試裡的時序問題。
- `SHOT_MID=1`（拖動中截圖）會讓「拖動中最長等待」虛高到 70 ms 以上。這是截圖本身的耗時，不是程式問題，判斷效能時不要開。
- 還沒做的檢查：
  - `tools/content_m35_smoke.swift` 冒煙測試；
  - `BENCH`；
  - 在真實 App 裡目視檢查標籤和投影片文字的外觀。

## 怎麼跑

在 `can-word-m0-m1` 目錄下：

```sh
S=<任意暫存資料夾>
export MACOSX_DEPLOYMENT_TARGET=14.0 CLANG_MODULE_CACHE_PATH=$PWD/target/slides-check/swiftmodules SWIFT_MODULECACHE_PATH=$PWD/target/slides-check/swiftmodules
swiftc -O -parse-as-library -I apps/desktop/Sources/CCanEngine/include $(find apps/desktop/Sources/CanContent -name '*.swift') tools/content_drag_check.swift -L target/release -lcan_engine_ffi -o $S/check
$S/check                     # 一般測試，看 RESULT
RELEASE_PROFILE=1 $S/check   # 放開的取樣，輸出在 $TMPDIR/can-drag-check/sample-release.txt
SHOT_MID=1 $S/check          # 拖動中截圖：$TMPDIR/can-drag-check/mid-*.png
```

規則：只在本地 commit，不 push；App 只能正常結束，不能強制關閉；不能對使用者桌面注入滑鼠或鍵盤事件；測試不能放低標準；產品裡不加動畫、圖表或 AI。
