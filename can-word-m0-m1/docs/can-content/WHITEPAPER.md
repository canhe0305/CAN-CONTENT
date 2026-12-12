# CAN CONTENT
## 通用知識系統：技術與工程白皮書

**Version 0.1 · 2026-12-12 · CAN SERIES**  
**狀態：工程設計提案 / 待實驗驗證**  
**適用範圍：CAN WORD 重構、macOS 原生首版、跨平台 Rust 核心**

> Data persists. Structures evolve. Forms emerge on demand.
>
> 數據具有獨立性，結構可以演化，形態按需形成。

---

## 00｜執行摘要：現在到底做什麼

CAN CONTENT 由 CAN WORD 演化而來，旨在建立一個通用知識系統。它不預先要求使用者將工作分類為文檔、演示或表格。這些形式是可以選擇、生成、修改與交換的數據結構。使用者擁有數據、內容的組織方式，以及組成工作工具的技術能力。

**首要任務：在現有 CAN-WORD 倉庫建立 `refactor/can-content` 分支，新增一個 Rust crate `content`，製作一個可測試的共享數據與結構版本引擎，讓現有文字編輯器逐步從它讀寫內容。**

第一個可交付版本必須能完成以下完整流程：

1. 打開或輸入普通文本，保留原始數據，不強制分割成知識卡片。
2. 修改任意字符範圍，保存 V1、V2、V3，並從任意版本建立分支；未改動內容共享底層存儲。
3. 選中一段文字，在另一個結構中引用它；既可固定版本，也可跟隨更新。
4. 將同一批文本、圖片及表格數據組織為連續文章或演示形態，切換時不生成中間 Office 文件。
5. 按需生成可獨立打開的 Markdown、DOCX、PPTX；通過測試確認其文本和圖片仍可編輯。
6. 關閉應用、重新啟動、重建索引、遷移工作空間後，原有版本、引用和內容仍可恢復。

首版不開發完整 Excel 計算引擎，不複製 PowerPoint 全部動畫能力，不引入強制 AI 模型，不依賴 CAN HUB 才能運行，也不設置任意的安裝包體積作為產品成敗標準。先驗證架構，再擴展能力。

---

## 01｜立場與第一性原理

### 1.1 對辦公軟體分類的反思

傳統文字處理、演示及電子表格的形態分別繼承了印刷紙張、投影媒介和帳簿等歷史結構。這些結構在相應的制度和工作情境下有其功能價值，但不應被視為數字知識必須遵守的普遍形式。固定應用分類、文件格式與商業生態亦會提高跨工具工作與遷移的成本。CAN CONTENT 將這種限制視為需要檢視的技術選擇，而非計算機的自然屬性。

這是一種設計立場，並非宣稱所有文件格式或商業軟體都具有同一政治意圖。紙張、固定版式及表格計算在適當情境中依然有價值。CAN CONTENT 應能模擬這些工作形態，同時允許使用者超越它們。

### 1.2 基本原理

| 原理 | 工程上的要求 |
| --- | --- |
| 數據獨立 | 不要求內容隸屬某個特定編輯器；支持開放格式交換與完整恢復 |
| 數據輕便 | 共享不變數據，避免無意義的全文複製；維持必要的來源和歷史 |
| 軟體輕便 | 能力可選、可組合、可卸載；避免重複引擎與常駐依賴 |
| 形態可變 | 同一內容可呈現於不同視圖，亦可組合為新的表達結構 |
| 轉化低成本 | 優先使用引用、視圖、增量計算；需要交換時再生成文件 |
| 自主組織 | 使用者決定內容範圍、關係、分類、表達和檢索方式 |
| 可追溯 | 轉化、AI 推論、引用與版本具有可查詢的來源，原始內容不被靜默覆蓋 |

「任意形態轉化」指允許系統擴展轉化規則，而非聲稱任何信息都能等價、無損地轉成任何媒介。內容本身也可能包含字體、構圖、公式、色彩與時序等意義。系統不能為了降低存儲成本而丟棄這些信息。

### 1.3 思想和技術參照

Alan Kay、Adele Goldberg 的 Personal Dynamic Media（1977）提出計算機作為可形成多種媒介的環境；Engelbart 的超文本與可尋址知識、Ted Nelson 的引用式嵌入，以及 Ink & Switch 對可塑軟體（Malleable Software）與 Patchwork 的探索，是本項目的直接研究參照。CAN CONTENT 的特定研究貢獻，應通過跨媒介的數據共享、結構版本、可組合形態與原生格式交換的聯合實驗來證明，不能將其中已有的單項技術宣稱為全新發明。[1–4]

## 02｜產品範圍與使用方式

### 2.1 概念區分

| 名稱 | 定義 |
| --- | --- |
| Data（數據） | 文字字節、圖像、數值及原始媒體等實際信息 |
| Content（內容） | 具有來源、語境和身份的數據或數據範圍 |
| Structure（結構） | 內容的順序、關係、布局、組合與規則 |
| Revision（版本） | 某個結構及其依賴在特定時間的可恢復狀態 |
| Form（形態） | 內容如何被感知、編輯和操作的工作環境 |
| Capability（能力） | 可被形態調用的排版、計算、繪圖、檢索等實現 |
| File（文件） | 數據和結構的一種持久化或交換形式 |

### 2.2 使用者操作

默認界面應像一個簡單的連續文本編輯器；無需先選擇文件類型、建立資料庫、配置知識圖譜。左側可以顯示內容集合、現有文件或分支；中央為當前形態；搜索和內容檢查器按需出現。版本、來源與引用可由選區、快捷鍵和命令面板打開。文件夾仍然是有效的組織方式，但不強制所有內容採用文件夾分類。

