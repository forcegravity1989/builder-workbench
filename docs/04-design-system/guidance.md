# 引导与旅程规范

> **读者与时机**：改动用户可见入口、操作路径或结果，设计引导、更新指南或制作传播素材时，读取通用规则及受影响的行与复用项。
> **职责与边界**：本篇维护引导分工、独有规则、旅程编号、复用关系和引导验收点。业务行为归所属特性，执行归 [journey-review](../../.claude/skills/journey-review/SKILL.md)，当前工作与运行证据由 Issue、PR 和测试记录。
> **结构与更新**：入口分工 → 展示与结果 → 入门与探索 → 新功能提示 → 产出与维护。改动引导规则、入口或复用关系时更新对应段落。

## 入口分工

- **BW 入门**帮助用户完成开始第一件工作所需的准备。依赖按平台、已有安装和当前任务选取。可选集成、第二个项目、自动化和统计可按需使用。
- **探索 BW**提供工作旅程和功能演示。工作旅程串联起点、动作与结果。功能用短演示展示一个能力。两者共用 [探索目录](../05-features/explore-workbench/spec.md)，可在空项目环境观看。
- **操作中引导**在真实屏幕上指向下一步。空态和行内文字说明前提与恢复。桌面「问 Monica」沿[产品答疑与反馈规格](../05-features/bw-contribution/spec.md#从产品答疑进入反馈)提供文字路径和入口。

## 展示与结果

- **首次安装**只引入开始工作所需的准备。按平台、已有安装和当前任务判断依赖；缺哪个组件就说明用途、安装入口及成功结果。可选集成、第二个项目、自动化和统计不成为所有人的开工门槛。
- **首次进入有操作引导的屏幕**时，必要控件就绪后自动出现第一步，用简短文字说明当前动作。走完或跳过后按稳定 ID 保存记录，再进入时可直接操作。首次进入只触发短引导，探索动画由用户主动播放。
- **屏内帮助**：有页头的功能屏，将帮助问号独立放在页头操作组右侧。点问号从第一步重播本屏引导。同屏有多个引导时，从一个帮助菜单选择；探索功能项可以提供「在界面中跟做」，返回真实屏幕启动同一引导。复用[原生 contextual tour][tours]及[里程碑接法][milestone-guide]，用箭头或高亮指向真实控件。用户操作控件或点「下一步」推进，随时可跳过。缺少前提或控件时，说明缺项并提供可执行的继续路径。
- **引导定位**：每步出现时，待操作目标须在当前视口内，箭头或高亮对准目标，浮层不遮挡目标及其操作。目标折叠、位于屏外或被其他界面占用时，先使其可见可用，或给出明确的继续路径。
- **避免叠加**：首次设置、其他弹窗、屏内引导和新功能提示协调显示。已有界面占用时等前提恢复，再按当前屏与控件状态判断是否显示。退出后仍可从本屏帮助回看。
- **先改易用性**：用户不看教程也应能找到主要动作。先消除多余步骤、含混名称与重复配置，再补解释；采集失败显示未知和恢复入口，只影响依赖该数据的动作。例如可选 SDLC 统计缺数据，不应挡住查看任务和继续工作。

“看过介绍”“配置可用”“实际做成”分别记录：打开演示只能说明看过；配置状态来自真实检测；工作成果来自真实任务/交付事实及必要的人确认。跳过不算完成，重看不重置业务状态，重启后按实际来源读回。[现有探索进度](../../src/renderer/src/components/feature-wall/completion/feature-wall-completion-progress.ts)结合访问与配置状态，不能当作整条工作旅程的完成记录。

探索无需用户添加项目即可观看。W01 的安全样例通过真实操作录制完整窗口，功能项分别用短演示介绍能力；录制与业务 E2E 共用操作步骤，观赏节奏独立。局部短演示复用实际界面组件与样式。用户可选择步骤、播放、暂停和重播。截图可用于指南、传播和真壳验证材料。运行结果从对应版本的 PR 与测试读回。

## BW 入门矩阵

弹窗与设置内嵌清单共用可见项、进度和默认选中规则。关闭时提示可从「帮助 → Monica 入门」重开。CLI、Skills 和桌面权限由初始设置及按需入口处理，BW 入门清单沿[实际可见项][setup]计算进度。G08/G09 作为能力体验，与探索复用内容。

| 编号与内容                     | 引导入口与验收点                                                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| G01 安装 BW、确认启动条件      | [安装与启动说明](../05-features/first-launch/spec.md)。核对真实安装包和首次启动。                                                    |
| G02 选择默认智能体             | [入门说明][setup-copy]。首次设置核对 [Claude 安装和建木接入](../05-features/first-launch/spec.md)。                                  |
| G03 开启通知                   | [入门说明][setup-copy]。核对首次设置的通知选项与系统授权结果。                                                                       |
| G04 CLI 与 Skills              | [设置中的 CLI 管理][cli-settings]、[技能复制与 Bot 追加](../05-features/local-skills/spec.md)。按需配置，CLI 提示见下文。            |
| G05 连接集成服务               | GitHub 与 CodeHub 各有入口。任一代码托管登录可开始任务和评审。WeLink 可跳过并稍后连接或重试。复用 F29。[入门集成][integration-setup] |
| G06 自动准备工作区             | [入门说明][setup-copy]。核对当前项目、空输入、保存与执行。[工作区设置动作][setup-actions]                                            |
| G07 纳入多个项目               | [入门说明][setup-copy]。核对按目录添加群组，空墙交接复用 F19/F20。[首次启动规格](../05-features/first-launch/spec.md)                |
| G08 并行处理任务（能力体验）   | 入门能力体验复用 F01。[体验入口][setup-actions]                                                                                      |
| G09 使用内置浏览器（能力体验） | 入门能力体验复用 F08。[体验入口][setup-actions]                                                                                      |
| G10 主题与外观                 | 按平台及已有状态核对外观设置。[初始设置][onboarding]                                                                                 |
| G11 Windows 终端准备           | 核对 Windows 终端依赖及配置结果。[初始设置][onboarding]                                                                              |
| G12 连接团队                   | 团队绑定允许跳过。核对群、成员及主机读回。[首次启动规格](../05-features/first-launch/spec.md)                                        |

## 探索 BW 矩阵

W01–W05 可独立进入，顺序沿[产品飞轮](../01-principles/03-press-release-faq-flywheel.md)。W06/W07 对应持续维护与沉淀复用。新制作或迁移的工作旅程录制真实 Electron 全窗口，与 E2E 共用步骤，观看节奏独立。W01 可复用安全样例。演示可选择步骤、播放、暂停和重播。尚无内容的条目显示标题、简介和「内容准备中」。

[#610 的验证](https://github.com/forcegravity1989/builder-workbench/pull/610#issuecomment-6768810094)覆盖当时的入门及 11 页探索演示的中英文展示与关闭后回看。配置、新安装、完整旅程和后来改动分别取证。

| 工作旅程                                 | 复用功能                                             | 入口                                                                                                                                                          |
| ---------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W01 把产品想法变成共同方向和阶段安排     | F18、F19、F21                                        | [录像][direction-content]、[共用步骤的 Electron E2E][direction-e2e]、[指南][direction-guide]、[长图][direction-poster]及[可编辑源][direction-poster-source]。 |
| W02 制定版本计划                         | F02、F18、F22、F23                                   | [演示][planning-content]与[指南][planning-guide]。                                                                                                            |
| W03 把问题或需求推进到可信交付           | F01–F03、F06–F11、F23、F24；墙卡与目标任务见 F19/F27 | [演示][delivery-content]与[指南][delivery-guide]。另核对 F19/F27 的墙卡和目标任务。                                                                           |
| W04 把本版承诺验收清楚                   | F18、F22、F25、F27                                   | [演示][acceptance-content]与[指南][acceptance-guide]。                                                                                                        |
| W05 用真实效果保持方向                   | F02、F19、F21、F22、F27、F28                         | [演示][outcomes-content]。                                                                                                                                    |
| W06 让项目持续可维护（建设中）           | —                                                    | 建设中。                                                                                                                                                      |
| W07 把跑通的做法变成下次少操心（建设中） | —                                                    | 建设中。                                                                                                                                                      |

| 功能                                                                    | 引导与验收点                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F01 创建工作区、隔离并行任务                                            | 创建与切换的首次引导沿 [workspace-creation][tours]。双机交接见[团队协作规格](../05-features/team-collaboration/spec.md#复制并继续)。                                                                                                                                                                            |
| F02 [任务管理](../05-features/task-management/spec.md)                  | 核对链接直达、返回及失败恢复。[任务屏规格](../05-features/task-management/spec.md#任务屏)                                                                                                                                                                                                                       |
| F03 智能体运行状态                                                      | 随 F01/F06 核对受阻说明、继续动作及 [Codex 长会话交接](../05-features/codex-request-optimization/spec.md)。                                                                                                                                                                                                     |
| F04 智能体编排                                                          | 沿用[编排演示][explore-copy]。                                                                                                                                                                                                                                                                                  |
| F05 账号用量                                                            | 随 F06 核对身份、额度及未知或受限时的下一步。                                                                                                                                                                                                                                                                   |
| F06 终端、分屏与智能体会话                                              | 复用 F02 的链接直达与返回。产品答疑可查[内网 Codex 排障](../../src/cli/skills/guides/bw.md#内网-codex-连接失败或反复重连)。建木登录与供应商在各自设置入口按需说明，不新增首装必做步骤或自动引导。[模型接入规格](../05-features/agent-model-connection/spec.md#内置供应商与建木账户)                             |
| F07 编辑器                                                              | 随 F06/F09 核对打开文件并检查改动。                                                                                                                                                                                                                                                                             |
| F08 内置浏览器、抓取与批注                                              | 屏内帮助须覆盖双标签重播、切离取消、关闭后台页和空白页提示。协作用 F24。内网登录在设置页说明状态并提供取消、重试。刷新、批注入口及文档预览边界见[原生行为对照](../../ref/orca-customizations/behaviors.js)的 M099、M102 和 [W3 规格](../05-features/w3-account/spec.md)。[双标签验证][delivery-browser-recheck] |
| F09 评审意见与代码差异                                                  | 引导在筛选展开后仍可重播，打开真实差异。核对首次出现、跳过和重启读回。承接 F10/F11。[交付屏内帮助][delivery-help]                                                                                                                                                                                               |
| F10 PR 检查                                                             | 随 F09 核对检查来源和失败后的动作。                                                                                                                                                                                                                                                                             |
| F11 AI 辅助提交与交付                                                   | 随 F09 核对 AI 准备交付后的人审入口。                                                                                                                                                                                                                                                                           |
| F12 工作区看板                                                          | 随 F01 走查工作区看板，单独核对 F19 项目墙。                                                                                                                                                                                                                                                                    |
| F13 客户端承载远端浏览器                                                | 协作路径依赖远端浏览器时复用 F24 的连接与恢复说明。                                                                                                                                                                                                                                                             |
| F14 自动化                                                              | 版本计划和验收沿配置入口创建自动化，浏览时不新增。工作流复用见 W07。                                                                                                                                                                                                                                            |
| F15 浮动工作区                                                          | 沿用[浮动工作区演示][explore-copy]。                                                                                                                                                                                                                                                                            |
| F16 快捷跳转                                                            | 随 F01/F23 核对快捷跳转、新功能提示及常驻回看。                                                                                                                                                                                                                                                                 |
| F17 语音输入                                                            | 沿用语音入口与新功能提示，核对常驻回看。                                                                                                                                                                                                                                                                        |
| F18 [项目里程碑](../05-features/overview-metrics/spec.md)               | 进入规划且目标就绪后可触发首次引导，问号可重播。W02 复用排期参考。[里程碑引导][milestone-guide]                                                                                                                                                                                                                 |
| F19 [项目墙](../05-features/project-intake/spec.md)                     | 核对空墙首次出现、跳过、问号推进与重播。[Linux 空墙首次出现、跳过和重播已验证][direction-evidence]，Windows 新进程读回待验。移除确认核对目标主机和登记路径，删组时核对成员移除清单。添加项目衔接 F20。[屏内引导][screen-guide]                                                                                  |
| F20 [项目纳入](../05-features/project-intake/spec.md)                   | 从首次添加衔接空墙，添加成功留墙并能进入项目。说明克隆收尾与导入状态，核对组卡添加、移组确认与成员回看。                                                                                                                                                                                                        |
| F21 [项目总览](../05-features/overview-metrics/spec.md)                 | 名片可用后才触发首次操作引导，页头问号可重播。[屏内引导][screen-guide]                                                                                                                                                                                                                                          |
| F22 [版本计划](../05-features/version-planning/spec.md)                 | 复用 W02，核对目标栏与任务关联入口。[页头最右侧帮助][screen-guide]在已有材料时指向目标、批注与归档。首次引导已核对首步、跳过和主进程读回。新进程持久读回和与其他弹窗的协调待验。                                                                                                                                |
| F23 [版本会话管理](../05-features/version-workspace/spec.md)            | 随 W02/W03 核对版本排序引导、来源选择、会话恢复及失败重试。                                                                                                                                                                                                                                                     |
| F24 [评审通知](../05-features/pr-review-notify/spec.md)                 | 只读工作区用主机名旁标识提供首次说明与回看。核对连接、配对、项目可访问性及断连恢复，覆盖真实双机。原型评审复用 F08 的允许访问提示，缺资源仍可继续阅读。[只读权限规格](../05-features/team-collaboration/spec.md#权限与宿主边界)                                                                                 |
| F25 [版本验收](../05-features/version-acceptance/spec.md)               | 复用 W04，核对人确认与归档结果。                                                                                                                                                                                                                                                                                |
| F26 [工程部署](../05-features/version-acceptance/spec.md)               | 当前沿[版本验收规格](../05-features/version-acceptance/spec.md)维护工程部署范围。                                                                                                                                                                                                                               |
| F27 [版本总览与可选 SDLC 统计](../05-features/version-overview/spec.md) | 核对未同步提示及继续路径，复用 W04/W05。SDLC 配置缺数据时保持基础版本事实可读。                                                                                                                                                                                                                                 |
| F28 [指标配置与采集](../05-features/overview-metrics/spec.md)           | 复用 W05。首次引导须把目标滚入视口，核对三步、跳过读回、问号重播与探索跟做。旧采集脚本提示可继续配置或刷新。[总览屏内引导][screen-guide]                                                                                                                                                                        |
| F29 [内部集成：CodeHub / WeLink](../05-features/connectors/spec.md)     | 随 G05/F02/F22/F24/F25 核对服务登录与恢复。团队地址生成失败由通知引导问 Monica。群聊并行以行内说明和回执承载，核对默认串行、未知时禁用、两个方向切换都让全员开始新会话。[群聊设置][welink-parallel-switch]                                                                                                      |
| F30 [产物分享](../05-features/artifact-sharing/spec.md)                 | 随 F08 核对分享、更新后复制链接、批注与失败恢复，复用页内控件和提示。                                                                                                                                                                                                                                           |

## 新功能提示

现有提示对应 G04 CLI、F16 快捷跳转、F17 语音输入，沿[定义与筛选][tips]及[启动门控](../../src/renderer/src/components/feature-tips/feature-tip-startup-gate.ts)维护。

- 待状态加载且无其他弹窗后，在符合条件的提示中选择一项，当前 `new` 优先于 `unseen`。每次启动最多自动显示一项。出现过初始设置的会话不叠加提示。
- 展示即按稳定 ID 记录已看，同一 ID 改文案或升级后仍沿用记录。CLI 已配置或平台不支持、语音已启用或已使用时跳过，快捷跳转按已看状态去重。
- 改动时核对适用用户、触发条件、ID、关闭、动作结果和常驻回看。CLI 动作通向「设置 → 通用」。现有三项是交互动画，常驻回看缺口随对应功能处理。

## 产出与维护

按改动定位 G/W/F 行和复用项。核对首次出现、操作、跳过、回看及失败恢复。对录像、模拟演示、屏内帮助和真实控件引导分别取证，记录平台、版本与覆盖范围。复现、缺口和运行记录写入适用的 Issue 或 PR。

已实践的指南与正式演示、海报、漫画及必要可编辑源放 `docs/03-guide/<journey>/`。指南说明前提、操作、结果与恢复，链接验证证据。素材取材于已验证流程，标明示意和真实效果。业务规格从[特性矩阵](../05-features/README.md)进入。

[setup]: ../../src/shared/feature-education/explore/feature-wall-setup-steps.ts
[setup-copy]: ../../src/renderer/src/components/feature-wall/setup/feature-wall-setup-checklist-localized-copy.ts
[integration-setup]: ../../src/renderer/src/components/feature-wall/setup/integrations/ConnectIntegrationsList.tsx
[setup-actions]: ../../src/renderer/src/components/feature-wall/setup/FeatureWallSetupWorkflowActions.tsx
[cli-settings]: ../../src/renderer/src/components/settings/cli/install/CliSection.tsx
[onboarding]: ../../src/renderer/src/components/onboarding/use-onboarding-flow-types.ts
[explore-copy]: ../../src/renderer/src/components/feature-wall/tour/feature-wall-tour-localized-copy.ts
[tours]: ../../src/shared/feature-education/contextual-tours/contextual-tours.ts
[milestone-guide]: ../../src/renderer/src/workbench/project-milestones.tsx
[tips]: ../../src/shared/feature-education/feature-tips.ts
[direction-content]: ../../src/renderer/src/workbench/explore/DirectionWalkthrough.tsx
[direction-e2e]: ../../tests/e2e/workbench/journeys/w01-project-handoff.spec.ts
[screen-guide]: ../../src/renderer/src/workbench/WorkbenchScreenGuide.tsx
[direction-evidence]: https://github.com/forcegravity1989/builder-workbench/pull/640#issuecomment-6824962114
[direction-guide]: ../03-guide/project-direction/README.md
[direction-poster]: ../03-guide/project-direction/journey.jpg
[direction-poster-source]: ../03-guide/project-direction/journey.html
[planning-content]: ../../src/renderer/src/workbench/explore/PlanningWalkthrough.tsx
[planning-guide]: ../03-guide/version-planning/README.md
[acceptance-content]: ../../src/renderer/src/workbench/explore/AcceptanceWalkthrough.tsx
[acceptance-guide]: ../03-guide/version-acceptance/README.md
[delivery-content]: ../../src/renderer/src/workbench/explore/DeliveryWalkthrough.tsx
[delivery-help]: ../../src/renderer/src/workbench/WorkbenchDeliveryHelp.tsx
[delivery-browser-recheck]: https://github.com/forcegravity1989/builder-workbench/pull/669#issuecomment-6895397151
[delivery-guide]: ../03-guide/issue-delivery/README.md
[outcomes-content]: ../../src/renderer/src/workbench/explore/OutcomesWalkthrough.tsx
[welink-parallel-switch]: ../../src/renderer/src/components/bots/settings-view/BotWelinkProjectGroup.tsx
