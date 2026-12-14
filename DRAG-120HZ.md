# W──S 拖動 120 Hz：現況與卡點（2026-12-14）

## 2026-12-14 深夜 · 0.3.41（`849746d`、`a611c89`）

### 這輪的改動

- **投影片文字先在背景排好**（`Slides/WordsAhead.swift`）：
  - 放開時卡片的寬度就決定了，背景執行緒從最近的卡片開始，先把每個文字框建好並排好版。
  - 輪到那張卡片時直接拿現成的結果。
  - 字型只在主執行緒向系統要（`FontShelf`）：背景缺的字型列出來，一次請主執行緒做好。
  - 卡片排版由每張 2–10 ms 降到約 1 ms，像素比對仍是 0 差異。
- **檢視與分欄比例改存在記憶體裡**（`App/PaneChoice.swift`）：
  - 原本寫進偏好設定（`@AppStorage`）時，系統會同步通知所有監看者，下一次讀取還要重建整份偏好。這要 4–6 ms，正好落在放開那一格。
  - 現在改由背景執行緒寫入，結束 App 前會等寫完。
  - 拖放測試另外檢查偏好設定確實記下了。
- **Word 頁碼標籤、尺寸、頁首頁尾**：排一次就留著，不再每次重畫都重排。
- **Slides 欄的最後一次繪製**：在最後一批卡片之後，另外排一格。
- **滑鼠移到卡片上**：
  - 第一次建立可編輯卡片要 25–40 ms，而且每張卡片都一樣（SwiftUI 建整張卡），不只第一張。
  - 現在等滑鼠和捲動都靜止 0.12 秒後才建立；點擊仍會立刻建立。

### 量到的數字

這輪後段機器變慢，同時間交替跑舊版（`7b58217`）與新版：

| 項目 | 舊版 | 新版 |
|---|---:|---:|
| 放開最長等待 | 9–19 ms | 8.3–16 ms |
| 放開那一下 | 偶爾 9–10 ms | 消失（偏好設定那 4–6 ms 拿掉了） |

### 還超過一格的地方：Word 紙張用新比例重畫

- 「畫 Word 那一格」7–15 ms，是現在最大的一格。
- 取樣結果：
  - 主執行緒在 commit 裡等 Core Animation 的點陣化佇列（`CABackingStoreGetFrontTexture`）。
  - 那個佇列在把每個字從外框重新點陣化（`CGGlyphBitmapCreateWithPathAndDilation`）。
  - 原因是紙張比例跟著寬度連續變化，每個新比例的字形都不在快取裡。
- 試過但沒用的做法（都已退回）：
  - 先顯示 Word 欄、下一格才顯示紙張；
  - 紙張先半高再全高：長回來時 AppKit 整個可見範圍重畫；
  - 紙張先幾點高再全高；
  - 在背景用 CoreText 預先畫字來填字形快取：沒有命中；
  - 在格首直接 `layer.display()`，讓點陣化和 Slides 排版重疊：可以重疊，但點陣化本身就比一格長。
- 可行的方向，需要使用者決定：
  - 紙張比例只用幾個固定級距：同一級距第二次起就不用重畫字形，但紙張不一定剛好填滿寬度；
  - 把 Word 編輯器改成分塊繪製，分幾格畫完：工程較大；
  - 接受放開時有這一格。

### 探針（`tools/content_drag_check.swift`）

- `WAKE_COST=1`：可編輯卡片第一次與第二次建立的時間；
- `WAKE_PHASES=1`：建立、排版、繪製各階段；
- `WAKE_SAMPLE=1`：取樣。
- `gaps:` 會標出超過一格的等待在哪一步。


## 2026-12-14 晚 · 0.3.40（`5ef7f5a` → `4e712a9`）

### 這輪的改動

- **靜態卡片**（`Slides/StillCard.swift`）：
  - 投影片卡片平常由 AppKit 畫成靜態卡片，指標移上去、選取或編輯時，才換成可編輯的 SwiftUI 卡片（`SlideColumn.Card.wake`）。
  - `tools/content_still_check.swift` 逐像素比對兩種卡片（3 種寬度 × 6 頁），差異 0。
  - 清單符號、編號的寬度與基線兩種卡片都固定下來，順帶修好符號浮在行上方的問題。
- **只畫一次**（`Slides/Baked.swift`）：
  - 起因：AppKit 預設的圖層（`NSViewBackingLayer`）會在每格結束時把卡片重畫一次，只要挪位置或改高度就觸發，而且不算進預算。
  - 現在卡片裡的視圖只在內容或大小改變時畫成一張圖，圖層只顯示這張圖。
  - 備註的底色改由圖層填色，不再逐點畫進圖裡；斷行一次，量高度和繪製共用。
