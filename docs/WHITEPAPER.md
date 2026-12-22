> 使用者提供的原始白皮書，原文照錄（表格在貼上時已攤平成逐行）。實作與它不同之處見 README「與白皮書不同之處」。

CAN CONTENT v1.0 终版工程白皮书
文档版本：v1.0 Final（Rev 2，架构审计定稿版 / Claude Code 实施基准）
定位：本地离线优先、纯净纯文本正文与轻量投影幻灯片解耦的桌面工作台
技术栈：Tauri 2 + Rust + TypeScript（MIT / Apache-2.0 兼容许可体系）
1. 产品定位与 v1.0 硬性边界
CAN CONTENT 是一款运行于桌面端的本地工作台，将分散在商业办公格式（.docx、.pptx、.pdf）中的文本与媒体资产一次性解包、去重并收敛为标准纯文本资产，支持在同一项目目录内持续完成长文读写、版本管理、图解绘制、幻灯片演示与单向导出。架构设计延续 Local-First Software 与 File Over App 的文件主权原则，确保用户在离开本软件后仍完整拥有干净、可读、可迁移的纯文本文件。
为避免长文与幻灯片强塞单文件引发的分页冲突、空白页与注释污染，v1.0 采用「纯净正文 main.md + 按需生成的轻量投影清单 slides.json」双文件解耦架构，并锁定以下 7 条硬性边界：
零 AI 介入：全部解析、去重、哈希匹配、版本比对与排版计算均为 100% 确定性本地离线算法，不接入任何大语言模型 API，不做自动摘要或 AI 改写。
零数据库依赖：不使用 SQLite、DuckDB 或任何外部索引库。AST 解析、段落哈希、资产引用扫描与差异计算全部在 Rust 内存中实时完成，磁盘零 .bak 与持久化缓存垃圾。
零外部 Git 依赖：内置单一追加写入的纯文本复合差异日志 .can-history.jsonl，用户无需安装或配置 Git。
零第三方私有语法：main.md 严格遵循标准 CommonMark / GFM 与标准相对路径引用，不注入隐藏块 ID、分页符 ---、HTML 排版注释或 Obsidian 私有语法（如 [[WikiLinks]]、![[embeds]]、强制 YAML front matter），天然兼容 Obsidian、VS Code、Claude Code 与 Gemini 的本地协作。
零数字半衰期：移除 TTL 过期倒计时机制，聚焦核心文档清理、读写与演示闭环。
零自由拖拽画布：幻灯片采用 5 套固定声明式网格布局、3 档有界字号（18pt 投影硬底线）与轻量对齐控制，禁止引入像素级自由拖拽 WYSIWYG 编辑器。
零 GPLv2 重型捆绑：禁止在安装包中捆绑约 195 MB 的 GPLv2 协议 Pandoc 二进制文件。
2. 磁盘目录规范与无锁生态互通
CAN CONTENT 以标准本地文件夹作为项目边界，一个完整项目仅包含以下 4 项纯文本与媒体结构：
main.md：项目唯一长文正文源文件，UTF-8 编码，100% 纯净 CommonMark / GFM，无任何幻灯片分页或排版标记。
slides.json：按需生成的轻量投影清单（UTF-8，排序键、2 空格格式化输出，确保行级 Diff 可读）。用户未进入幻灯片模式且未导入 .pptx 时不创建该文件。
_assets/：共享媒体与矢量图池，采用动静分离命名策略：
静态图片（导入或粘贴的 PNG/JPG/WebP 等）：按二进制内容 SHA-256 哈希命名去重（例如 img-a1b2c3d4.png）。
可编辑 Excalidraw 矢量图：创建时分配一次稳定文件名（例如 diagram-e5f6a7b8.svg）并内嵌 Excalidraw 场景元数据，二次编辑原地原子覆盖，避免修改图形导致 main.md 与 slides.json 发生级联重命名。
.can-history.jsonl：单一追加写入的双文件复合版本历史日志，原子同步追踪 main.md 与 slides.json 的历次快照差异。
无锁双向互通与防踩踏机制：
监听范围与过滤：Rust 后端使用 notify crate 监听 main.md、slides.json 与 _assets/，自动忽略 .git/、.obsidian/、.trash/ 及 .tmp、.swp、.part、~、.DS_Store 等临时文件。
原子保存适配与防抖：针对 Obsidian、VS Code 与 Claude Code 常用的 write -> rename 原子写入，采用 150ms 至 250ms 的单文件尾部防抖，在收到 Create / Modify / Rename 事件后重新读取目标路径。
自写回环阻断：Rust 内存维护 2 秒 TTL 的 RecentWriteRegistry(PathBuf -> sha256)。软件每次写入前登记目标路径与期望字节哈希，监听回调时计算磁盘文件哈希，命中登记值即丢弃，彻底消除内部保存触发的界面闪烁或循环重载。
半写 JSON 容错：外部工具流式改写 slides.json 导致临时解析失败时，保留内存上一份有效清单，绝不覆写磁盘，顶部显示非阻塞提示并在 250ms 后自动重试。
3. 核心功能模块规格
3.1 异构文档解包、分流导入与格式 X-Ray（按需触发）
只读解包引擎：
.docx 与 .pptx：使用 Rust zip 与 quick-xml 直接解析底层 OOXML 结构，提取标题、段落、列表、表格、超链接与内嵌媒体，剥离字体、字号与主题色噪点。
.pdf：通过 Apache-2.0 协议的 PDF.js 提取文本流与图片。扫描件、复杂公式、跨页合并单元格表格及矢量插图自动附加 lossy_warning 标记，仅在向导界面提示用户核对，绝不写入 main.md。
确定性三级去重管线：第一级对段落执行空白与格式标准化；第二级按段落级 SHA-256 哈希过滤完全一致段落；第三级通过滑动窗口分块（Shingling）与 Jaccard / LCS 相似度识别高度重合改写段并展示差异，由用户确认保留项。静态媒体按二进制 SHA-256 去重存入 _assets/。
混合目录分流规则（避免 .pptx 拍平毁损）：
当杂乱目录同时包含正文文档（.docx / .pdf）与演示文稿（.pptx）时，X-Ray 向导默认将 .docx / .pdf 合并写入 main.md，将 .pptx 解析为 slides.json 草稿页（origin: "imported_pptx"），保留原始分页顺序、图片引用与备注。
去重引擎在 main.md 与 .pptx 之间执行只读比对：命中的重合要点保留在 slides.json 中并自动挂接指向 main.md 对应段落的 source 指针。
仅在用户显式勾选「合并文本到 main.md」时才执行拍平，并在选项旁提示将丢失原有分页结构。
触发收敛与无数据库资产清理（GC）：
X-Ray 清理向导仅在首次打开杂乱多文件目录时弹出一次，日常使用完全隐藏，入口收纳于「项目设置（Project Settings）」。
在「项目设置 → 资产体检」中点击手动扫描时，Rust 使用 pulldown-cmark 解析 main.md AST（避开代码块误判），与 slides.json 的 media 字段取并集，并惰性扫描 .can-history.jsonl，将 _assets/ 文件清晰划分为三类：正在使用（不可删）、仅历史快照引用（默认不勾选，提示回滚影响）、彻底孤立（默认勾选可清理）。严禁后台静默删图。
3.2 日常极简单窗界面与三种起步方式
窗口架构：采用原生单窗口（Tauri decorations: true，macOS 可选 TitleBarStyle::Overlay），彻底摒弃多窗口与跨平台无边框毛玻璃 hack，避免多 WebView 导致的 100 MB 至 430 MB 内存膨胀。
日常主界面：默认直接进入极简阅读与写作视图，无常驻左侧体检或审计侧栏。顶部工具栏仅保留 5 项核心控制：文档 / 幻灯片视图切换、实时阅读时长与字数统计、Excalidraw 矢量画板入口、版本历史抽屉开关、项目设置与单向导出入口。
三种零摩擦起步方式：
1. 长文起步：打开已有 main.md 直接进入文档视图；切换至幻灯片视图时左侧展示内存实时解析的只读大纲选择器，添加第一页卡片后才懒创建 slides.json。
2. 杂乱目录起步：自动唤起一次性 X-Ray 分流向导，确认后生成干净目录结构。
3. 纯幻灯片快讲起步：点击「新建快速演示」直接进入幻灯片视图，新建卡片默认 mode: "standalone"，不生成空的 main.md；后续可在项目设置中一键「导出正文草稿到 main.md」。
3.3 双端持续协作与投影幻灯片规范（main.md + slides.json）
彻底取消在 main.md 中插入 --- 分页与 HTML 排版注释的做法。所有幻灯片顺序、布局、对齐、字号档位与提炼要点均独立存储在 slides.json 中，点击排版按钮绝不修改 main.md。
三种卡片模式（显式挑选，零猜测）
1. pick（直接勾入）：勾选 main.md 中的标题、列表、图片、引用块，或指定长表格行切片（slice: { "rows": "1-6" }）与代码块行切片（slice: { "lines": "10-28" }）直接上屏。正文修改且哈希确认后同步更新；同时保存 snapshot 文本作为源文件被删时的兜底渲染缓存。
2. distill（挂靠提炼，专治 200 字纯散文）：选中 main.md 中的长段落点击「新建幻灯片」，原文自动挂入该页演讲者备注（notes），画布中央由用户手写 1 至 3 条简短上屏要点（body），底层通过 source 绑定该段原文哈希。
3. standalone（独立页面）：不绑定 main.md 段落，自由承载封面、过渡页或纯演讲页，永不触发源文本漂移告警。
外部编辑无误报哈希标准化与 4 步漂移状态机
用户在 Obsidian、VS Code、Claude Code 或 Gemini 中随时编辑 main.md 时，Rust 内存解析器对每个顶层块执行以下标准化后再计算 SHA-256 前 16 位十六进制哈希：
统一 NFC 编码与 LF 换行，去除块首尾空白。
正文、列表、引用与标题块折叠内部折行与连续空白为单空格；代码块保留缩进并去除行尾空格；表格规范化列分隔符与填充空格。
归一化无序列表符（- / * / + 统一为 -）、有序列表序号与 ./_assets/ 前缀，保留加粗、代码、链接与数字等语义变更。
因此，增删空行、重新折行或 Prettier 格式化表格不会触发误报。发生语义变动时按 4 步确定性匹配：
1. 精确哈希命中（MATCHED）：先查原 (heading_path, block_type, ordinal)，未命中则全文件查唯一相同哈希。标题改名或段落移位时静默自动重定位，无告警。
2. 同位改写（SOURCE_MODIFIED）：原位置块存在但哈希变化，亮起琥珀色「原文已更新」徽标。
3. 模糊重匹配与拆分识别：全文件计算 3-shingle Jaccard 相似度，单块 ≥ 0.45 判为 SOURCE_MODIFIED；单块未达标但相邻两块拼接 ≥ 0.65 判为 SOURCE_SPLIT（提示 1 拆 2）。
4. 源段落删除（SOURCE_MISSING）：亮起红色「源段落已移除」徽标，绝不清空当前幻灯片画面（继续渲染 snapshot 或 body），提供重新关联或转为独立页操作。
点击「原文已更新」徽标提供 3 项明确操作：采用新原文、保留当前卡片并重钉哈希（清除本次提示）、对照红绿行级差异。
固定逻辑画布、有界三档字号与溢出底线
画布与 1:1 映射：采用固定 1280 × 720 px 逻辑画布配合 CSS transform: scale() 等比缩放（放弃导致换行漂移的 cqw 单位），安全区固定为 1152 × 616 px（上 56px、左右 64px、下 48px）。导出 .pptx 时在 PptxGenJS 注册精确 16:9 画布 CAN_16x9（13.3333 × 7.5 in），严格执行 坐标(in) = px / 96 与 字号(pt) = px × 0.75。
有界两级自动降级（L → M → S）与 18pt 投影硬底线：
视觉层级
L（默认）
M（降级 1 档）
S（18pt 硬底线）
行高（中 / 英）
H1 封面主标题
60 px / 45 pt
52 px / 39 pt
44 px / 33 pt
1.20 / 1.15
H2 页面标题
40 px / 30 pt
36 px / 27 pt
32 px / 24 pt
1.25 / 1.20
正文与要点
28 px / 21 pt
26 px / 19.5 pt
24 px / 18 pt（底线）
1.38 / 1.32
大字引言
48 px / 36 pt
40 px / 30 pt
32 px / 24 pt
1.35 / 1.28
图注与角标
20 px / 15 pt
18 px / 13.5 pt
16 px / 12 pt
1.30 / 1.25