| 動作 | 默認行為 |
| --- | --- |
| New | 創建一個可編輯的未命名結構，暫不要求指定輸出格式 |
| Save | 提交當前修改、更新分支指針 |
| Checkpoint | 建立有名稱、可保留的歷史版本 |
| Branch | 從指定版本建立獨立分支，共享未修改數據 |
| Reuse | 選擇內容範圍，以獨立副本、固定引用或跟隨引用使用 |
| Change Form | 切換視圖或創建另一個共享內容的表達結構 |
| Inspect | 檢查內容來源、關係、依賴、修改歷史 |
| Export | 按需將當前結構輸出為標準文件 |

原始文件可直接被索引，不要求先遷移至 CAN CONTENT。需要完整內部歷史或共享編輯時，再由使用者選擇納入管理。只讀引用不得修改外部源文件。

### 2.3 一個端到端的使用案例

用戶寫一篇研究計劃，標記 V1；修改研究問題形成 V2；從 V2 派生「課堂演講」與「展覽提案」。從原始文稿選取一句話，以固定引用插入演講；引入一張照片和一組預算數字，切換至演示形態調整布局。使用者修改原文後，演講固定引用保持原狀；跟隨引用顯示有更新可用。最終可導出 PPTX，另存 DOCX，兩者都能脫離 CAN CONTENT 使用。系統內仍保持一組共享數據及不同結構，而非把每次導出當成新的權威來源。

## 03｜總體架構與工程邊界

```text
Native Workspace (Swift / AppKit)
  ├─ Text / Canvas / Table / Inspect / History
  └─ Form definitions + command dispatch
                    │ C ABI
                    ▼
Rust Content Core (新增一個 crate)
  ├─ store      不可變對象與數據範圍
  ├─ structure  結構節點、版本、分支
  ├─ edit       事務、選區映射、撤銷
  ├─ reference  引用、關係、來源
  ├─ index      搜索、定位、反向依賴
  ├─ form       視圖、操作映射、規則
  └─ portable   備份、校驗、開放交換
                    │
Existing Engines / Format Adapters
  Markdown · DOCX · PPTX · XLSX · PDF · Media
                    │
  OS frameworks / optional CAN HUB services
```

採用模組化單體，而非微服務。前三階段使用現有 Swift / AppKit 和 Rust FFI；不把原生應用改成 Electron/Tauri 只是為了增加幾個視圖。Windows 桌面實現另行安排，但 Rust 核心、CLI、格式規範及測試必須維持跨平台。

**自主研發的重點：** 數據共享與結構版本、跨結構內容身份、引用解析、可編輯的形態映射、操作與形態組合規範。文件壓縮、SQL、Unicode、文字塑形、圖形渲染及成熟格式解析優先復用既有實現。

## 04｜數據存儲：每個字可調用，但不逐字建表

### 4.1 不可變字節、可變身份、獨立語境

邏輯上，每個字或任意連續範圍都可被定位。物理上，連續文本按 UTF-8 字節片段保存。索引記錄偏移及長度，不為每個字創建 UUID 或 SQL 行。圖片和媒體以內容哈希存儲，同一份二進制可以由多個結構引用。

必須區分三種身份：

- `BlobId`：不可變字節的內容哈希。相同字節可以去重。
- `OccurrenceId`：內容在某個結構中的出現身份。即使兩處文字完全相同，也不能據此斷言它們是同一個語義對象。
- `RevisionId`：某個提交的歷史身份，包含結構根、父版本及必要的固定依賴信息。

例如兩篇不同作者的文章都包含「森林」，底層字節可能共享，但作者、證據、引用和修改行為保持獨立。普通複製可共享物理字節，卻不能默認建立實時同步關係。

### 4.2 建議的存儲實現

第一版選擇 SQLite 事務型本地存儲。小型文本和結構對象保存在同一個 SQLite 數據庫；媒體與大型文件以哈希命名存於對象目錄。哈希採用 BLAKE3 作為初步選型，對象編碼有類型及版本前綴，校驗時核對長度與哈希。M0 實驗先將文本及結構全部寫入 SQLite，避免在尚無性能數據時提前處理跨文件提交。

文本採用 Piece Table 思想：初始文本與追加文本由片段引用組合。結構使用持久化樹（Persistent Tree），共享不變子樹；新版本只寫入新數據和受到修改的節點。第一階段允許採用簡單的片段向量作為正確性基準，與平衡 Piece Tree 比較，不同時開發 Rope、CRDT 和多套生產存儲引擎。Git 的內容尋址、VS Code 的 Piece Tree 是成熟參照。[5–6]

分段策略由實驗選擇：先比較 4、16、64 KiB 的長文本片段以及按編輯批次追加的方案；合併相鄰且連續的引用，避免碎片化。全局按字符去重通常不划算；跨獨立導入的近似文件去重屬於後續優化，不承諾首版自動識別任意文本中重複的小片段。

### 4.3 Unicode 和編輯位置

存儲層以字節位置為準，界面層以 Unicode 擴展字素簇處理使用者感知的字符，Swift FFI 顯式轉換 NSRange/UTF-16 與 UTF-8 偏移。拒絕非法 UTF-8 邊界、拆分代理對和非法字素範圍的編輯。原始字節不因搜索正規化而改變；繁簡轉換、Unicode 正規化只用於派生內容或索引視圖。測試涵蓋中英文、組合重音、Emoji、CRLF、輸入法組字及雙向文字。[7]

### 4.4 初步 Rust 接口（規範草案）

