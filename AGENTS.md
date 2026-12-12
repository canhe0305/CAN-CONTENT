# Can.word 项目入口

可编译的 Cargo workspace 位于 [can-word-m0-m1/](can-word-m0-m1/)。
进入该目录执行构建和测试。工程约束、阶段验收以及后续任务分别见
[AGENTS.md](can-word-m0-m1/AGENTS.md)、[DEVELOPMENT.md](can-word-m0-m1/DEVELOPMENT.md) 和
[TASKS.md](can-word-m0-m1/TASKS.md)。

## CAN CONTENT 接手

- 在现有 `CAN-CONTENT` 分支及独立 worktree 开发。先读 [当前状态](can-word-m0-m1/docs/can-content/STATUS.md)、[CAN CONTENT 白皮书](can-word-m0-m1/docs/can-content/WHITEPAPER.md) 与内层 [AGENTS.md](can-word-m0-m1/AGENTS.md)。M2 的本机签名 Demo 为 0.3.0。原 CAN WORD checkout 的 `main` 保留为独立工作线。
- 下一阶段按白皮书 M3 做文本、基础表格、序列画布和可编辑 PPTX。XLSX 与 PPTX 原包局部回写属于 M4。项目版本、产物路径、未测项目以当前状态文件为准。
- 系列交接入口在 `~/Documents/GitHub/CAN-HUB/docs/series/HANDOFF.md`。保留用户改动和已存在的工作空间。历史交接中提到的未提交文件以每次开始时的 `git status` 核对。

根目录的 STATUS.md、benchmark.json 和 test-log.txt 是原始工程包附带的历史证据。本机和当前实现的测试结果写入内层工程。