- **放開時把工作攤到更多格**：
  - 卡片排完版後，裡面的視圖分在之後幾格繪製。
  - Word 內文先隱藏著排版，下一格才顯示並繪製。
  - 放開期間指標移到卡片上，要等全部排完才換成可編輯卡片；點擊不用等。
- **切換檢視時少做的事**：
  - 格式列兩組改由 AppKit 切換透明度（`FormatHosts`），不再由 SwiftUI 拆掉再裝回。
  - Word 編輯器改成直接讀檢視設定、不再監看，從 Slides 回來時才在自己那一格補一次更新（`PageScroll.catchUp`）。
  - 各欄的根視圖只在真正需要時才重給（`SplitField.give` / `giveOnce`）。
- **測試修正**：
  - `content_drag_check` 的視窗原本會在顯示時被系統拉回螢幕（0, 70）。使用者真實的指標停在上面，就會讓卡片醒來（20–50 ms），污染結果。
  - 現在在顯示之後才移出螢幕，並忽略真實指標。
  - 超過一格的等待會印出時間點，以及前一步做了什麼（`gaps:`）。

### 數字（release，離屏，機器上有其他負載）

| 項目 | 這輪開始時 | 現在 |
|---|---:|---:|
| 放開最長等待 | 18–33 ms | 9–14 ms |
| 放開那一下（mouseUp + 提交） | 11–33 ms | 5–10 ms |
| 卡片那一步的提交 | 5–17 ms | 約 1 ms |

- 「拖到最右邊」多數輪通過。
- 拖動中只剩拖到 S 端偶爾 8.7–9.9 ms。

### 還超過一格的地方

1. **卡片排版**：一張 2–10 ms。
   - 卡片窄時字被撐到 10 pt 下限，換算回投影片的字級隨寬度改變。
   - 每次都要重建文字儲存（含中文字型的備援查找）並讓 TextKit 重排。
   - 下一步：寬度在放開時就知道了，改到背景執行緒預先準備 `SlideWords` 的排版。
2. **畫 Word 那一格**：8–12 ms（顯示 Word 編輯器、繪製、追蹤區域）。
3. **放開那一下**：根視圖的 SwiftUI 排版 2–4 ms。
   - 各欄 SwiftUI host 排程更新時會設 `needsUpdateConstraints`，AppKit 一路通知到包住 `SplitField` 的 SwiftUI host，整個根視圖跟著重算。
   - 只能用私有 API 擋，試過效果不穩，沒有採用。
4. **第一次把指標移到某張卡片**：建立可編輯卡片 20–28 ms。


## 2026-12-14 下午 · Claude 接手續做（`10b32f7`、`a3c7fdf`，本地 WIP）

以 Astra 的 `19343ce` 為基礎，用同一份加嚴版測試（放開時主執行緒最長等待也要 < 8.3 ms）。

### 這輪的改動

- **放開分幀**（`SplitField.settle`）：放開時不再一次重排整個視窗。
  - 每幀只重排一塊，順序是文件條 → 兩條標題列 → Word 內文 → Slides 內文。
  - 還沒輪到的區塊繼續顯示拖動中的那張圖；縮放的區塊在下面畫好後，下一幀才換回真畫面，所以不會閃。
  - 分隔線在放開瞬間和全部排好後都留在原位。測試改成檢查「0.6 秒內全部換回真畫面」和「分隔線不移動」，取代原本的「同一輪就全部擺回」。
- **投影片列表改由 AppKit 管**（`Slides/SlideColumn.swift`）：
  - 每張卡片有自己的 SwiftUI 宿主，只建立看得到附近的卡片。
  - 位置、高度和捲動錨點由 AppKit 計算。
  - 放開後由近到遠一幀排一至數張卡片，每幀預算 4 ms。
- **分欄區直接回答 SwiftUI 的尺寸問題**，不再讓 AppKit 用 Auto Layout 走遍兩欄所有子視圖。這把每次顯示約 5 ms 的開銷降到約 2.5 ms。
- **投影片文字**（`SlideWords`）：
  - 改用投影片座標排一次，換寬度只縮放繪製，高度依投影片座標寬度快取（內縮也改用投影片座標，字級四捨五入到 0.01）。
  - 點陣圖改用螢幕的像素格式，不再每次被系統轉換。
- **備註區**：按鈕改成純 SwiftUI，選單改成點了才彈出的 AppKit 選單。

### 數字（離屏、三輪）

| 項目 | 19343ce | 現在 |
|---|---:|---:|
| 放開最長等待 | 27–57 ms | 9.5–22.3 ms |
| 拖動中最長等待 | 最多 10.8 ms | 3.3–9.7 ms |

各步耗時：文件條 1–3 ms，標題列 1.5–6 ms，Word 內文 6–10 ms，每張內容卡片 9–24 ms（排版 2–14 ms，再加上提交時的繪製約 5 ms）。

### 卡點