```rust
struct BlobId([u8; 32]);
struct Span { blob: BlobId, start: u64, len: u64 }
struct OccurrenceId(Uuid);
struct NodeId([u8; 32]);
struct RevisionId(Uuid);

// 不可變節點；邏輯出現身份與物理內容哈希分離
struct Node {
    occurrence: OccurrenceId,
    kind: NodeKind,
    props: Properties,
}
enum NodeKind {
    Text(Vec<Span>),              // M0；之後可升級持久化 piece tree
    Asset(BlobId),
    Number(TypedNumber),
    Container(Vec<NodeId>),       // 順序；可引用共享子樹
    Opaque(BlobId),               // 未理解的原始格式數據
    Embed(ReferenceId),
}
struct Revision {
    id: RevisionId,
    parents: Vec<RevisionId>,
    root: NodeId,
    dependency_snapshot: DependencySnapshotId,
    schema_version: u32,
    created_at: i64,
}
```

示例省略部分型別和錯誤處理，不是可直接編譯的 Rust 程序。節點編碼需確定性序列化、固定版本、明確數值及字段順序。不能將不穩定的語言內部記憶體布局直接當成持久化格式。

## 05｜文檔是結構，版本是可恢復狀態

### 5.1 V1、V2、V3 如何存儲

```text
Data A = 技術
Data B = 影響
Data C = 知識的形成。
Data D = 決定

V1 root -> [ A, B, C ]
V2 root -> [ A, D, C ]
V3 root -> [ C 的選區, 其他新增內容, A, B ]
```

這只是示意；真實存儲以字節片段和結構節點為準，不會預先做語義切詞。未變動數據及可共享節點只保存一次。創建分支只需建立新的分支指針，修改時寫入新的不可變節點。任何版本都可從自身的根節點恢復，不需要從最初版本逐次重播編輯日誌。

### 5.2 保存與事務

單寫者模型：每次提交提供 `expected_revision`。引擎檢查分支是否仍指向預期版本，校驗所有數據引用與節點，再在同一 SQL 事務內寫入新對象、新版本及分支指針。失敗全部回滾，過期修改返回衝突，禁止靜默覆蓋。撤銷和恢復生成新的提交，保留此前歷史。

輸入法組字及單次鍵入可以在內存中合併編輯；穩定輸入後定期保存，重要節點由使用者命名固定。按鍵事件本身不必永久保存為一個歷史版本。初期採用本地單寫者，跨設備協同編輯與 CRDT 不作為先決條件。需要合併時先用三方比較並明確顯示衝突。

### 5.3 固定歷史與跟隨引用

一般分支編輯互相隔離。固定歷史版本必須能精確恢復當時的依賴狀態：提交記錄跟隨引用在該時間點解析到的版本；歷史查看默認使用已固定的解析結果。工作中可以選擇重新解析到最新來源，並生成新提交。導出記錄包含源版本、依賴版本、形態規則版本及輸出哈希。

### 5.4 歷史累積和垃圾回收

數據增長不可能被完全消除。新內容、索引與結構元數據都有成本。以所有保留分支、固定版本、引用、未完成事務、備份保留點為根做可達性掃描。先提供 `gc --dry-run`，顯示可清理對象與大小；只有使用者授權後才能清理不可達對象。可恢復的歷史版本不能被當成普通緩存刪除。外部媒體刪除之前須再次核對引用，並與寫入操作互斥。

## 06｜內容定位、引用及知識關係

### 6.1 定位模型

跨格式尋址借鑒 W3C Web Annotation Data Model 的文本位置和原文上下文選擇器。[8] 原生內容使用結構出現 ID、版本及文本區間；外部文件使用源身份、文件版本指紋、原生對象 ID、結構路徑及前後文。地址示例：`can-content://workspace/<workspace-id>/ref/<reference-id>`（擬議協議）。

| 媒介 | 可定位內容 |
| --- | --- |
| 文本 | 任意有效的字符範圍、段落、章節或全文 |
| PPTX | 演示、幻燈片、圖形、文本範圍、備註 |
| XLSX | 工作表、單元格、區域、命名區域 |
| PDF | 頁面、文字範圍、頁面區域 |
| 圖片/音視頻 | 區域、時間段、原始媒體 |

原生編輯事務維護選區映射。外部文件發生修改時，依次嘗試原生 ID、結構對應、原文與上下文匹配。返回 `Resolved / Ambiguous / Missing / Inaccessible`。只有唯一且滿足驗證條件的匹配可自動重綁；歧義必須請使用者確認。文件哈希不等於文件身份，不能將同內容的兩個獨立文件自動合併。相對路徑、文件系統身份與人工重定位配合使用。

### 6.2 引用的三種基本方式

| 方式 | 行為 |
| --- | --- |
| Independent copy | 物理數據可共享，邏輯內容獨立，後續修改不互相影響 |
| Pinned reference | 固定指定來源及版本，不因未來修改而改變 |
| Live reference | 明確指定可跟隨的來源分支；工作視圖可顯示更新，提交時固定解析版本 |

派生（摘要、翻譯、重新論證）是一種來源關係，不等同於實時引用。默認嵌入內容在目標視圖只讀；用戶可選「編輯來源」或「轉為獨立副本」，避免跨文檔的意外修改。嵌入依賴圖必須阻止循環展開；一般語義關係允許有環。

### 6.3 用戶自定義知識關係

以可版本化的關係記錄保存 subject、predicate、object、context、author、evidence。關係類型可由使用者命名；同一內容可出現在不同分類體系與相互矛盾的觀點中。集合只是有序或無序引用的組合，不必複製內容。關係資料屬於權威數據，不可因清除索引而丟失。來源與派生記錄參考 W3C PROV-DM。[9]

## 07｜形態轉化：真正的自主研發核心

### 7.1 三類轉化及其邊界

