# CAN CONTENT 项目入口

先读 [Claude 交接与可执行示例](HANDOFF.md)。当前开发版本为本地分支 CAN-CONTENT-M3.1 的 0.3.35。

2026-12-13 · 当前桌面版 0.3.35 只显示 Word 和 Slides 双栏，转换规则位于 can-conversion，表格暂停。[交接与限制](can-word-m0-m1/docs/can-content/M3.5.md)。用户要求每次升级验证通过后删除过时应用与安装包。保留数据和源代码，详见内层 AGENTS.md。下列旧 App 位置只作历史记录。

可编译的 Cargo workspace 位于 [can-word-m0-m1/](can-word-m0-m1/)。
进入该目录执行构建和测试。工程约束、阶段验收以及后续任务分别见
[AGENTS.md](can-word-m0-m1/AGENTS.md)、[DEVELOPMENT.md](can-word-m0-m1/DEVELOPMENT.md) 和
[TASKS.md](can-word-m0-m1/TASKS.md)。

## CAN CONTENT 接手

- M3.1 从 `8ba4547` 分出，继续开发请用 `~/Documents/GitHub/CAN-CONTENT-M3.1` 的 `CAN-CONTENT-M3.1` 分支，原 `CAN-CONTENT` 保留 M2。先读 [当前状态](can-word-m0-m1/docs/can-content/STATUS.md)、[CAN CONTENT 白皮书](can-word-m0-m1/docs/can-content/WHITEPAPER.md) 与内层 [AGENTS.md](can-word-m0-m1/AGENTS.md)。M2 的本机签名 Demo 为 0.3.0。原 CAN WORD checkout 的 `main` 保留为独立工作线。
- 旧版表格与画布保留兼容性，回退见 [M3.3](can-word-m0-m1/docs/can-content/M3.3.md)。现行范围和后续建议以 HANDOFF.md 为准。
- 系列交接入口在 `~/Documents/GitHub/CAN-HUB/docs/series/HANDOFF.md`。保留用户改动和已存在的工作空间。历史交接中提到的未提交文件以每次开始时的 `git status` 核对。

根目录的 STATUS.md、benchmark.json 和 test-log.txt 是原始工程包附带的历史证据。本机和当前实现的测试结果写入内层工程。
