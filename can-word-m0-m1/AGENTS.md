# Can.word 工程约束

> CAN CONTENT（本分支的產品）的現況、修改位置、紅線與發布見倉庫根目錄的 [AGENTS.md](../AGENTS.md)。本檔是原 CAN WORD 工程的約束，CAN CONTENT 與它衝突時以根目錄 AGENTS.md 為準。

本目录是现有 Can.word 工程的开发入口。先读 [v0.3 白皮书](docs/spec-v0.3/WHITEPAPER.md)、[GATES](docs/spec-v0.3/GATES.md)、[Cortex](docs/spec-v0.3/CORTEX.md) 和 [v0.1 格式、OOXML 映射及测试](docs/spec-v0.3/reference-v0.1/README.md)。v0.3 是架构与阶段验收的当前约束，工作格式仍为 can-format 0.1。v0.2 归档用于追溯。开始前查看 DEVELOPMENT.md、TASKS.md、adr/ 和用户已有改动。

- 借鉴 EwokOS 最小机制与故障隔离思想。Rust 文档核心只持有一致性所需的状态、索引、版本、事务、快照和历史。格式、存储、OOXML、布局、UI、PDF、AI 和网络位于独立边界。单写者、只读快照，计算使用有版本的变更集。按需初始化，有界任务与历史，按实测决定线程或进程边界。
- 独立 CAN WORD 项目以 Markdown 与其资源和兼容文件为持久化权威。加入 CAN CONTENT 工作空间的文档以 Rust `can-content::Store` 为权威，AppKit 连续编辑和分页投影提交到同一版本。保留未修改源码、DOCX 原包和未知对象及其关系。严格导出遇到会丢失、冲突或含义待定的数据时明确阻断。无修改 DOCX 回写必须字节一致，局部改动只触及获准范围。
- 长期目标保留 Microsoft Word 桌面版功能范围，按 P/I/E/X/V/A 分别验证。目标平台 macOS arm64 和 Windows x64。基础编辑、保存、DOCX、分页、PDF 与打印离线可用。数字签名、宏、外部资源和未知文档数据按白皮书处理。
- 排版借鉴 CSS 分页、分割与 Shapes 约束，独立实现 Word 所需的锚点、浮动、环绕与续排。布局与 PDF 复用版本化快照。局部结果须与冷计算对照。保留中文 IME、CJK、RTL 与无障碍要求。
- 记录锁文件、许可证、feature、可达依赖、安装体积、内存、缓存与进程成本。默认关闭不需要的依赖 feature。基线与预算见 GATES。文档、兼容资源和恢复数据属于用户数据。
- 验证正常 CLI 入口、历史输入、失败和并发路径。新建输出不得覆盖原件或外部稿。保留 Python 原型作为独立行为对照，生产运行时使用 Rust。实测命令、环境、输入哈希、结果、未测项写入 DEVELOPMENT.md。未通过的 Word、SDK、Windows、故障恢复及性能门槛保留在 TASKS.md。格式或架构权衡记录 ADR。

## CAN CONTENT 阶段与回归

- [当前状态](docs/can-content/STATUS.md) 是里程碑和产物入口。[CAN CONTENT 白皮书](docs/can-content/WHITEPAPER.md) 第 13 节定义阶段顺序，第 14 节定义验收。它与本目录上文所列 CAN WORD 文档转换门槛分别记录。
- 2026-12-13 最新范围按用户要求只显示 Word 与 Slides 双栏，暂缓表格与 XLSX。分段、分页与来源映射独立在 can-conversion。见 [ADR 0007](adr/0007-word-slides.md)。以下三形态要求仅适用于历史兼容回归。
- M3 保持同一 Rust 内容工作空间，在现有 Swift/AppKit 中接入文本、基础表格和序列画布的编辑映射。验收须检查三形态共享内容、常规切换无需生成 Office 文件、可编辑 PPTX 在对照软件中打开。M4 再做 PPTX 原包局部回写与 XLSX。继续保留原 DOCX、分页、导出、版本、引用及备份还原。
- 使用副本验证迁移，使用隔离目录验证 App。更动涉及内容权威或格式时，重跑 [M2 验收](docs/can-content/M2-TESTS.md) 的相关项并记录新增证据。

- M3.1 的 [物件映射与回写](docs/can-content/M3.1.md) 采用 v4。[M3.2](docs/can-content/M3.2.md) 新增 v5 布局历史、形态切换和批量投影。[M3.3](docs/can-content/M3.3.md) 的 v6 新增按分支和单元格地址记录的画布布局。三形态默认共享当前草稿。显式引用保留独立入口。使用投影的 editable 和显示时的 revision，禁止用最新分支头替换过期预期版本。保留 M1/M2 源码工作副本和迁移前快照。按用户 2026-12-13 要求，CAN CONTENT 发布更新后只留当前应用及最新版安装包。先确认新版签名、启动、文稿读写与 HUB 注册指向，再清理旧 App、旧安装包和独立临时工具。按 Bundle ID 和版本核对，不能连带删除任何项目、工作空间、图片原件、用户修改过的样例、备份、测试记录或其他 CAN 产品。旧版兼容测试从历史源码在临时目录构建，测试后清理。