| 類型 | 示例 | 執行方式 |
| --- | --- | --- |
| 視圖轉化 | 同一表格數據呈現為圖表 | 不改源數據，按需投影 |
| 結構轉化 | 文章的段落重新組成演示文稿 | 生成新結構，保留數據引用及布局 |
| 語義轉化 | 摘要、翻譯、論證重寫 | 生成派生內容，記錄來源、規則及模型；允許拒絕 |

視圖切換不進行 DOCX → PPTX → XLSX 文件鏈式轉換。系統直接通過內容 API 取得所需數據，交由形態實現渲染。在導出或與外部應用交換時才將結構實體化成標準文件。當目標形式不具備表達源信息的能力時，保留源信息並產生轉化報告；不承諾無損逆向。

### 7.2 Form 定義與運行

Form 是一份可版本化的配置，描述輸入類型、選擇規則、布局、允許操作以及輸出格式。配置不憑空提供公式、排版或圖形能力；它組合已經註冊的可執行能力。

```yaml
schema: can.form/v1
id: presentation-basic
version: 1
inputs: [text, image, number, table]
selection: current-structure
layout:
  type: canvas-sequence
  aspect_ratio: '16:9'
capabilities: [text-edit, image-place, move, resize, reorder, playback]
write_policy: explicit
exports: [pptx, pdf]
```

首版只註冊三種原生形態：連續文本、基礎表格、序列畫布（演示）。PPTX 需要固定頁面；頁面是演示形態的布局約束，並非源數據的必要屬性。後續加入時間、地理、關係和使用者自定義形態。Form 配置持久化，UI 實例和臨時渲染緩存可隨時釋放。

### 7.3 可編輯視圖如何反向寫入

每個渲染對象返回其 `OccurrenceId`、來源範圍及允許的編輯操作。運行時接收操作命令並建立一個可驗證的變更集。文本輸入修改源出現對象；移動或縮放畫布元素只改當前形態布局；表格數值改動寫入其已明確映射的源數據。聚合結果、摘要、圖表等不能唯一逆向映射的內容不允許直接覆寫來源，可建立新的派生值或由使用者明確選定來源。

```rust
trait FormRuntime {
    fn project(&self, revision: RevisionId, form: &FormSpec,
               viewport: Viewport) -> Result<Projection>;
    fn plan_edit(&self, hit: ObjectRef, action: UserAction,
                 expected: RevisionId) -> Result<ChangeSet>;
}
```

投影不要求所有源媒介轉入同一個大而全的 AST；可以使用有類型的內容對象與原生格式適配器，保留不透明對象。視圖按需讀取、對可見區域渲染，依靠依賴圖使局部修改只失效相關結果。緩存鍵至少包含版本、Form 版本、依賴解析、渲染環境及視口。

### 7.4 能力組合的實現路徑

v0.1 使用 Rust 及 Swift 內置操作註冊表；每個能力聲明 ID、輸入類型、輸出類型、權限、是否可逆、所需資源與版本。v0.2 開放可讀 Form 配置，允許使用者組合已提供的能力。v0.3 評估 WASM 或獨立進程插件，使用受控文件、網絡與資源權限，不直接載入來源未知的原生動態庫。CAN HUB 可提供外部模型、OCR 或專業引擎，並不替代本地基本能力。

模擬 Excel 的網格與計算方法、模擬 Word 的排版方法、模擬 PowerPoint 的演示方式，都不意味著重新實現對應商業產品的所有功能。已有引擎可按需調用；是否內置取決於延遲、兼容、許可、隱私及總資源成本。

## 08｜跨格式兼容：保留原生結構

OOXML（ECMA-376）由 OPC 文件包及 WordprocessingML、PresentationML、SpreadsheetML 等格式構成。現有 CAN WORD 的 OPC、ZIP、Relationships 和部分 XML 校驗能力可復用，但格式專用主部件判斷和容量限制必須重構。[10–11]

### 8.1 導入方式

外部文件分為只讀索引與納入管理兩條路線。只讀索引不創建權威副本；納入管理時保存原始文件或原始部件的可校驗快照，並建立內容位置映射。已有複雜格式的原始數據、樣式、媒體和未知擴展不能因投影而丟失。帶宏、數字簽名、加密等尚不支持的文件應明確拒絕修改或只讀處理；不執行其中代碼。

### 8.2 原生保存策略

新建文件使用生成器；已導入文件使用原始包保留與局部修改。無修改的保存或原樣導出應直接復用完整原始字節。修改一個文本框時只修改相關 XML 部件及必要關係，保留其他未修改部件；不承諾整個 ZIP 字節相同，因壓縮和封裝可能重寫。若存在無法安全更新的依賴或未支持屬性，拒絕修改或提供明確的降級預覽，而非靜默丟棄。

| 格式 | 首版目標 | 後續 |
| --- | --- | --- |
| MD | 原生編輯、導入/導出、完整文本版本 | 擴展互操作規範 |
| DOCX | 保留現有能力，文本範圍引用，逐步增量回寫 | 更精確原生版式、複雜表格、字段 |
| PPTX | 文本及圖片提取、基礎可編輯演示導出；再實現局部回寫 | 母版繼承、裁剪、組合、圖表、動畫的高保真測試 |
| XLSX | 只讀提取數值、公式及緩存值，引用區域；基礎新建輸出 | 局部回寫與公式求值、依賴更新 |
| PDF | 讀取、定位、引用；與 CAN PDF 交換 | 共享高級處理能力 |

公式文本與上次計算結果必須分別保存；未提供公式求值器前不能把緩存值當作已重新計算。對 PPTX 複雜對象區分能否提取、渲染、編輯及原始保存四項能力。無法準確渲染但能保留的對象，以明確占位和警告顯示，不將其誤稱為完整兼容。測試中文/英文混排、缺失字體、文本自適應、母版及頁面尺寸。

### 8.3 開源復用候選與選擇順序