- **SwiftUI 的投影片卡片**：單張內容卡片換寬度的重排就要 5–14 ms，再加上繪製，一幀放不下，也拆不開。
  - 拿掉備註或拿掉投影片本身分別量過，兩半各自都要 7–14 ms。
  - 投影片改用固定 960 座標加縮放的實驗也試過，效益不大。
  - 要真正進 8.3 ms，卡片得改成 AppKit／Core Animation 自己畫，包含物件拖動、縮放、編輯、選取框、備註編輯。這是整個投影片編輯器的重寫。
- **Word 內文**：放大縮小後重畫要 6–10 ms，還沒處理。
- **拖動中偶爾 8.5–9.7 ms**：比 `cb72a1e` 慢，還沒查。

---


## 2026-12-14 續測 · AppKit 管分欄，120 Hz 未通過

本地 WIP，已安裝的 0.3.39 未變動。下方舊交接對應 `cb72a1e`，其中的 PASS 沒有檢查放開。這次把相同的加嚴版 `tools/content_drag_check.swift` 分別與 `cb72a1e` 的程式和本輪的程式編譯，隔離離屏測試。[逐項數據與輸入雜湊](can-word-m0-m1/docs/can-content/evidence/drag-20261214.json)。

| 放開後主執行緒最長等待，ms | cb72a1e | 新 1 | 新 2 | 新 3 |
|---|---:|---:|---:|---:|
| 滑桿至 Word 70% | 65.7 | 35.5 | 52.5 | 48.8 |
| 滑桿至 Word | 75.4 | 13.1 | 24.7 | 21.1 |
| Word 直達 Slides | 163.4 | 53.9 | 51.6 | 37.2 |
| 全貌條向右 200 pt | 61.5 | 24.8 | 39.6 | 37.7 |
| 全貌條至 Word | 69.0 | 15.8 | 21.6 | 23.2 |
| 全貌條拉回雙欄 | 69.3 | 47.3 | 47.3 | 44.6 |

- 三輪結果為 FAIL 6、9、6。放開 18 次全部超過 8.3 ms。按下前 120 ms 內的主執行緒最長等待為 7.27 ms。按下至拖動有 16/18 組達標，第二輪兩組最長等待為 9.2、9.1 ms，其中一組單步最慢 8.9 ms。
- 每次從放開前開始計時，依序記錄事件返回、要求視窗顯示、Core Animation flush 的累計耗時，並持續監測 0.6 秒。第一輪 Word 直達 Slides 的三個時間為 2.9、38.3、53.5 ms。只量事件返回會漏掉隨後的排版和重繪。計時器與 flush 都不能直接證明螢幕實際呈現了 120 FPS。
- BENCH 連續 300 步平均 0.2 ms，另 120 步間隔 16 ms，含提交的中位數 0.1、p95 0.2、最慢 0.3 ms。這段是小範圍往返，整個 BENCH 仍因前面滑桿測試超時而失敗。截圖另跑，未列入表中。

### 已改和未解

1. `App/SplitField.swift` 直接管理五個 AppKit 視圖的矩形。保留隱藏欄上次的寬度、兩套格式列、大綱和縮圖。兩個標題列常駐水平捲動，避免窄欄時另建按鈕。隱藏欄不接收點擊。預覽和落地共用一套座標，切換到 Slides 的分隔線由原來跳 220 pt 改為 0 → 0。Slides 內文仍用 SwiftUI 的 LazyVStack。
2. 捕獲過一次目標為 0.70、結束卻是 Slides 的堆疊。測試送出的 mouseUp 已返回，AppKit 又經 `_routeMouseUpEvent → SliderMouse.Area.mouseUp → report → FormSlider` 寫入模式。重播多餘 mouseUp，舊版滑桿與全貌條均失敗。兩個控制項改為每次按下只結算一次，三輪均通過。多餘事件的上游來源和歷史視窗移動仍未確定。
3. Word 分頁縮放保留可見頂端，目錄只畫與髒區相交的列。截圖及三輪頂端檢查通過。開發途中有一輪額外捲動，原因未確認。未驗證任意非零捲動位置、真實桌面互動、輸入法或常駐視圖對長時間記憶體的影響。
4. 試過整張卡片含備註固定寬度縮放。窄欄會要求更多卡片，試驗中出現單欄排版 65 ms，已撤回。下一步建議用獨立 AppKit 捲動容器按可見範圍管理卡片，分開測卡片建立、備註換行與 Word 重繪。只改 Slides 仍無法解釋只切到 Word 時的 13–25 ms。保留即時命中、真實內容和 0.6 秒監測。
5. 現行編譯方式仍見下方，建議設 `export CAN_DRAG_OUT="$S/frames"`。正常執行與 BENCH 均會因超時回傳非零。版本與資料均未升級。比對本輪用 `git diff cb72a1e`，重建舊程式可用 `git archive cb72a1e` 解至暫存目錄。

---

# 原始交接 · cb72a1e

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
