# AGENTS.md — Workbench 开发约定

> **本篇维护约定**
>
> - **读者与时机**：在本仓工作的模型与开发者；开始任务、修改文档、提交和开 PR 前读取。
> - **职责与边界**：只写任务读取路径、开发硬约束、建跑测命令、文档维护与交付规则；不承载产品介绍、模块设计正文或变更流水。
> - **结构**：按任务读取 → 文档维护 → 项目硬约束 → 构建验证 → 修改交付 → CodeGraph。
> - **更新触发**：开发约定、命令、权限边界或读取路径变化时更新。本篇是本仓开发约定总入口；直接引用的专题正文单点维护细则，`CLAUDE.md` 只导入本篇。整仓分层服从 [原则 01](docs/01-principles/01-document-organization.md)。修改本篇须评审。

## 按任务读取

本仓在 Orca Electron 执行核上开发 Workbench（BW）。叠层在 `src/renderer/src/workbench/`，分发规范在 `standard/`。产品介绍见 [README](README.md)，文档总览见 [docs 地图](docs/README.md)。[原则](docs/01-principles/README.md)以仓内正本为准，草稿和聊天结论不能覆盖。

### 开发与交付

- **BW 自身研发**先读 [workbench-start](.claude/skills/workbench-start/SKILL.md)。设计或调整测试、独立检视、编写 PR 正文与验证评论前，完整读取[开发规范](docs/development.md)，所有本仓会话均适用。被管项目会话沿产品提示与被管项目的 AGENTS。
- **创建、改写或关联 BW Issue** 前，完整读取[通用 Issue 规范](standard/references/issue-state.md)与[特性矩阵](docs/05-features/README.md)，按主要用户结果确定归属。纳入版本计划时执行[计划 Skill](standard/skills/week-planning/SKILL.md)的纳入要求。
- **实现、运行或打包**读 [SYNC](src/renderer/src/workbench/SYNC.md)。改代码或现行设计时，从[特性矩阵](docs/05-features/README.md)找行为依据，从[模块说明](docs/06-module/README.md)找实现与取舍。使用方式或界面有变化时同步对应特性资料，指南待旅程验证后补。
- **核对 Orca 与旧 main 的差异**读[上游对照](ref/upstream.md)。移植指定修复或对齐发布版前完整读取 [orca-sync](.claude/skills/orca-sync/SKILL.md)。

### 特性、设计与引导