| 能力 | 候選 | 決策 |
| --- | --- | --- |
| OPC / XML | 現有 `zip`、`roxmltree`；`quick-xml` 候選 | 保留現有解析器，只有性能或局部回寫需要才增加依賴 |
| PPTX / DOCX 標準 | ECMA-376、Microsoft Open XML 文檔 | 對照規範及測試，不需要內置 .NET |
| PPTX 生成 | 自有 OOXML 生成器；PptxGenJS 作對照或可選外部生成器 | 首版僅支持可編輯文本、圖片、基本形狀；不依賴 Node 常駐 |
| XLSX 讀取 | `calamine` | 候選；固定測試結果後引入 |
| XLSX 生成 | `rust_xlsxwriter` | 候選；生成新文件，不等同原生往返編輯 |
| 複雜渲染對照 | Microsoft Office（有合法安裝時）、LibreOffice | 獨立測試工具，不默認打包整套套件 |
| macOS 原生 | TextKit / CoreText / CoreGraphics / ImageIO / PDFKit | 優先復用 |

所有候選需在引入前核對實際版本、許可證、傳遞依賴、發布體積和測試結果；此白皮書不聲稱已編譯或評估它們。已存在的現有庫不因重構而盲目替換。

## 09｜索引與按需調用

權威數據、來源、結構和關係屬於核心存儲；搜索索引是可重建的派生數據。第一版使用 SQLite FTS5、文件元數據、內容範圍和反向引用表，不引入向量庫。FTS5 trigram 對少於三個 Unicode 字符的全文匹配存在限制，因此中文短詞和單字查詢需有明確的精確匹配後備（受範圍限制的掃描或自定義分詞器），不可假裝默認索引能覆蓋所有中文查詢。[12]

索引按文件指紋和版本更新，源修改後僅重建受影響部分。默認只索引當前工作分支和授權外部文件，歷史版本按需搜索。每條結果包含源身份、版本、原文位置及匹配原因；索引中的重複匹配可按來源/版本聚合，但不刪去原始語境。使用者可自定義排序、範圍及關係過濾。語義檢索後續由 CAN HUB 提供，模型輸出不能作為唯一證據。

文件監測採用系統事件或 `notify` 候選，網絡掛載與外部批量替換需定期掃描補充。不可把實時索引更新當作已保存的內容修改。NAS 上的文件可被索引，但 SQLite WAL 數據庫不得由多個設備經 SMB 共同打開；跨設備通過服務 API 或完整校驗的快照交換。[13]

## 10｜持久化、恢復與安全

```text
workspace/
  workspace.json          # 版本與工作空間身份
  content.sqlite          # 權威對象、結構、引用、版本
  objects/ab/<hash>       # 大型不可變對象（按需引入）
  forms/                  # 版本化形態配置
  index/                  # 可重建搜索數據
  cache/                  # 可刪除預覽、縮略圖、渲染結果
```

M0 SQLite 建議表：`blobs(hash, bytes, size, codec)`、`nodes(hash, encoding)`、`revisions(id, root_hash, ...)`、`revision_parents(child,parent,ord)`、`branches(id, head, name)`、`references`、`dependency_snapshots`、`relations`、`sources`。不可變對象的內容禁止 UPDATE；分支指針可更新。實際 DDL 應在 M0 ADR 中確定字段、外鍵和編碼版本。

大型對象後續用臨時文件寫入、校驗、同步落盤、原子重命名，再提交 SQLite 引用；跨存儲無法依靠單一 SQL 事務，需有可重試的孤立文件回收和故障恢復規則。權威數據提交用持久化配置，將崩潰恢復納入測試。所有路徑限制在已授權的工作空間；防止 ZIP 路徑穿越、XML 外部實體、壓縮炸彈、超大圖像、嵌入腳本、外部連接自動下載與符號鏈接越界。

現有 CAN WORD OPC 實現曾採用 64 MiB 包與解壓上限、4096 部件及 XML 大小限制；藝術演示可能超過該上限。必須改為按部件與總體資源預算限制、延遲媒體讀取，不能直接取消安全限制。對外部文件和插件使用最小權限。

### 可攜帶性規範

公開 `can.workspace/v1` 交換規範：JSON manifest、版本化 JSONL 記錄、哈希對象和依賴關係。備份包含權威數據與全部被保留版本可達的對象；外部引用若需要離線恢復，提供經授權的嵌入源快照，否則在 manifest 中明示缺失依賴。使用 SQLite backup API 或一致性快照，而非在程序運行時直接複製單一 `.sqlite` 文件。提供 `verify`、`pack`、`restore` 命令及格式文檔。使用者可以選擇按當前版本或全部保留歷史批量導出普通文件。

## 11｜現有 CAN WORD 重構計劃

### 11.1 已核對的工程基礎

