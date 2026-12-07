# Monica 对 Orca 的改动索引

供整版同步、移植修复和独立检视时按路径查找现行取舍。产品边界和验收依据由 [upstream](../upstream.md) 维护。同步步骤和清单生成命令见 [orca-sync](../../.claude/skills/orca-sync/SKILL.md)。修改入口、确认差异原因或退役定制时更新对应路径与场景；历史版本由 Git 保存。

来源列记录已定位的产品、工程或旧社区补丁，sync_delta 记录本次同步两树的对象差异。对象身份与实际用户旅程分别核对。

## 怎样使用

[路径索引](paths.tsv) 覆盖 Orca v1.4.287（2b532cbb788）与 Monica 源码（6de36d201ea）同路径且内容或模式不同的 975 个文件。新增、删除及迁移通过同步工具另查。下一轮以当时的 Monica main 重新计算，上轮的 v1.4.272 固定清单与逐项处置从 [PR #957](https://github.com/forcegravity1989/builder-workbench/pull/957) 和 Git 历史追溯。

**旅程状态**说明本索引能把差异追到哪里。用户旅程编号引用[探索 BW 规格](../../docs/05-features/explore-workbench/spec.md#w01w05-内容规则)，具体验收以[特性矩阵](../../docs/05-features/README.md)、相应 STATUS 和 [upstream 稳定边界](../upstream.md#2-bw-相对-orca-的稳定边界记录)为准。

- **已定位／已有场景**：补丁和现行调用或已确认的规格能定位到复验入口。场景可能为某条旅程提供支撑，验证整条旅程仍需真实执行。
- **变更关联／主干变更关联**：原差异对应的 PR 能说明所属用户结果。单个路径的现行接线还需从场景入口继续核对。
- **关联支撑**：测试、打包、协议或文档服务于对应场景。该行的文件或门禁通过只说明自身覆盖的环节。
- **旅程待核实／原路径缺失**：保留原来源证据。需要继续核对具体用户动作或迁移后的接替调用，其余状态不据此变更。
- **旧上游对象**：已定位历史 Orca 对象，现有差异证据未指向 Monica 专属用户行为。沿上游采用边界和目标版消费者复核。

| 关联场景 | 用户旅程或入口范围 | 复验入口与判据 | 调用及稳定依据 |
| --- | --- | --- | --- |
| 左侧导航的帮助与反馈挂载 | 横向入口 | 从最左导航打开反馈，关闭菜单后仍可提交。关于与报告崩溃入口在该壳只出现一次，用户确认提交后由执行机 WeLink 读回。 | [入口与接线](../../src/renderer/src/components/sidebar/chrome/help-menu-controller.tsx) · [实现或消费者](../../src/main/ipc/feedback/feedback.ts) · [稳定依据](../../docs/05-features/bw-contribution/STATUS.md) |
| 应用更新入口与会话保存 | 应用维护 | 用旧 Windows 安装包触发自动检查、下载和收起后重开。制造保存失败，确认继续留在应用。重试保存或显式丢弃后才安装，重启独立读回版本与会话。 | [入口与接线](../../src/renderer/src/components/maintenance/update-card/UpdateCard.tsx) · [实现或消费者](../../src/renderer/src/app-shell/updates/updater-beforeunload.ts) · [稳定依据](../../docs/05-features/workbench-release/STATUS.md) |
| 网页批注的滚动锚点与草稿边界 | W03 构建交付的批注入口 | 浏览器打开有内层滚动的页面，确认标记跟随元素。收起同一页再打开保留草稿和贴图，跨文档清理。浮窗交接停在可见的未发送草稿。 | [入口与接线](../../src/renderer/src/components/browser-pane/annotate/viewport/guest-annotation-viewport-bridge.ts) · [实现或消费者](../../src/renderer/src/components/browser-pane/annotate/browser-page-annotation-tray.tsx) · [稳定依据](../../docs/05-features/bw-contribution/STATUS.md) |
| 常用链接的状态栏入口 | W03 构建交付的任务跳转 | 从状态栏打开链接，切项目核对来源。隐藏常用链接，再重启确认显示选择仍生效。 | [入口与接线](../../src/renderer/src/components/status-bar/StatusBarSurface.tsx) · [实现或消费者](../../src/shared/status-bar/status-bar-defaults.ts) · [稳定依据](../../docs/05-features/quick-links/spec.md) |
| 托管 Agent 运行时恢复 | W03 构建交付的运行准备 | 从智能体设置安装，打断下载后续传。校验失败保留旧安装。Windows 发布锁解除后重试，并启动确认选中的运行版本。 | [入口与接线](../../src/main/network/resumable-artifact-download.ts) · [实现或消费者](../../src/main/node-runtime/managed-runtime-installation.ts) · [稳定依据](../../ref/upstream.md#27-同步差异与看护) |
| 原生 Bots 与内外部连接 | Bot 入口。会议助手关联 W04，标签派工关联 W03 | 从侧栏切换 Bot 主机并打开本机 Bot。已有档案恢复时核对无自动外部重连。会前按选定执行机的 WeLink 完成预订、读回及写回。标签派工从维护 tick 进入。 | [入口与接线](../../src/renderer/src/components/bots/SidebarBotsSection.tsx) · [实现或消费者](../../src/main/runtime/rpc/methods/bots.ts) · [稳定依据](../../ref/upstream.md#bw-产品入口与服务去向) |
| 缺失目录入口文档的预览恢复 | W03 评审通知 N14 | 从配对宿主的评审任务打开 HTML。授权资源缺失时仍能读入口和其余允许读取的资源。尝试越出允许范围，核对宿主和工作树校验。 | [入口与接线](../../src/main/browser/document-preview/doc-preview-grant-registry.ts) · [实现或消费者](../../src/shared/document-preview/doc-preview-file-access.ts) · [稳定依据](../../docs/05-features/pr-review-notify/spec.md#验收点) |
| 项目纳入与本机克隆 | W01 明确方向 | 从空项目墙或目标项目组添加项目。选中远端卡的「克隆到本机」时核对目标本机和预填 URL，取消不创登记，成功后在目标项目组读回。 | [入口与接线](../../src/renderer/src/workbench/ProjectWallPage.tsx) · [实现或消费者](../../src/renderer/src/components/sidebar/project-admission/dialog/AddRepoDialog.tsx) · [稳定依据](../../docs/05-features/project-intake/STATUS.md) |
| 移除项目与宿主身份 | W01 项目纳入的反向操作 | 在项目墙、设置或主工作树选择移除，核对确认中的宿主和登记。以本机与配对宿主同名项目验证只移除所选登记。 | [入口与接线](../../src/main/ipc/repos/repo-catalog-handlers.ts) · [实现或消费者](../../src/renderer/src/components/sidebar/workspace-actions/deletion/delete-worktree-flow.ts) · [稳定依据](../../docs/05-features/project-intake/spec.md) |
| 版本侧栏、固定工作区与绑定 | W02 制定版本计划、W03 构建交付 | 从版本区打开已有工作区或新建，检查版本归属与选中状态。对配对宿主上的工作树绑定、更改、清除后独立读回，失败时确认可重试写入。 | [入口与接线](../../src/renderer/src/workbench/version-binding-port.ts) · [实现或消费者](../../src/main/runtime/rpc/methods/workspaces/worktree-set-method.ts) · [稳定依据](../../docs/05-features/version-workspace/STATUS.md) |
| 版本计划与验收的会话草稿 | W02 制定版本计划、W04 验收成果 | 在版本页点开始计划或开始验收，确认所属工作树、完整 Skill 包和未发送草稿。手动进入版本流程后查看自动化列表，确认未创建额外定时项。 | [入口与接线](../../src/renderer/src/workbench/open-workflow-draft.ts) · [实现或消费者](../../src/main/automations/dispatch/automation-dispatch-request.ts) · [稳定依据](../../docs/06-module/会话与执行.md) |
| 任务来源、详情与工作区开工 | W02 关联任务、W03 构建交付 | 从版本或任务来源切换 GitHub Issue/PR 和 CodeHub Issue/MR，打开详情并返回。按已有材料或明确预填发起工作区，读回宿主、任务与绑定。 | [入口与接线](../../src/renderer/src/components/task-page/TaskPage.tsx) · [实现或消费者](../../src/renderer/src/components/new-workspace/composer/composer-modal-data.ts) · [稳定依据](../../docs/05-features/task-management/STATUS.md) |
| 评审讨论与来源宿主 | W03 构建交付 | 从通知或 PR/MR 条目打开实际评审，会话确认完整讨论与检查状态。对配对宿主独立核对仓库身份和读取账号。 | [入口与接线](../../src/main/github/client/fetch/get-pr-comments.ts) · [实现或消费者](../../src/main/runtime/integrations/github/runtime-github-review-query-commands.ts) · [稳定依据](../../docs/05-features/pr-review-notify/STATUS.md) |
| 首次设置与项目接入引导 | W01 明确方向的首次准备 | 用干净桌面配置打开首次设置，核对 GitHub、CodeHub 和 WeLink 的引导与跳过条件。完成或跳过后在空项目墙打开添加流程。 | [入口与接线](../../src/renderer/src/components/onboarding/IntegrationsStep.tsx) · [实现或消费者](../../src/renderer/src/components/setup-guide/SetupGuideModal.tsx) · [稳定依据](../../docs/04-design-system/guidance.md) |
| 设置的宿主作用域 | 连接与配置入口 | 在设置切换本机和已配对宿主，检查 Agent、终端、Git 和连接器编辑目标。保留 W3 账号及 Bot 执行机各自的入口和范围。 | [入口与接线](../../src/renderer/src/components/settings/page/settings-page-renderer.tsx) · [实现或消费者](../../src/renderer/src/components/settings/bots/BotConnectorsSection.tsx) · [稳定依据](../../ref/upstream.md#23-需要在同步时保留的稳定扩点) |
| 团队配对、重连与访问等级 | W01 跨主机项目接入、W03 跨主机协作的前置 | 用两台实际设备读取团队目录，从团队链接登记或重认证，检查身份、访问等级和项目归属。手动断开后重开桌面或刷新 Web，再由用户主动连回。 | [入口与接线](../../src/main/workbench/team-collaboration/team-host-sync.ts) · [实现或消费者](../../src/main/runtime/rpc/server/pairing/device-registry.ts) · [稳定依据](../../docs/05-features/team-collaboration/STATUS.md) |
| 远程工作区的持续只读 | W03 跨主机协作的权限边界 | 从只读配对身份打开远程工作区，在状态刷新、重连和结构化会话写入失败后检查仍显示只读，并保留用户输入。 | [入口与接线](../../src/main/runtime/rpc/methods/host-management/status.ts) · [实现或消费者](../../src/renderer/src/components/native-chat/session/structured/delivery/structured-agent-session-send-runtime.ts) · [稳定依据](../../ref/upstream.md#27-同步差异与看护) |
| Monica 壳的产品入口与服务出口 | 产品边界 | 检查设置、帮助、Bots、Skill 分享以及独立 BW 宿主。被停用的账号、公告和移动专用云通道不触发后台连接。现行主动导入、配对及内部集成仍能沿实际入口完成。 | [入口与接线](../../src/main/startup/cloud-startup/main-process-relay-startup.ts) · [实现或消费者](../../src/main/orca-profiles/cloud-auth/profile-cloud-auth-config.ts) · [稳定依据](../../ref/upstream.md#bw-产品入口与服务去向) |
| W3 登录与浏览器配置 | 账号和浏览器的横向能力 | 在本机登录 W3，从工作区终端或 Chat 打开普通链接，核对配置选择。对文档预览、配对与 SSH 入口分别读回来源，退出并重启核对 W3 清理。 | [入口与接线](../../src/main/ipc/w3-account-ipc.ts) · [实现或消费者](../../src/renderer/src/lib/browser/workspace/workspace-browser-link-open.ts) · [稳定依据](../../docs/05-features/w3-account/spec.md) |
| 自管产物分享与链接批注 | W03 分享评审材料、W04 分享验收证据 | 从浏览器、编辑器或 CLI 发布本地 HTML，通过团队链接打开，核对本地资源与分享页元素批注。重启后读回已发布记录，撤回后再用链接验证。 | [入口与接线](../../src/cli/artifacts/artifacts.ts) · [实现或消费者](../../src/renderer/src/components/artifacts/artifact-publish-flow.ts) · [稳定依据](../../docs/05-features/artifact-sharing/STATUS.md) |
| Monica 使用助手与探索入口 | 探索 W01–W05 的通用引导 | 从帮助打开使用助手，切换项目后继续。打开建议的页面、演示或跟做入口，确认回到对应真实控件，不以样例播放代替真实旅程。 | [入口与接线](../../src/renderer/src/workbench/improvement/open-monica-support.ts) · [实现或消费者](../../src/renderer/src/app-shell/AppWorkspaceShell.tsx) · [稳定依据](../../docs/05-features/explore-workbench/spec.md) |
| Monica 显示名与版本身份 | 桌面产品基础 | 安装后检查窗口、托盘、关于和更新设置。正式产品版本来自安装包，Orca 上游版单列，插件兼容仍按上游版本。 | [入口与接线](../../src/shared/i18n/monica-display-name.ts) · [实现或消费者](../../src/main/tray/system-tray.ts) · [稳定依据](../../ref/upstream.md#23-需要在同步时保留的稳定扩点) |
| 原生自动化草稿与单次运行 | 自动化入口。计划或验收委派关联 W02/W04 | 在自动化页从已选宿主打开显式草稿，选工作树后保存。单次运行带一次性提示，回读定义与本轮日志确认定义没有被覆盖。 | [入口与接线](../../src/renderer/src/components/automations/authoring/AutomationEditorDialog.tsx) · [实现或消费者](../../src/main/runtime/rpc/methods/automations/automations.ts) · [稳定依据](../../docs/06-module/会话与执行.md) |
| DSH 启动与 Windows 历史恢复 | W03 构建交付的智能体执行 | 在 Windows 本机工作区启动 DSH，核对原 backend 和标题。生成真实会话后在会话历史搜索，恢复同一会话 ID、目录与宿主。测试通过只说明对应协议。 | [入口与接线](../../src/shared/agent-status/title/providers/dsh-terminal-title.ts) · [实现或消费者](../../src/main/ai-vault/scanners/dsh/session-scanner-dsh-source.ts) · [稳定依据](../../ref/upstream.md#27-同步差异与看护) |
| Monica 使用上报与同意设置 | 运营能力 | 从隐私设置切换上报选择，在授权环境核对发送目的地、批次和恢复后的选择。反馈与崩溃另外走实际用户提交入口。 | [入口与接线](../../src/main/telemetry/client.ts) · [实现或消费者](../../src/main/telemetry/posthog-transport.ts) · [稳定依据](../../docs/05-features/monica-product-usage/spec.md) |
| GitHub、CodeHub 与内部集成凭据 | W01 项目准备、W03 任务与评审 | 在选定执行宿主接通 GitHub 或 CodeHub，任务和评审读回同一仓与账号。Windows 本机先让认证失败，再恢复并检查普通预检和当前任务页更新。 | [入口与接线](../../src/main/preflight/agent-detection.ts) · [实现或消费者](../../src/main/ipc/source-control/github-account-handlers.ts) · [稳定依据](../../docs/05-features/connectors/STATUS.md) |
| 版本总览与项目级指标 | W05 查看效果 | 从项目或版本入口打开总览。按项目切换指标选项，重启后读回选中项目的指标设置、目标数、未完成数和验收结论。 | [入口与接线](../../src/renderer/src/workbench/project-page-state.ts) · [实现或消费者](../../src/main/persistence/applying-settings/settings-update.ts) · [稳定依据](../../docs/05-features/version-overview/STATUS.md) |
| 本机配置分歧时的启动恢复 | 应用启动恢复 | 用隔离配置制造 JSON 和 SQLite 分歧。不同时间默认选较新，时间相同或未知不推荐，选定后检查归档和独立读回。 | [入口与接线](../../src/main/persistence/profile-state/startup/profile-state-startup-recovery-dialog.ts) · [实现或消费者](../../src/main/persistence/loading-store/profile-loading/loaded-state-parsing.ts) · [稳定依据](../../ref/upstream.md#23-需要在同步时保留的稳定扩点) |
| 研发门禁与验收入口 | 研发保障 | 远端走 Workbench PR 白名单及对应特性验收入口。按受影响的工作旅程验证真实结果，测试或配置文件只提供相应门禁。 | [入口与接线](../../tests/playwright.config.ts) · [实现或消费者](../../tests/e2e/workbench-allowlist.ts) · [稳定依据](../../docs/development.md#验收依据) |
| 桌面构建、包身份与签名 | 研发保障 | 以当前提交从发布入口出包，核对 Windows 安装包名、安装后的显示名、版本和更新源。macOS 核对签名与实际包内辅助程序，依据各平台发布记录。 | [入口与接线](../../config/electron-builder.config.cjs) · [实现或消费者](../../config/scripts/build-win-workbench.mjs) · [稳定依据](../../docs/05-features/workbench-release/STATUS.md) |
| 版本匹配的 CLI 指南与 Skill 分发 | 入口和分发支持 | 在运行中的客户端执行已解析的 Orca CLI `skills get bw`，核对本版导航与动作。按项目分发后独立读取完整包，以及 CLI-only 指南仍从 CLI 读取。 | [入口与接线](../../src/cli/skills/bundled-skill-guides.ts) · [实现或消费者](../../config/scripts/skills/bundle-generation/generate-bundled-skill-guides.mjs) · [稳定依据](../../ref/upstream.md#bw-产品入口与服务去向) |
| Cursor 额度的执行账户归属 | W03 执行准备的账户状态 | 从本机和配对宿主的 Agent 账户检查 Cursor 用量。切换账户后确认旧读数不会归给新账户，暂时无法识别当前账户时保留证据边界。 | [入口与接线](../../src/main/rate-limits/cursor-usage-account-policy.ts) · [实现或消费者](../../src/main/rate-limits/service/service-full-cycle-preparation.ts) · [稳定依据](../../ref/upstream.md#27-同步差异与看护) |
| Agent 看板的启用入口 | 智能体看护的横向入口 | 用干净的 Monica 配置进入设置的实验功能，搜索并打开 Agent Dashboard 开关。主动开启后从工作区侧栏打开看板。关闭时检查主导航沿原可见规则。 | [入口与接线](../../src/renderer/src/components/settings/advanced/ExperimentalPane.tsx) · [实现或消费者](../../src/renderer/src/components/dashboard/settings/AgentDashboardExperimentalSetting.tsx) · [稳定依据](../../ref/upstream.md#07-bw-桌面入口核对) |
| 终端与工作区的分栏布局 | W02/W03 工作区内的横向操作 | 切换前台和后台工作区并打开或收起资源管理器，核对当前终端、标签焦点和分栏控制。使用 Bot 或版本工作区时同时检查原生页头与分栏的位置。 | [入口与接线](../../src/renderer/src/components/terminal/workbench/TerminalSurface.tsx) · [实现或消费者](../../src/renderer/src/components/tab-group/TabGroupSplitLayout.tsx) · [稳定依据](../../ref/upstream.md#23-需要在同步时保留的稳定扩点) |
| 桌面配置目录与首次工作区 | 应用启动与旧档覆盖升级 | 分别从稳定安装包、开发树及旧 Windows 配置启动，核对实际配置目录和默认工作区位置。已有目录和用户环境仍可恢复，显式选择读取实际值。 | [入口与接线](../../src/main/startup/configure-process.ts) · [实现或消费者](../../src/main/persistence/loading-store/profile-loading/loaded-state-parsing.ts) · [稳定依据](../../docs/05-features/workbench-release/STATUS.md) |
| 弹窗与通知提示的共用交互 | 界面共用依赖 | 从帮助打开反馈，触发校验提示。展开通知详情观察堆叠重排，点击提示时确认当前反馈弹窗仍打开。 | [入口与接线](../../src/renderer/src/components/sidebar/sidebar-feedback/SidebarFeedbackDialog.tsx) · [实现或消费者](../../src/renderer/src/components/ui/dialog.tsx) · [稳定依据](../../docs/04-design-system/guidelines.md) |
| 内置主题的装载与选择 | 桌面资源共用依赖 | 从已安装桌面的设置进入外观，选中 Claude Warm。核对设置读回与实际生效主题，同时从包内确认主题清单和插件版本。 | [入口与接线](../../src/renderer/src/components/settings/appearance/themes/use-catalog-app-themes.ts) · [实现或消费者](../../src/main/plugins/bootstrap/plugin-bundled-bootstrap.ts) · [稳定依据](../../ref/upstream.md#23-需要在同步时保留的稳定扩点) |
| fork 项目向主仓评审 | 任务开工与评审 | 从 fork 发起评审，确认推到自己的分支、目标是主仓；两个仓同号 PR 打开正确的讨论。 | [主干改动 #919](https://github.com/forcegravity1989/builder-workbench/pull/919) |
| W3 使用统计 | 内部隐私设置 | 关闭上报后停止发送，启用时以当前安装与可用的 W3 身份汇总。 | [主干改动 #958](https://github.com/forcegravity1989/builder-workbench/pull/958) |
| Windows GitHub 任务身份 | Windows 任务页 | 留在任务页完成 GitHub 登录，无需重启或手动刷新，旧认证提示会自动消失；普通预检也能读到恢复后的登录状态。 | [主干改动 #960](https://github.com/forcegravity1989/builder-workbench/pull/960) |
| 全局能力与项目侧栏分区 | W01 项目切换、W02/W03 工作区内导航 | 切换项目和任务页，确认全局 Bots、自动化等入口与当前项目工作区分区保持清晰，工作区标题不重复显示图标。 | [主干改动 #888](https://github.com/forcegravity1989/builder-workbench/pull/888) |
| Bot 连接器与集成映射 | Bots 设置与连接器 | 在单 Bot 和全局设置检查新连接入口仅提供 Google、GitHub、Slack、Webhooks，既有其他连接仍可识别。 | [主干改动 #892](https://github.com/forcegravity1989/builder-workbench/pull/892) |
| 任务来源与集成设置 | W01 准备接入、W03 任务交付 | 在任务设置检查 GitHub、CodeHub 两个来源，沿各自入口进入对应集成设置。确认任务卡片只提示 GitHub 和 CodeHub，首次引导仍提示 WeLink。 | [任务来源 #896](https://github.com/forcegravity1989/builder-workbench/pull/896) · [独立翻译键 #966](https://github.com/forcegravity1989/builder-workbench/pull/966) |
| 同名 Bot 的显示身份 | Bots 列表与任务行 | 创建两个同名 Bot，核对序号一致且点击后进入对应 Bot。 | [主干改动 #905](https://github.com/forcegravity1989/builder-workbench/pull/905) |
| 紧凑模式的 Bot 聊天行 | Bots 列表与工作区紧凑模式 | 进入紧凑模式后首次查看 Bot 侧栏，聊天行默认折叠，展开后的主动选择可用。 | [主干改动 #906](https://github.com/forcegravity1989/builder-workbench/pull/906) |
| 任务页项目筛选 | W03 任务来源与项目范围 | 构造同名孪生项目，在 GitHub、GitLab 等剩余调用方核对选择去重，任务筛选与工作区范围独立写入。 | [主干改动 #913](https://github.com/forcegravity1989/builder-workbench/pull/913) |
| 链接和文件预览的侧边标签页 | W02/W03 工作区浏览器与文档预览 | 切换内置浏览器的侧边标签页设置，从编辑器和资源管理器打开文件预览。关闭时回到原默认位置。 | [主干改动 #917](https://github.com/forcegravity1989/builder-workbench/pull/917) |
| 工作区列表的主机分组与行展示 | W02/W03 工作区列表 | 在两个宿主下核对分组和工作区归属，时间右对齐且悬浮操作可达。 | [主干改动 #921](https://github.com/forcegravity1989/builder-workbench/pull/921) |
| 内置浏览器首次登录引导 | W01 首次准备、工作区浏览器 | 从首次提示进入能保留登录状态的内置浏览器配置，再次打开核对选择和会话。 | [主干改动 #929](https://github.com/forcegravity1989/builder-workbench/pull/929) |
| 终端链接菜单与任务入口 | W03 终端与任务导航 | 打开终端链接菜单并验证 Alt+Click 打开任务。确认 Chat 或看板打开链接沿实际工作区路由。 | [主干改动 #936](https://github.com/forcegravity1989/builder-workbench/pull/936) |
| Windows Cursor 读取 Claude 共享钩子 | W03 Windows 智能体执行 | 从含旧版托管项与用户项的配置升级，重复启动；核对同一 Cursor 会话可读文件、运行 Shell，用户自配命令与参数完整保留。 | [共享配置的取舍与源码](../upstream.md#27-同步差异与看护) · [问题与复现](https://github.com/forcegravity1989/builder-workbench/issues/973) |
| Windows Cursor 系统证书配置 | W03 Windows 智能体执行准备 | 在 Windows 用干净配置启动 Cursor，检查系统证书环境变量。已有用户值和主动删除后的选择可读回。 | [主干改动 #959](https://github.com/forcegravity1989/builder-workbench/pull/959) |
| Codex 托管配置与历史读取 | 智能体账户与会话 | 以尚无配置的账户注册后启动；关闭、开启历史共享并触发重试，核对来源账户与实际读到的会话。 | [托管配置](../../src/main/codex-accounts/managed-homes/codex-config-mirror.ts) · [历史路由](../../src/main/codex-accounts/runtime-home/routing/runtime-home-service-managed-home.ts) · [采用边界](../upstream.md#04-智能体同步矩阵) |
| CodeAgent 终端启动与历史恢复 | W03 智能体执行与会话恢复 | 在终端选择并启动 CodeAgent CLI，核对运行状态和历史列表。使用原会话 ID 恢复，确认恢复前后仍归对应工作目录与会话来源。 | [主干改动 #964](https://github.com/forcegravity1989/builder-workbench/pull/964) |
| 本机 Bot 接入 WeLink | Bots 设置与 WeLink 消息 | 从不同模板的本机 Bot 设置连接 WeLink。在群内触发一次聊天，核对消息进入对应 Bot，停用后的消息按可用性处理。 | [主干改动 #971](https://github.com/forcegravity1989/builder-workbench/pull/971) |
| 固定例会准备与纪要 | 会议助手 | 按已有例会配置准备议题与与会人，经用户确认后订会并核对结果。会后读取纪要与写回结果。 | [主干改动 #968](https://github.com/forcegravity1989/builder-workbench/pull/968) |
| HTTPS 站点证书确认 | 内置浏览器 | 用受控的非本地 HTTPS 站点触发可确认的证书告警，检查提示、取消和确认。使用正常证书访问时核对无需确认。 | [主干改动 #969](https://github.com/forcegravity1989/builder-workbench/pull/969) |

整版同步的双基线验证及命令见 [orca-sync](../../.claude/skills/orca-sync/SKILL.md#交付与下次起点)。日常改动按[开发与检视规范](../../docs/development.md#orca-稳定差异随-pr-维护)同步更新受影响的路径和场景。

“与共同祖先相同”只说明树内容的净结果。来源列记录版本与补丁，旅程列记录可核实的现行行为。仅在社区实现与 Monica 已上线行为无法兼得时，向产品负责人说明具体用户操作和影响。
