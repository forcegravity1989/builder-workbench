<!--
本篇维护约定：给首次访问仓库的人看；介绍产品、当前能力边界、最短启动路径和继续阅读入口。
不写：完整开发门禁、标签协议、模块设计正文、目标能力的已交付承诺、变更流水。
结构：产品简介 → 当前可用范围 → 快速开始 → 继续阅读。定位、能力或启动方式变化时更新。
主张服从 docs/01-principles/03-press-release-faq-flywheel.md；现状对照 docs/architecture.md。
模型维护前必须读取本注释；范围变更按 AGENTS.md「文档怎么读、怎么维护」先与人确认。
-->

# Monica

**做得快，也交代得清。**

Monica 是给组织里负责一条产品线的 Builder 使用的 AI 研发工作台。Orca 提供隔离的 Git 工作树、终端和智能体会话，让一个人能同时推进多项任务。Monica 把这套并行执行能力接入团队已有的 CodeHub、W3 和 WeLink。我们也用 Monica 开发 Monica，把日常使用中发现的问题带回下一轮迭代。

并行的任务越多，越需要知道每项工作服务于哪个目标、做到什么程度才算完成。Monica 把版本计划、开发任务、评审和验收证据串起来：开始时约定交付什么，过程中查看真实进展，结束时由人对照证据确认结果。这是我们沿软件开发生命周期（SDLC）完善工作台的方向。个人项目也可以使用。

| MONICA            | English                        | 中文               |
| ----------------- | ------------------------------ | ------------------ |
| M · Milestones    | Align on Milestones.           | 以里程碑对齐目标。 |
| O · Orca          | Build on Orca.                 | 以 Orca 支撑构建。 |
| N · Needs         | Create around Needs.           | 以需求驱动创造。   |
| I · Iteration     | Develop through Iteration.     | 以迭代持续完善。   |
| C · Collaboration | Execute through Collaboration. | 以协作推进执行。   |
| A · Acceptance    | Finish with Acceptance.        | 以验收确认完成。   |

![CI](https://github.com/forcegravity1989/builder-workbench/actions/workflows/pr.yml/badge.svg?branch=main)

## 当前可用范围

Monica 是 Electron 桌面应用（Orca 产品叠层），面向 macOS 与 Windows，目前仍在内测与持续建设中。

- 接入本地或远端 GitHub / CodeHub 仓库，维护项目约定。
- 计划与验收复用 Orca 原生会话工作区，右侧业务板读写版本材料；“开始计划／开始验收”准备完整 Skill 并打开会话草稿，由用户发送后执行，普通新建会话沿用 Orca。
- 总览展示真实指标读数与版本记录，无数据保持未知；知识库对账与建议仍含演示数据，不作为审计证据。会话创建、提示送达和实际执行分别验证，当前证据见各特性 STATUS。
- 由人评审结果、确认完成；AI 和定时任务不能替人完成验收。

产品的三个核心场景是“定承诺、交结果、看实况”，长期目标旅程是“项目版本 → 构建交付 → 治理 → 反馈 → 进化”，**这不是全部能力已交付的声明**。完整主张看 [新闻稿与 FAQ](docs/01-principles/03-press-release-faq-flywheel.md)，现行能力与未建边界看 [架构说明](docs/architecture.md)。技能提炼等目标能力不得仅因出现在主张或词表中就视为可用。

## 快速开始

需要 Node.js 与 pnpm。日常热加载：

```bash
pnpm run dev:workbench
```

构建完成后打开 Monica 窗口。打开或接入项目后进入计划、任务或知识库页签；新路线的完整用户指南随迁移验收补齐。叠层说明见 [`SYNC.md`](src/renderer/src/workbench/SYNC.md)。

**启动窗口与实际开工是两件事。** 执行 Issue 还需要所选工具、会话宿主以及对应仓库的访问权限；具体依赖与失败处理见 [会话与执行](docs/06-module/会话与执行.md)。完整开发、深链、测试与门禁命令只在 [AGENTS.md](AGENTS.md) 维护。

### macOS 打包

Monica 使用 Electron + electron-builder 生成 macOS 安装包。依赖安装和桌面构建完成后，可在 macOS 上运行：

```bash
pnpm run package:mac
```

该入口复用仓库现有的 `build:mac` 流程，输出本机未签名的测试包，并按当前提交生成本地版本号。正式签名与公证包需要 Apple Developer ID 证书及公证凭据，使用：

```bash
pnpm run package:mac:release
```

正式入口会在构建前校验 `CSC_LINK`、`CSC_KEY_PASSWORD`、`APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD` 和 `APPLE_TEAM_ID` 环境变量。凭据只应通过本地环境或 CI secrets 提供，不能写入仓库。未配置签名凭据时，使用 `package:mac` 进行本地验证；它不会代表可发布的签名或公证版本。

## 继续阅读

| 想了解什么             | 入口                                                                         |
| ---------------------- | ---------------------------------------------------------------------------- |
| 当前旅程与待迁移边界   | [架构说明 §1](docs/architecture.md#1--用例与旅程)                            |
| 为谁做、要解决什么问题 | [产品主张 / FAQ / 飞轮](docs/01-principles/03-press-release-faq-flywheel.md) |
| 当前整体设计与实现边界 | [架构说明](docs/architecture.md)                                             |
| 各类知识放在哪里       | [全仓文档地图](docs/README.md)                                               |
| 领域概念与容易混淆的词 | [CONTEXT.md](CONTEXT.md)                                                     |
| 开发或让模型修改本仓   | [AGENTS.md](AGENTS.md)                                                       |

Monica 原名 Builders' Workbench（BW），工程标识沿用 `bw`。变更原因与验证证据查对应 commit / PR，当前知识以以上正本为准。