倉庫：[canhe0305/CAN-WORD](https://github.com/canhe0305/CAN-WORD)。此前讀取的 main 分支 README 描述 Rust 核心、macOS Swift/AppKit、OOXML、CLI/MCP 及約 3 MB 應用包；實際讀取的 `document-core/src/lib.rs` 使用 `Arc`、路徑複製的區塊樹及帶 revision 的 snapshot，`ooxml/src/opc.rs` 有 ZIP、XML 和關係校驗，但主文件類型固定為 Word。`WorkspaceView.swift`、`WritingDocument.swift` 以文檔和分頁為中心。README、較早 STATUS.md 描述的成熟度存在時序差異，全部能力需以當前 checkout 的編譯和測試為準。

| 現有路徑（`can-word-m0-m1/` 下） | 行動 |
| --- | --- |
| `crates/document-core` | 保留既有編輯測試與 UTF-16 處理；先通過適配器接入新的 content API，避免同時存在兩套權威文本 |
| `crates/format` | 保留 Markdown 解析、序列化和兼容能力；Markdown 不再是所有媒介的唯一權威模型 |
| `crates/ooxml` | 先抽取通用 OPC 層，再加 PresentationML 和 SpreadsheetML 模組 |
| `crates/layout` | 保留分頁；作為可選形態能力而非根數據模型 |
| `crates/engine-ffi` | 新增工作空間句柄、選區、版本、投影與事務接口 |
| `crates/cli` | 新增 content 子命令與 JSON 結果，舊 `canword` 命令保留兼容 |
| `apps/desktop` | 保留 Swift/AppKit、原生文本渲染及現有導出；增加連續編輯、歷史、形態切換 |
| `can-manifest.json` | 新能力穩定後註冊 `can-content`；舊 ID、URL scheme、文件關聯與遷移保持兼容 |

不要先重命名整個 GitHub 倉庫或搬動所有路徑。先建立重構分支，鎖定基線 commit、CI 測試與產物，再新增模組。M2 通過後才安排產品更名及文件遷移。不得自動刪除舊工作空間。

### 11.2 目標最小目錄

```text
can-word-m0-m1/
  crates/content/
    src/lib.rs
    src/store.rs
    src/structure.rs
    src/edit.rs
    src/reference.rs
    src/index.rs
    src/form.rs
    src/portable.rs
    tests/
  crates/document-core/   # 既有
  crates/ooxml/           # 既有
  crates/format/          # 既有
  crates/layout/          # 既有
  crates/engine-ffi/      # 既有
  crates/cli/             # 既有
  apps/desktop/           # 既有
  docs/can-content/
    WHITEPAPER.md
    ADR-001-store.md
    SCHEMA.md
    TEST-MATRIX.md
```

新增模組內部按職責分離；除非有編譯隔離、獨立發布或穩定 API 的實際需要，不拆成十多個新 crate。

## 12｜開發者 API 與 CAN HUB

CLI 是最早的可驗收界面，與 GUI 和 MCP 調用同一個 Rust 核心。初期可在現有 `canword` 中以 `content` 子命令實驗，產品更名後提供 `cancontent` 入口。下列是擬議命令，非已有實現：

```bash
canword content init ./demo
canword content import ./demo ./research.md --json
canword content read ./demo --branch main --json
canword content edit ./demo --branch main --expected REV --patch patch.json
canword content checkpoint ./demo --name V1
canword content branch ./demo --from V1 --name lecture
canword content diff ./demo --from V1 --to V2
canword content search ./demo '分類' --json
canword content reference ./demo --source selection.json --target target.json --mode pinned
canword content project ./demo --branch lecture --form presentation-basic
canword content export ./demo --branch lecture --format pptx --out lecture.pptx
canword content verify ./demo
canword content pack ./demo --out backup.canpack
canword content restore backup.canpack --out ./restored
canword content gc ./demo --dry-run
```

CLI 必須具備明確退出碼：成功、輸入錯誤、衝突、權限拒絕、未支持操作、損壞數據。JSON 有 schema version；錯誤包含機器可讀代碼與使用者可讀說明。選區使用字節範圍或結構錨點，包含來源版本。

CAN HUB 後續通過本地 IPC/MCP 發現 `content.search`、`content.resolve`、`content.preview_edit`、`content.apply_edit`、`content.export` 等能力。遠程寫入須提交 expected revision、作用範圍、授權及可預覽變更集。Agent 操作留下來源記錄，不能默認掃描所有磁盤或把內容發給雲模型。基本編輯、版本、全文搜索與導出離線可用；CAN HUB 負責可選的模型和跨設備服務。不得經共享 NAS 直接多機寫入同一 SQLite 數據庫。

## 13｜研發里程碑及交付門檻

| 階段 | 必須完成 | 明確不做 | 通過條件 |
| --- | --- | --- | --- |
| M0：共享數據原型 | SQLite 存儲、Span、不可變節點、版本及分支、CLI、Unicode 測試 | GUI 改版、PPT、AI | 精確恢復 1000 版本，分支隔離，崩潰不破壞已提交版本 |
| M1：內容與索引 | 選區身份、三種引用、反向索引、來源追蹤、備份/恢復、GC 預覽 | 向量庫、跨設備寫入 | 引用可定位，歧義不靜默綁定，清除索引不丟權威關係 |
| M2：接入 CAN WORD | FFI、原生連續文本、版本切換、分支、舊數據導入與回退 | 重寫 Swift UI 框架 | 現有核心測試無退化，端到端寫作及舊文檔導出通過 |
| M3：形態轉化及 PPTX | 文本、基礎表格、序列畫布、編輯映射、可編輯 PPTX 新建導出 | 完整 PowerPoint 克隆 | 三形態共享內容；普通切換不生成文件；PPTX 在對照軟體正常打開 |
| M4：跨格式兼容 | PPTX 原始包局部回寫、XLSX 讀取與區域引用、導入映射、格式診斷 | 完整動畫與高級公式 | 無修改原始字節一致；局部修改只影響必要部件；未支持對象保留或拒絕 |
| M5：可組合環境 | Form 規範、能力註冊、自定義布局規則、關係檢索 | 任意原生插件、強制 AI | 使用者組合已有能力形成新形態；規則可導出、可復現 |
| M6：CAN HUB | 授權 API、可選外部能力、跨設備快照與檢索 | 無界限自動同步、裸 DB 共享 | 離線仍可獨立使用，遠程修改具衝突檢查及審計 |

M0–M3 為首個可用產品的必需路徑，PPTX 導出不拖到全部研發結束後才做。每個階段獨立通過後再擴大範圍。若 M0 性能不足，優化存儲與結構算法，而不是用新 UI 遮蔽問題。

## 14｜驗收、性能與研究實驗

### 14.1 功能與可靠性硬門檻

- T01：隨機文本編輯與普通字符串參考模型逐次比較；至少 10,000 次插入/刪除/替換，結果完全一致。
- T02：中英混排、組合字符與 Emoji 選區合法，跨 UTF-8/UTF-16 映射一致。
- T03：1000 次局部提交與 10 個分支；每個保留版本可精確恢復，修改一個分支不影響其他分支。
- T04：固定引用不變、跟隨引用按規則更新、獨立副本保持獨立；循環嵌入拒絕。
- T05：移動、重命名、重排、刪除、重複原文和外部文件修改均有對應狀態；歧義不得自動改綁。
- T06：在提交各階段模擬程序退出、磁盤滿、失敗寫入及過期 revision；完整已提交版本仍可讀。
- T07：重建所有搜索索引及清除緩存，不影響權威內容、版本、來源及關係。
- T08：備份後在空目錄恢復，版本根、對象哈希、固定依賴、導出內容全部相符。
- T09：三種形態對共享內容的可寫映射符合規則；無歧義逆向才允許回寫；形態切換不寫中間 Office 文件。
- T10：原生 PPTX 導出包含可編輯文本框和圖片，使用 PowerPoint/LibreOffice 實測打開；複雜往返測試分別測視覺、可編輯性及部件保留。
- T11：惡意 ZIP/XML、超大媒體、非法路徑、循環引用、未授權 Agent 操作均被安全拒絕。
- T12：所有現有 CAN WORD 回歸測試，遷移在副本上完成並可回退。

### 14.2 基準測試方案

測試使用 release 構建、相同機器與相同語料，報告 OS、CPU、內存、編譯器、commit、測試腳本、數據集與 p50/p95。比較普通全文快照、現有 CAN WORD 版本核心、M0 片段向量及後續平衡 Piece Tree。語料包含 1 萬字中英混排、100 KiB 長文本、1 MiB 長文本、100 份文檔、含重複與獨立圖片的演示。分別測試局部替換、追加、重排、大段粘貼、全篇替換、導入獨立文件及跨分支共享。

| 指標 | 初步目標（非實測） |
| --- | --- |
| 100 KiB 文本局部編輯與版本切換 | 編輯 p95 ≤ 20 ms（不含磁盤持久化）；已打開工作空間版本切換 p95 ≤ 100 ms |
| 形態切換 | 已加載的普通文本/基礎表格初步可見結果 p95 ≤ 100 ms；大媒體另計 |
| 1000 次局部替換的增量存儲 | 權威數據、結構、版本及索引總體積至少小於全文快照基準；爭取 ≤ 20%，以實測決定 |
| 全文替換與獨立內容 | 報告最壞情況；不要求不可實現的去重比例 |
| 崩潰與歷史恢復 | 已確認提交零丟失；保留版本恢復精確 |
| 資源成本 | 同時報告 app 包、依賴、可選服務、工作空間、索引、緩存、峰值 RSS、空閒 CPU |

3 MB 現有包大小作為參考基線，不作為不可違反的目標。100 ms 指標適用於指定工作負載，冷啟動、首次導入和 PPTX 導出另行測試。轉化低成本首先以交互延遲、數據副本數、依賴數和兼容成本衡量，而不以刪掉必要能力來製造小包。

### 14.3 研究問題與對照實驗

RQ1：共享的不可變數據與結構版本是否能降低長期創作的存儲、恢復和重組成本？RQ2：跨格式可尋址引用與形態投影是否能減少研究工作中重複粘貼與版本分叉的負擔？RQ3：用戶自定義形態及關係能否在不增加日常知識管理負擔的情況下擴展工作方式？

分別比較普通 Office 文件版本、文件級知識庫、CAN CONTENT 原型；使用相同任務（研究提案、演講、分類資料），記錄操作次數、完成時間、來源追溯成功率、存儲體積、錯誤與主觀負擔。保留原型未達標的負面結果。這也是將技術哲學轉化為可檢驗軟體研究的方法。

## 15｜立即執行的開發任務（交給 AGY / Codex）

**只執行 M0；不要一次實現整份白皮書。**

| Task | 實際工作與交付 |
| --- | --- |
| T0 | 檢查 `git status`、當前分支、Cargo.toml、現有測試、FFI 和編輯核心。保留用戶未提交修改；不得重置、清除或覆蓋。記錄基線 commit 與現有測試結果，基線失敗要先報告。 |
| T1 | 在確認工作樹安全後建立 `refactor/can-content`；將白皮書放入 `docs/can-content/WHITEPAPER.md`。新增 `ADR-001-store.md`，比較片段向量、平衡 Piece Tree、現有 Arc 樹，確定 M0 編碼及 ID 語義。 |
| T2 | 新增 `crates/content` 並接入 Cargo workspace。實現 `BlobId`、`Span`、UTF-8 邊界檢查、對象校驗、片段拼接與替換；先有內存參考模型。 |
| T3 | 實現 SQLite schema、單寫者事務、不可變對象、版本、分支及 `expected_revision`；舊文檔引擎暫不改寫。 |
| T4 | 實現 CLI `content init/import/read/edit/checkpoint/branch/diff/verify`；所有操作在測試目錄完成，不修改外部輸入文件。 |
| T5 | 實現 T01–T03 及 T06 的 M0 子集：隨機編輯、Unicode、分支、1000 版本、過期 revision、故障注入。未實現的功能測試明確標為 not-run，不得偽報。 |
| T6 | 編寫 benchmark，比較全文快照與共享片段；統計完整 SQLite 主庫、WAL、索引及必要對象大小，產出 CSV/JSON 和測試報告。 |
| T7 | 運行現有 CI / Rust fmt / clippy / test / release build，記錄不支持的本機平台及缺失工具鏈。只在通過後提交 M0，提供可重現命令與變更清單。 |

### 可直接複製給開發 Agent 的指令

```text
Read docs/can-content/WHITEPAPER.md (or the supplied CAN CONTENT whitepaper).
Work on the existing CAN-WORD repository, preserving all existing user changes.
Implement milestone M0 only. Do not rename the repository, rewrite the desktop UI,
add AI, or build Office editors yet.

Inspect the current Cargo workspace and establish a tested baseline. Create a
refactor/can-content branch only if it is safe to do so. Add a single content
crate with immutable UTF-8 blobs, span-based edits, revision roots, branch heads,
SQLite transactions, conflict checks, and a headless CLI. Preserve all existing
CAN WORD APIs and behavior. Start with a correct reference representation;
benchmark it against the existing tree and full snapshots before optimizing.

Implement randomized edit equivalence, Unicode boundaries, 1000 revisions,
10 branches, stale-revision rejection, and crash/reopen tests. Report actual
storage bytes, p50/p95 latency, peak memory, and dependency/build changes.
Use synthetic fixtures first; never overwrite source documents.

Deliver source changes, ADR, schema, tests, benchmark script/results, commands
for reproduction, and an explicit list of blockers and unimplemented features.
Do not claim a pass without executing the test. Stop after M0 and report results
before M1 is authorized.
```

M0 的結果是下一輪決策的依據，而不是承諾某種高性能數據結構必定成功。若測試顯示元數據成本超過節省，應調整分段、持久化結構或小型內容策略。不要將首版的試驗性 SQLite schema 當作不可更改的永久格式。

## 16｜決策、風險及待驗證事項

| 風險 | 應對 |
| --- | --- |
| 逐字拆解造成索引膨脹 | 字符可選、字節片段存儲，對照分段策略 |
| 重複數據與語義身份混淆 | 哈希、出現 ID、版本 ID 分離 |
| 共享引用意外改動歷史 | 固定/跟隨/獨立模式；歷史依賴固定 |
| 形成新的數據牢籠 | 公開交換規範、獨立恢復工具、普通格式導出 |
| 轉化損失語義或版式 | 保留源，提供能力矩陣和診斷，拒絕不安全回寫 |
| 包與內存膨脹 | 測量總成本、復用原生能力、延遲加載；不為體積犧牲必要能力 |
| 多端同步破壞數據 | 初期單寫者；通過服務與版本交換而非裸 SQLite 網絡共享 |
| 過度自定義增加操作負擔 | 默認普通寫作，進階關係與形態按需使用 |
| 自主研發範圍失控 | 一個 crate、逐階段驗收；先測核心，再增加格式能力 |

本文件的 SQLite、BLAKE3、Span + 持久化樹、單寫者、macOS-first、M0 CLI 優先、Form YAML 與性能門檻均為本輪提出的工程選擇，並非既有實現或不可更改的決議。實際倉庫未於本輪修改、編譯或運行；先前檢查為文檔和部分源碼級閱讀。兼容率、性能、存儲節省、應用包尺寸和研究創新均需經實驗確認。

## 17｜參考資料及技術規範

以下為設計依據與候選參照，並非全部需要加入運行時的依賴。

1. Kay, A. & Goldberg, A. (1977). Personal Dynamic Media. *Computer*, 10(3), 31–41. DOI: [10.1109/C-M.1977.217672](https://doi.org/10.1109/C-M.1977.217672).
2. Engelbart, D. C. (1962). *Augmenting Human Intellect: A Conceptual Framework*. SRI. 歷史參照。
3. Ink & Switch. [Malleable Software](https://www.inkandswitch.com/malleable-software/).
4. Ink & Switch. [Patchwork: Version control for everything](https://www.inkandswitch.com/patchwork/notebook/2024-version-control/).
5. Chacon, S. & Straub, B. *Pro Git*: [Git Internals — Git Objects](https://git-scm.com/book/en/v2/Git-Internals-Git-Objects).
6. Microsoft. [vscode-textbuffer](https://github.com/microsoft/vscode-textbuffer).
7. Unicode Consortium. [UAX #29: Unicode Text Segmentation](https://www.unicode.org/reports/tr29/).
8. W3C. [Web Annotation Data Model](https://www.w3.org/TR/annotation-model/), Recommendation, 2017.
9. W3C. [PROV-DM: The PROV Data Model](https://www.w3.org/TR/prov-dm/), Recommendation, 2013.
10. Ecma International. [ECMA-376: Office Open XML File Formats](https://ecma-international.org/publications-and-standards/standards/ecma-376/).
11. Microsoft Learn. [PresentationML document structure](https://learn.microsoft.com/zh-cn/office/open-xml/presentation/structure-of-a-presentationml-document).
12. SQLite. [FTS5 Extension](https://sqlite.org/fts5.html).
13. SQLite. [Write-Ahead Logging](https://www.sqlite.org/wal.html)；[SQLite Over a Network](https://www.sqlite.org/useovernet.html).
14. CAN SERIES. [CAN-WORD source repository](https://github.com/canhe0305/CAN-WORD).

---

**結論**

CAN CONTENT 的首個自主技術成果應是一個能將數據持續保存、結構版本低成本演化、內容按需調用的 Rust 引擎；第二個成果是能將同一批數據組合為可編輯的不同形態的運行時。現有 CAN WORD 是第一個實際的使用入口。CAN HUB 則提供可選的外部能力。

我們應先證明共享數據與結構版本確實成立，再通過原生編輯和 PPTX 交付證明形態轉化具有實用價值。知識可以持續積累，而使用者不必因此維護大量重複文件，也不必受制於既有軟體分類。