确定性溢出检测：在未缩放逻辑画布内等待 document.fonts.ready 后，按 L → M → S 顺序检查 scrollHeight > clientHeight + 2px。若在 S 档依然溢出，锁定 18pt 底线不再缩小，预览边框亮起溢出告警并提供一键拆页提示。各布局推荐容量上限（L 至 S）：text 约 240 至 340 字（最多 6 条要点），split 左栏约 120 至 180 字，quote 约 55 至 85 字，grid 每卡约 45 至 75 字。
5 套固定声明式网格与防冲突对齐矩阵
支持 cover、text、split、grid（2 卡 1×2、3 卡 1×3、4 卡 2×2）、quote 共 5 套布局，配套水平（left / center / right）与垂直（top / middle / bottom）对齐控制：
cover 与 quote：水平与垂直对齐直接作用于整个内容块和文本行。
text：H2 标题固定贴顶安全区，垂直对齐仅作用于正文区；水平选 center 时，仅居中列表容器本身（width: fit-content; margin-inline: auto），列表项文字强制保持左对齐，避免多行项目符号参差不齐。
split：水平对齐仅作用于左栏文字（沿用列表左对齐规则），右栏媒体始终水平居中；垂直对齐同时作用于左右两栏。
grid：网格轨道固定均分，对齐控制仅作用于每个单元格内部。
Excalidraw 矢量画板双端复用与 5 端链接规范
矢量画板：集成 MIT 协议 Excalidraw 浮层。在文档视图创建时自动保存至 _assets/diagram-<id8>.svg 并在光标处插入标准相对路径；在幻灯片视图创建时写入该页 media 字段（不自动污染 main.md，可选一键插入正文）。在任一视图双击该 SVG 均可原地编辑并原子覆盖，前端仅在内存中拼 ?v=<mtime_ms> 破缓存，两端在 250ms 内同步刷新。
链接与锚点：外部链接仅放行 http://、https://、mailto: 协议，经 Tauri opener 插件在系统默认浏览器打开，幻灯片模式下调用 e.stopPropagation() 防止误触翻页。全栈共用同一套确定性 slug 函数：幻灯片预览中点击 #slug 若命中投影页则跳转该页，未命中则滑出对应 main.md 原文。
slides.json 最小化 Schema（schema_version: 1）
{
  "schema_version": 1,
  "title": "Architecture Review",
  "aspect": "16:9",
  "slides": [
    {
      "id": "s-001",
      "layout": "split",
      "align": "left",
      "valign": "middle",
      "density": "auto",
      "mode": "distill",
      "origin": "picked",
      "title": "Core Pipeline",
      "source": {
        "heading_path": ["Architecture", "Data Flow"],
        "block_type": "paragraph",
        "ordinal": 0,
        "hash": "a3f91c08b4e271d0",
        "slice": { "rows": "1-6" }
      },
      "body": "- Pure CommonMark main.md\n- Projection manifest slides.json",
      "snapshot": "",
      "media": "_assets/diagram-a1b2c3d4.svg",
      "notes": "Original 200-word prose pinned here for speaker view."
    }
  ]
}
注：density 取值 "auto"（执行 L → M → S 有界降级）或显式锁定 "L" / "M" / "S"；media 在 grid 布局下支持 2 至 4 项字符串数组；slice 仅对 table（rows）和 code（lines）生效。
3.4 无 Git 依赖的双文件复合版本历史（.can-history.jsonl）
复合快照结构（Schema v2）：每次用户点击「保存快照」或执行重要导入合并时，Rust 调用 similar crate 同时计算 main.md 与规范格式化后的 slides.json 的统一差异，追加写入一行复合记录，包含 id、timestamp、label、trigger（manual / import_merge / rollback_to:<id>）、composite_sha256（两文件哈希拼接再哈希）以及 artifacts.main_md 和 artifacts.slides_json 各自的 present、kind（baseline 或 diff）、sha256 与 patch。
双文件原子回滚流程：
1. 在内存中从基线重放差异还原目标版本的 main.md 与 slides.json，严格比对单项哈希与 composite_sha256，任一不符立即中止。
2. 先在项目同目录写入 .tmp 临时文件并 fsync，依次原子 rename 覆盖两份目标文件（若第二步因文件锁失败，立即用内存旧字节回写恢复第一步）。
3. 回滚成功后自动追加一条新快照记录，确保历史不可破坏，且永不删除 _assets/ 媒体文件。
交互分层：幻灯片日常排版、卡片排序与编辑使用会话级 50 步内存 Cmd/Ctrl + Z 撤销栈（不动 main.md）；历史抽屉支持按「正文 / 里程碑」筛选，提供默认关闭的「仅恢复 main.md（保留当前 slides.json）」复选框；解析器自动容错忽略崩溃造成的损坏尾行，并在项目设置提供手动「压缩旧差异为新基线」入口。
3.5 单向出口（One-Way Export）
所有交付产物强制输出至项目目录之外，防止商业格式重新污染纯文本工作区：
独立 HTML 幻灯片：读取 slides.json，将所用 _assets/ 资源（保留原矢量 SVG）内联打包为单个零依赖 .html 文件。未映射到幻灯片的 #slug 内链自动降级为纯文本并在导出报告中提示。
高质量 PDF（Typst，Apache-2.0）：正文学术 PDF 直接编译 main.md 并原生绑定 #slug 标签实现内部跳转；可选导出幻灯片 PDF 时读取 slides.json 并遵守 18pt 底线。内置中英文开源字体回退策略以消除跨平台排版漂移。
极简兼容办公格式（兜底交付）：
.docx：使用 Rust docx-rs 读取 main.md 输出干净语义结构的 Word 文档。
.pptx：使用 PptxGenJS 读取 slides.json，注册 CAN_16x9（13.3333 × 7.5 in）精确画布，显式设置 lang: 'zh-CN'，以 fit: 'none' 按实际降级档位输出字号；针对 PptxGenJS contain 在容器大于原图时强行拉伸的缺陷，导出脚本按原图自然宽高比手算精确 (x, y, w, h) 坐标，并将 _assets/*.svg 在离屏 <canvas> 栅格化为 2 倍高清 PNG 嵌入 .pptx，确保 PowerPoint、Keynote 与 WPS 离线打开零变形；未映射的 #slug 内链降级为纯文本，避免 PowerPoint 弹出安全报错。
4. 技术栈与核心依赖清单

层级
模块职责
选型方案
许可证
选型理由
桌面壳层
跨平台单窗框架
Tauri 2 (Rust)
 MIT / Apache-2.0
体积小、原生系统 WebView、单窗内存可控
文件监听
无锁双向热重载
notify (Rust)
 CC0 / Artistic-2.0
原生 FS 事件监听，配合防抖与哈希防回环
Markdown 解析
AST 块索引、资产扫描与统一 slug
pulldown-cmark (Rust)
 MIT
严格 CommonMark/GFM 解析，避开正则误判
结构化序列化
slides.json 与历史日志规范输出
serde_json (Rust)
 MIT / Apache-2.0
排序键 2 空格格式化，保障行级 Diff 可读
文档解包
.docx / .pptx 只读解析
zip + quick-xml
 MIT
纯 Rust 零外部二进制依赖，毫秒级解包
PDF 解析
.pdf 文本图片提取与失真检测
PDF.js
 Apache-2.0
解析精度高，原生支持扫描件与复杂元素标记
哈希与差异
段落标准化去重、漂移匹配与版本 Diff
sha2 + similar
 MIT / Apache-2.0
确定性算法，复用同一套引擎覆盖去重与版本
矢量画板
流程图与箭头标注
Excalidraw
 MIT
轻量集成，原生支持内嵌场景 SVG 二次编辑
PDF 导出
离线高质量排版编译
Typst
 Apache-2.0
极速编译，替代重型 LaTeX 与 GPLv2 Pandoc
Office 导出
单向 .docx / .pptx 兜底输出
docx-rs + PptxGenJS
 MIT
轻量语义与精确网格坐标导出，零商业依赖

5. 面向 Claude Code 的分步实施路线图
以下 4 个模块按依赖顺序划分，每个模块均可独立编译验证，建议按序派发给 Claude Code 执行：
Module 1：单窗骨架、纯净读写器、防回环热重载与复合版本引擎
交付目标：搭建 Tauri 2 + TypeScript 单窗工程（decorations: true）；实现 main.md 读写、阅读时长与字数统计、pulldown-cmark 内存块索引与统一 slug 生成；接入 notify（150–250ms 防抖 + RecentWriteRegistry 2 秒哈希防回环 + 半写 JSON 容错）；实现双文件复合 .can-history.jsonl（Schema v2）快照、差异对比与临时文件原子回滚。
验收标准：在 Obsidian 或 VS Code 原子保存 main.md 后 500ms 内界面无闪烁刷新，软件自身写入零回环；连续保存 20 个复合快照后任意版本可原子还原且哈希校验 100% 通过。
Module 2：异构文档分流解包、确定性去重、X-Ray 向导与资产体检
交付目标：实现 .docx/.pptx（zip + quick-xml）与 .pdf（PDF.js + lossy_warning）只读解析；实现三级确定性去重与动静分离 _assets/ 存储；实现混合目录分流向导（.docx/.pdf → main.md，.pptx 默认 → slides.json 草稿页并自动关联重合段落 source 指针）；实现项目设置内的三态资产体检与手动清理。
验收标准：向测试目录放入包含重复段落与图片的 paper.docx、talk.pptx 与 ref.pdf，向导准确分流生成干净的 main.md、slides.json 草稿与去重 _assets/，且日常界面无常驻审计侧栏；资产体检准确区分活跃、仅历史引用与彻底孤立文件。
Module 3：投影幻灯片引擎、漂移状态机与 Excalidraw 双端画板
交付目标：实现 slides.json（Schema v1）读写、pick / distill / standalone 三种卡片模式与表格/代码行切片；实现无误报哈希标准化与 4 步漂移状态机（含 3 项徽标处理动作）；实现 1280×720 固定逻辑画布、L → M → S（18pt 硬底线）溢出检测告警、5 套布局防冲突对齐矩阵、50 步会话内存撤销栈与 5 端链接规则；集成 Excalidraw 稳定文件名 SVG 双端编辑与 ?v=<mtime_ms> 破缓存刷新。
验收标准：外部改写 main.md 空白与排版零误报，改写正文语义准确触发对应页徽标且不清空画面；超长内容在 18pt 触底告警而不缩成小字；Excalidraw 图解在文档与幻灯片任一端修改后两端 250ms 内同步更新；点击对齐按钮绝不改动 main.md。
Module 4：单向导出管线与跨平台打包验收
交付目标：实现读取 slides.json 的单文件 HTML 幻灯片打包与 PptxGenJS 精确坐标 .pptx 导出（含手算宽高比与 SVG 离屏 2 倍 PNG 栅格化）；实现读取 main.md 的 Typst 学术 PDF 与 docx-rs 极简 .docx 导出；强制导出路径位于项目之外；完成 macOS / Windows 生产构建与内存压测。
验收标准：4 种格式导出产物在离线环境下均正常打开且零文字裁切、零图片拉伸、零死链报错；项目源目录在导出前后无任何新增临时或冗余文件；常规单窗运行内存稳定处于轻量区间。
6. v1.0 禁止过度设计红线（Claude Code 严禁实现）
1. 严禁向 main.md 注入任何隐藏块 ID、HTML 排版注释或强制 YAML front matter。
2. 严禁从幻灯片 distill 卡片反向自动改写 main.md 正文。
3. 严禁引入任何 LLM API、AI 摘要或语义向量聚类。
4. 严禁在后台或热重载过程中自动删除 _assets/ 下的任何文件。
5. 严禁实现自由像素拖拽画布、自定义 x/y 坐标或无底线任意字号滑块。
6. 严禁引入多文件 main.md 拼装或多套 slides-*.json 切换器。
7. 严禁实现实时 CRDT 多人协同合并引擎。
8. 严禁引入 SQLite、本地搜索引擎索引或 .bak 缓存目录。
9. 严禁实现段落内字符级切片（仅支持表格 rows 与代码 lines 切片）。
10. 严禁制作面向用户的裸 JSON Schema 编辑器或 AST 调试界面。