- **特性级变更**从[特性矩阵](docs/05-features/README.md)定位旅程，按[特性制品约定](docs/01-principles/01-document-organization.md#42-目录与-gate少而硬)维护 intent、spec 与原型。由人确认意图与规格，小特性可合并送评。最终对齐及仓外实现 plan 按 [workbench-start](.claude/skills/workbench-start/SKILL.md)执行。
- **小 bug、文案或无新增用户价值的整理**沿用所属特性。依据齐备且确认由本仓修复时，挂 Issue 修复、验证并通过 commit/PR 留痕。缺少本次依赖的定义时，先补齐并由人确认，再改依赖代码。特性粒度见[原则 01](docs/01-principles/01-document-organization.md#41-粒度硬规矩)。
- **做或改原型**前，完整读取 [HTML 原型规范](docs/04-design-system/guidelines.md#html-原型与文档页)，从特性矩阵或对应 spec 确认当前入口与归属。视觉协同读[设计系统](docs/04-design-system/README.md)。采用 Recent Design 时按 [recent-design](.claude/skills/recent-design/SKILL.md)和[技能清单](.bw/skills/recent-design/README.md)选取并完整读取正文，优先遵循 BW 设计系统、特性依据和开发规范。
- **新增或改变用户可见入口、操作路径或结果，以及走查旅程、调整引导、制作指南或传播素材**前，读取[引导与旅程规范](docs/04-design-system/guidance.md)的通用规则、受影响的行和复用项，按[验收依据](docs/development.md#验收依据)处理引导。逐条整改使用 [journey-review](.claude/skills/journey-review/SKILL.md)。
- **设计 Monica 新功能或调整功能动作**前，读[产品使用遥测](docs/06-module/产品使用遥测.md)。复用已有动作，出现值得独立衡量的用户结果时，在特性对齐中询问是否纳入统计。
- **调整客群或对外主张**先与人对齐，再更新 [README](README.md)。

找不到设计落点时，先澄清并补齐正本，再写代码。未锁定的决策先用 grill/domain-modeling 对齐。Superpowers / grill-me 的特性结论落回 `docs/05-features/<id>/`，跨会话以仓内正本及可追溯的 commit/PR 为据。

### 文档与分发规范

- **改文档**先读下节维护流程、[原则 01](docs/01-principles/01-document-organization.md)、目标文件的原文头部与相关正本。职责、格式、模型指令治理及文档瘦身使用 [project-knowledge](.claude/skills/project-knowledge/SKILL.md)。普通开发只同步受影响的文档。
- **改 `standard/`** 先读 [standard/README](standard/README.md)和[系统提示词与渐进加载](docs/06-module/系统提示词与渐进加载.md)，写 Skill 再读 [SKILL-MD-SPEC](standard/skills/SKILL-MD-SPEC.md)。仓内 Skills（含 Recent Design）可供试用和反馈，向被管项目分发通过 `standard/` 单独维护。

## 文档怎么读、怎么维护

1. **先读头部，再读正文与相关正本。** 头部说明本篇给谁看、什么时候读、可以写什么、不写什么、正文结构与更新触发。读 Markdown 原文，包括 README 顶部的维护注释；不要只看渲染页。`CLAUDE.md` 是一行导入的特例。
2. **新增、迁入或补回内容，先判断是否在目标头部范围内。** 在范围内才改正文；不在范围内先找已有的合适正本。确需扩展这篇职责时，先向人说明“头部哪条要改、为什么、与其他文档的边界如何变化”，**经人确认后才能改头部并加入内容**。不得为了塞进内容偷偷放宽头部；已经明确批准的范围无需重复确认。
3. **旧篇缺约定不等于无限制。** 先用原则、索引与原文导读确认其既有职责；边界明确时补头部，职责不明或要承担新职责时先问人。新篇先确认必要性与边界，不为安放一段内容就新建文档。头部不得推翻上层原则和产品硬约束。
4. **无价值、重复、过时或讲不清且不再需要的内容可以直接删。** 不为保留而复制到归档。仍有价值但放错位置的内容迁到已有正本；迁入也执行第 2 条。必要迁移、原处删除、入口和读取方调整放在同一 PR，不把缺口留给“后续再补”。需要保留的历史必须标清历史身份，不能继续充当现行操作要求。
5. **验证这次变动影响到的路径。** 查入链、章节引用、示例和实际读取方；确认模型从 AGENTS 的任务路径能找到相关规范并读到正文。文件存在、索引可达、实际加载与模型遵守是不同证据，不能把静态检查说成行为验证；日常修改不默认全库审计。
6. **各归其位，便于人审。** 当前知识写入对应正本；改了什么、为什么、实际验证和未验证项写进 commit/PR。PR 明列头部边界变化及人的授权、内容保留/迁移/删除去向。历史从 Git 找回；即使找回旧内容，仍须先过第 2 条。

共用分层与头部要素见 [原则 01](docs/01-principles/01-document-organization.md)；每篇具体范围与格式以其头部为准。本节管操作顺序，不再维护一份各篇规范副本。

## 项目硬约束

### 四铁律

- **杀进程重开后，所有数字都能复算且前后一致。** 数字从数据现算，用真实 E2E 杀进程重开后独立读回核对。
- **健康信号从数据推导。** 缺数据时显示 Unknown，store 不提供手设绿灯。
- **完成由人确认，每件工作只计一次。** Issue 由人关闭，关闭即计入完成，关闭原因不参与计数。目标达成仍由人确认，自动化、agent 和定时任务不得自行关闭 Issue 或确认完成。
- **定时任务到点触发。** Orca 调度并到点开会话，自动创建的 Issue 仍由人确认完成。

### 实现约束

- Issue 原生状态与关闭原因是处理结果的正本；仓文件产物通过分支和 PR/MR 评审。计划关联使用材料中的任务引用。不恢复已退役的状态标签或另造平行协议。工具与会话沿本机设置和原生入口。
- Workbench MVP 本地零业务数据库。用 `gh` / `codehub-cli` / `git` / 文件独立读回；不用 V3 的 `sqlite3` 路径。项目约定和指标资产的归属读[关键信息维护](docs/06-module/关键信息维护.md)，不能将资产盘点变成代写项目开发规范。
- 入口层不写业务正本；计划 JSON 保存版本/目标与任务关联，Issue 原生字段保存实际状态。
- 日常 BW 工作先依据当前仓库的代码、调用链和现行正本选方案，通常无需查询或等待 Orca 上游。处理缺陷时先判断来源，疑似 Orca 原生问题须在修复前完整读取并执行[上游缺陷处理](.claude/skills/workbench-start/SKILL.md#上游缺陷处理)。本地实施按“先复用原生能力 → 再用 BW 薄挂载或自有模块接入 → 只有确实必须改变 Orca 核心、协议或宿主路由时才停在方案层交人决定”的顺序判断。优先复用原生执行核和薄挂载。只有会影响后续方案选择的稳定边界才写入对应正本。执行上游同步时使用 [orca-sync](.claude/skills/orca-sync/SKILL.md)。
- 设计前查清当前 BW 仓内已采用的 Orca 技术方案、代码、UI 组件、提示词和真实调用链，核对能力归属、宿主路由、权限及扩展点；已有能力直接复用，确有缺口再做最小适配。不把尚未摸清能力当成产品限制，不另造平行实现、平行规范或特殊通道。具体边界读 [模块说明](docs/06-module/README.md) 与 [upstream](ref/upstream.md)。
- 方案纠正或重做时，同一交付内清除被替代的尝试代码、错误文档、配置及入口引用，必要的测试随正确行为更新；不为错误方案留兼容层、回退或双路径。现行正本只写有效方案，历史由 Git 追溯，不另建错误尝试台账；不扩 scope，未建如实标未建。
- V3 与旧 Rust 三 crate 已不在本分支；不能用已删除的 `crates/` 解释现行 Electron 壳。历史在 `v3` 分支与 `archive/main-pre-orca`（旧 main 归档），查旧模块名时读[当时的挪移对照表](https://github.com/forcegravity1989/builder-workbench/blob/805b2fe4120c2d9fc73c9eae50949e5e69a2b477/docs/10-reference/v3-and-module-migration.md)。

## 构建、运行与验证

Node.js + pnpm；桌面壳是 Electron（Orca 叠层），macOS / Windows。叠层热加载与真壳验证入口：

```bash
pnpm run dev:workbench
pnpm test
pnpm run lint
pnpm run typecheck
```

`dev:workbench` 已设置 `WORKBENCH_SHELL=1`、`VITE_WORKBENCH_SHELL=1`、`ORCA_PRODUCT_NAME=Workbench`，使用独立 profile `workbench-dev`。Agent 自动化可加 `ORCA_BACKGROUND_LAUNCH=1` 与 `REMOTE_DEBUGGING_PORT=9337`。打试用包见 [`SYNC.md`](src/renderer/src/workbench/SYNC.md) 的 `pnpm run build:mac:workbench`。

旧 Dioxus 壳的 `cargo run -p app-shell`、`bw-dev` 深链与 `.bw/release/pack` 出包协议针对已删除的三 crate，不能用来解释本分支。现有 Electron 构建入口以 SYNC 和 package.json 为准；BW 的 CI/CD、评审与正式出包链随迁移任务验证，不能据此宣称已完成 v0.5 交付。

计划、验收和「配置指标」手动入口准备完整 Skill 包后打开原生会话草稿，用户发送后由模型完整读取 Skill 及其必读规范；定时运行仍沿原生自动化。普通原生新建会话不额外注入 BW 提示（`version-cycle/cycle-prompt.ts`，正源 `standard/`）。路径、宿主与失败处理见 [会话与执行](docs/06-module/会话与执行.md)。

### 提交前门禁

每个 commit 前过 husky `lint-staged`（oxlint / oxfmt）。改叠层或注入逻辑时再跑受影响的 Vitest，例如：

```bash
pnpm exec vitest run --config config/vitest.config.ts src/main/workbench/skill-install.test.ts
```

PR 检查以 [`.github/workflows/pr.yml`](.github/workflows/pr.yml) 为准。测试入库、数量控制、失败分诊、真实验收与检视要求统一在[开发规范](docs/development.md)。相关检查入口包括 `pnpm run check:vitest-count-ratchet` 和 `pnpm run check:max-lines-ratchet`；文件行数配置以 [`.oxlintrc.json`](.oxlintrc.json) 为准。按职责边界组织代码，不以机械抽取或增加豁免来掩盖结构问题。

## 修改与交付

### 写作

- 汇报说明做了什么、结果、下一步；代号首次出现附人话。UI 写对象、动作、结果，必要时补失败原因和下一步，不展示内部协议与实现历史。
- 术语以 [CONTEXT](CONTEXT.md) 为准。界面自称统一用 Monica，历史名称和兼容标识见词表。新领域词先登记，代号先查重再登记到词表或 ADR。普通词按通常含义使用，不另造隐喻；文案调整不等于改协议值。
- 代码注释遵循[开发规范](docs/development.md#代码注释)。实现术语留在代码与技术对照中。
- 新文档用头部给出 30 秒导读与维护约定；工具导入、上游镜像或生成文件遵守对应格式，不机械塞入头部。具体例外听原则 01。

### commit 与 PR

**先有 Issue 再开工。** 按「按任务读取」的 Issue 入口先查同类单，能复用就沿用，没有就新建（只需问题描述）。PR 关联方式与正文、评论格式读[开发规范](docs/development.md)。

每件独立提交、在分支和独立工作树上。**默认继续交付 PR**：完成适用门禁、验证、独立 subagent 检视与修正后，提交、push、开 PR 并补主验证评论，跟进检查至约定的 PR ready；人明确说「只本地」时才停止在本地。检视标准与证据按交付规范执行。合入、关闭 Issue 和正式发版仍须人的明确授权。

文档改动按上节给出内容去向与头部变化。稳定规则写回正本，变化与证据留在 commit/PR，不把提交流水养成常驻文档。

特性原型按 [设计系统 HTML 原型规范](docs/04-design-system/guidelines.md#html-原型与文档页) 归入所属特性，保留在评、未验收与共用原型及必要源码。人工验收后可按固定提交提供恢复入口。原型认可和交付验收分别记录。

## CodeGraph 导航（可选）

共享图在 `.codegraph/codegraph.db`。CLI 可用时，广搜前先 `codegraph explore "<问题或符号>"`，再用 `codegraph node/callers/callees/impact <symbol>` 跟进。改源码后跑 `codegraph sync`；数据库不进 feature commit，由 CI 在 main 发布。
