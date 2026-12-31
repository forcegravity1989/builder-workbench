# Monica 对 Orca 的改动索引

供开发、同步和独立检视时维护产品行为、查找原生路径及现行取舍。行为或接线变化时按[开发规范](../../docs/development.md#orca-稳定差异随-pr-维护)更新。产品决定见特性规格，采用范围见 [upstream](../upstream.md)，同步步骤见 [orca-sync](../../.claude/skills/orca-sync/SKILL.md)。

## 怎样使用

Windows 双击 [open-matrix.cmd](open-matrix.cmd)。也可在装好仓库依赖后从仓根执行 `node tests/monica-e2e/inventory.mjs --matrix`，打开 `.bw/runtime/verification/monica-e2e/matrix.html`。生成时只发现用例，不启动桌面。生成的单文件可离线查看，切换分支或修改用例后重新生成。按标题、编号、修改点或用例搜索。长编号显示不重复的前缀，展开「溯源索引」可复制完整编号。引用时始终用完整编号。

[行为](behaviors/)记录用户结果和应保留的差异，[场景](scenes/)连接复验入口与调用依据，[路径](paths/)记录原生文件的差异来源。普通脚本和真机脚本引用实际断言的修改点或条件。可按验证方式筛选，同一条件两边有关联仍只计一次，清单、反向索引和 HTML 由程序汇总，不提交生成物。实际结果、截图与未验范围留在当次报告和 PR。

**待恢复**表示升级前已知缺失。按验收要求看缺口，有细分条件就逐条算，否则按修改点算一次。同一要求只计一次。「有脚本」含普通、真机或两者合用。「仅有步骤」表示写了操作和预期，尚未关联能验证该要求的专项脚本。先查独立评测和可复用环境，再判断是否需要人参与。「待补」表示两者都缺。只关联到点的脚本不能替条件记数，独立评测另查。

### 维护行为与修改点

1. 从用户目标和原入口查旧项。已有目标就在原文件修订，用稳定键细分可独立变化的点和条件。仅新增目标时从仓根执行 `node ref/orca-customizations/w.mjs new`，每个目标执行一次。工具独占创建空模板并输出完整编号，和 Issue、PR 及开发顺序无关。保留历史编号，禁止手工续号、改号或复用退役编号。
2. 编辑 [behaviors/M039.json](behaviors/M039.json) 这类记录。写分组 `group`、标题 `title`、操作 `action`、环境 `environment`、缺口 `gap`（空串或「待恢复」）、来源 `sources`、引用的场景名 `scenes`、当前基线对照 `orca`。来源和场景都是字符串数组。来源填核实过差异的本仓 PR 号或实现提交哈希。PR 尚未建立时先提交实现，引用实现提交。不能把 Issue 号当作 PR。
3. 对本次编辑的行为执行 `node ref/orca-customizations/w.mjs save M039`，替换为实际编号，可传多个。工具只重算指定记录的内容指纹。两分支改同一行为的不同字段也会在指纹行冲突。先对照共同基线和双方用户结果，逐项决定保留内容，清理冲突标记再执行 save，不能整份选一边。不同目标意外生成同号会在同一路径冲突，合入前给未发布的新项重新生成并核对所有引用。
4. 从仓根执行 `node .claude/skills/orca-sync/scripts/review.mjs matrix <PR基线提交>` 和 `node tests/monica-e2e/inventory.mjs`。前者检查行为、场景、路径及历史变动，后者按[专项验证说明](../../tests/monica-e2e/README.md)核实用例关联。不要提交模板空值。来源、同义重复、判据与实际覆盖由[独立检视](../../docs/development.md#独立检视)核实。

- **逐点写判据**。在同一文件写功能 `feature`、用户意图 `intent` 和修改点 `changes`。键以英文字母开头，后续用英文字母、数字或短横线，保持引用稳定。每点写动作 `label`、改动类型 `type`、原因与差异 `origin`、可观察结果 `expected`、行来源中的一项 `source`、当前维护方 `owner`（Monica 或 Orca）和退出条件 `exit`。按实际差异选择 Orca 原生改造、Orca 同步回归修复、Orca 原生缺陷修复、Monica 功能扩展或 Monica 独立新增。写清上游接管须满足的等效条件，独立能力写何时可撤销看护。
- **同一预期下分条件**。入口、初始状态或限制可独立失败时，在点内用 `conditions` 维护稳定短键与用户能辨认的情形，键格式同修改点。例，`M096/current/links` 表示从状态栏的常用链接打开，再切回原标签。编辑器、文件树、验收报告各有独立条件。共用的预期仍只写一次，单一条件不必拆。用「只坏了这一项，用户会看到什么不同」检验边界。例，悬停能看到删除和确认后确实删除可以分别失效，分开登记。换一组分支名、同一操作重复执行、等待画面稳定都留在用例里，不把测试数据的组合扩成 W 条件。不同来源、维护方或退出条件继续拆成修改点。条件不写测试编号、当轮成绩或操作脚本。旧用例未细分时只算关联到点。
- **难以推断的依赖**。仅在跨层、共用机制、入口分流或旧数据迁移难以从路径判断时，用 `dependencies` 写可定位的符号或入口，以及它如何影响用户结果。例如编辑器单独找邻窗，改动时回查兄弟窗格选择。保持键与说明可检索，符号迁移时跟踪到实际处理处。每轮完整调用图和临时推断不入 W。
- **经人确认后退役**。按[退出规则](../../docs/development.md#orca-稳定差异随-pr-维护)清理退出点及其引用，保留共用用例中仍有效的判据。反查对应编号在同步评测、路径索引、用例和规格中的用途，复核实际清单。基线检查在提交号之后追加 `--retire M001/key/condition M002/key M003`，换成已确认的验收条件、点或整行。清单须与实际删除完全相符，命令只核对差集，不能代替人确认。保留点时逐个列出移除的条件，撤整点或整行时仅列父项。条件含义变化须重查旧证据，不能改写同键来代替退役。PR 正文写明人的决定和范围。在本 PR 的普通提交末尾空一行，每个相对目标分支退役的键写一行 `W-Retire: M001/key/condition`，不要重复。合并前按最新目标分支复核整行或整点下的内容。如新增了条件或含义变化，重新向人确认范围。CI 只取本分支新增的非合并提交中的这些声明，与实际删除逐项比对。本分支临时新增又撤销的键无需声明。原号和条件键不复用。

### 按路径查场景

**日常 PR 对账**。矩阵结构检查不能发现从未登记的文件。凡改动原生入口或路径索引，在已提交的候选上，用 [采用的源码锚点](../upstream.md#01-上游版本锚点)替换下方两处 O，输出到仓外。两次填同一版本，只对账当前定制，不升级社区。

```sh
node .claude/skills/orca-sync/scripts/inventory.mjs O HEAD O > <仓外路径>/paths.json
node .claude/skills/orca-sync/scripts/check-index.mjs <仓外路径>/paths.json
```

对照 PR 文件清单逐条看漏记和多记。首次修改社区文件要补路径、原因、来源和关联场景。改回原样或仅 Monica 存在时移出原生索引，有效行为仍保留。索引路径齐全也要反查用户结果和脚本。无源码对象时标明未核实。其他 PR 遗留另列，整版同步按同步 Skill 全量处理。

从仓根执行 `node ref/orca-customizations/w.mjs path src/main/示例.ts`，传入原生文件相对仓根的准确路径，用正斜杠。执行 `node ref/orca-customizations/w.mjs scene "场景名"` 查场景。两条命令都打印对应文件路径，不存在时才创建。文件名来自完整标识的摘要和可读片段，按真实路径或场景名搜索即可。迁移路径或更名时通过命令生成新文件，移交原依据并核对所有引用后移除旧文件。

- 场景写名称 `name`、旅程或入口范围 `scope`、复验入口和判据 `acceptance`、调用与稳定依据 `references`。沿用已登记名称，引用资料的相对链接以本目录为起点。
- 路径写 `path`、关联场景数组 `scenes`、共同祖先比较 `comparison`、证据状态 `status`、依据线索 `evidence`、来源分类 `category`、来源证据 `source`、旅程状态 `journey`、归属依据 `reason`。仅有证据的旧上游对象可以没有关联场景。
- [采用基线](baseline.json) 的 `release` 对应 [upstream](../upstream.md) 采用版本，`since` 是增量核对起点。只在整版同步完成增量核对后推进到实际检查过的同步前主干提交。日常 PR 不改它。

[路径记录](paths/) 记录 Monica 与当前已采用的 Orca 基线之间，同路径但内容或模式不同的文件。保留仍有效的原始来源，每次用当时的 main 重新计算，采用基线见 [upstream](../upstream.md)。新增、移除和迁移另外对照 Git 与现行入口；没有同路径差异的存量行为仍按矩阵复验。

[原生聊天窗格页头](../../src/renderer/src/components/native-chat/pane/actions/NativeChatPaneHeader.tsx) 为 Monica 的聊天操作区样式提供独立选择器。同步时保留这处挂载，复验判据见 [upstream 稳定差异](../upstream.md#27-同步差异与看护)。

智能体模型接入复用[凭据文件读写](../../src/main/credentials/credential-file-io.ts)与[条件原子发布](../../src/main/filesystem/atomic-file-publication.ts)。同步这两处时，分别核对跨桌面配置读回与外部编辑冲突恢复。[接入事务](../../src/main/workbench/agent-model-connection/native-transaction.ts)会先在私有记录中确认发布，再丢弃暂存文件或待删除的旧配置；外部改动不能仅因内容相同就被认作本次发布。[DeepSeek Harness 凭据](../../src/main/workbench/agent-model-connection/dsh-credential-file.ts)使用原生文件锁和原子替换；原生客户端无锁读取，共享凭据文件不得在替换过程中暂时消失。支持目标的安装与版本仍独立检测；[Windows](../../src/main/workbench/agent-model-connection/windows-native-launch.ts)和[POSIX](../../src/main/workbench/agent-model-connection/posix-native-launch.ts)只解析可核对的本机执行文件，版本探测不继承加载器或认证覆盖，也不执行用户自定义启动命令。预览仅展示 diff，不再要求退出或路由风险确认；文件、事务或依赖保护不能绕过。

自定义提供商图标（M238）通过[受限图片加载](../../src/main/workbench/agent-model-connection/provider-icon-loader.ts)复用[链接预览网络边界](../../src/main/link-preview/link-preview-page-fetch.ts)。更新两处时核对每次跳转只访问公开 HTTPS、沿用[配置的代理与绕过规则](../../src/main/workbench/agent-model-connection/provider-icon-network.ts)、不向源站发送认证，以及图标保存后无需访问源站。

**旅程状态**说明本索引能把差异追到哪里。用户旅程编号引用[探索 BW 规格](../../docs/05-features/explore-workbench/spec.md#w01w05-内容规则)，具体验收以[特性矩阵](../../docs/05-features/README.md)、相应 STATUS 和 [upstream 稳定边界](../upstream.md#2-bw-相对-orca-的稳定边界记录)为准。

- **已定位／已有场景**：补丁和现行调用或已确认的规格能定位到复验入口。场景可能为某条旅程提供支撑，验证整条旅程仍需真实执行。
- **变更关联／主干变更关联**：原差异对应的 PR 能说明所属用户结果。单个路径的现行接线还需从场景入口继续核对。
- **关联支撑**：测试、打包、协议或文档服务于对应场景。该行的文件或门禁通过只说明自身覆盖的环节。
- **旅程待核实／原路径缺失**：保留原来源证据。需要继续核对具体用户动作或迁移后的接替调用，其余状态不据此变更。
- **旧上游对象**：已定位历史 Orca 对象，现有差异证据未指向 Monica 专属用户行为。沿上游采用边界和目标版消费者复核。

**父目录多仓项目**。按[多仓旅程](../../docs/05-features/project-intake/spec.md#多仓项目的完整旅程)准备 A、B 两个仅以目录加入的仓、无关单仓和第二台主机。对照同步前后的同一份矩阵，分开记录本机、模拟服务、真实双机的结果。原生入口即使自动合并，也要沿[稳定扩点](../upstream.md#23-需要在同步时保留的稳定扩点)复核自有模块。按编号查上方矩阵：

- **W01 明确方向**。M217、M220 对照单仓和父目录的墙卡、总览、名片、里程碑及增删仓。M219、M221 与 M199 核对群登记、主机发现及同源合卡。M229、M230 核对删至一仓和同源仓路径大小写。
- **W02 制定版本计划**。M222 核对本机归档和单份发布。M227、M228、M231 分别核对冲突取消、工作稿撤销和归档失败后旧版读回。
- **W03 构建交付**。M218、M223、M224、M232 核对成员筛选、详情写回、普通开工与目标绑定、补加仓后的筛选。GitHub 和 CodeHub 分别执行，不能以列表出现代替写回及工作区归属。
- **W04 验收成果**。M225 核对固定计划及验收快照。用验收稿重复 M227、M228，读回正式记录和工作稿。
- **W05 查看效果**。M226 对照项目级指标和正式清单任务数。M217 增删后再由另一台主机更新读回。

同步脚本按路径索引的「关联场景」选取复验项。旅程编号 W01–W05 用于人工核对，不能单独触发复验。发现入口迁移、间接调用或 Monica 自有模块变化时，对照上述清单，把未被选中的受影响编号和理由填入 `REVIEW.json` 的 `extra`，运行 `review.mjs check` 后核对输出。标为「待恢复」的用例单独比较，不用相邻用例通过代替。涉及服务升级时按[服务说明](../../services/bw-share/README.md)用隔离数据验证旧版升级、备份恢复与历史读回。内网网关 TLS、真实 WeLink 群与跨机同步分别留证，缺环境时标未验。

复验网页批注场景时，先在「设置 → 浏览器」核对「独立显示『注释页面元素』快捷按钮」默认开启。在 Monica 网页地址栏右侧点击独立批注按钮，确认一键进入/退出网页批注，点元素保存批注；同时核对相邻工具按钮与「⋯」菜单仍可正常触发抓取页面元素与在截图上绘制。随后在设置中关闭该开关，确认地址栏还原上游三合一入口表现。开关与独立按钮由[共享浏览器工具栏](../../src/renderer/src/components/browser-pane/assemble-chrome/toolbar/browser-chrome-toolbar.tsx)与[独立批注按钮](../../src/renderer/src/workbench/browser/BrowserAnnotateShortcutButton.tsx)薄挂载，同步后也复验共享主机的两种网页宿主与文档预览的默认工具。

整版同步的双基线验证及命令见 [orca-sync](../../.claude/skills/orca-sync/SKILL.md)，独立盘点和取证见 [orca-sync-eval](../../.claude/skills/orca-sync-eval/SKILL.md)。

“与共同祖先相同”只说明树内容的净结果。来源字段记录版本与补丁，旅程字段记录可核实的现行行为。仅在社区实现与 Monica 已上线行为无法兼得时，向产品负责人说明具体用户操作和影响。

### 版本屏的浮动标题栏

在计划或验收屏收起会话栏和左侧栏后，点击顶部按钮恢复列表。复验 [工作区壳](../../src/renderer/src/app-shell/AppWorkspaceShell.tsx) 和 [板面标题栏样式](../../src/renderer/src/workbench/version-cycle/version-cycle.css) 对浮动控件的预留。行为依据见[版本工作区规格](../../docs/05-features/version-workspace/spec.md)。

### 跨主机复制并继续

[团队协作规格](../../docs/05-features/team-collaboration/spec.md#复制并继续)依赖[工作树菜单](../../src/renderer/src/components/sidebar/workspace-actions/context-menu/WorktreeContextMenuPopup.tsx)、[工作区壳](../../src/renderer/src/app-shell/AppWorkspaceShell.tsx)、[原生交接弹窗](../../src/renderer/src/components/agent-session-continuation/AgentSessionContinuationDialog.tsx)和[续接启动](../../src/renderer/src/lib/agent-session/launch/continuation/launch-agent-session-continuation.ts)。后台启动沿[新标签页](../../src/renderer/src/lib/agent-session/launch/new-tab/launch-agent-in-new-tab.ts)传递已有的激活选项到[结构化会话](../../src/renderer/src/lib/agent-session/launch/new-tab/launch-agent-in-new-tab-structured-route.ts)，本机后台终端沿已有的面板挂载与 PTY 创建回执确认启动，用户从通知打开结果。在[原生创建流程](../../src/main/runtime/workspaces/creation/runtime-local-worktree-create.ts)中，Monica 在通知目录之前落入副本，失败沿 Git 工作树创建回滚。共享访问策略保留源端只读导出、目标端写入与[审计记录](../../src/main/runtime/rpc/server/runtime-rpc-websocket-dispatch.ts)的区别。

Monica 在[原生交接提示词生成器](../../src/shared/agent-session/conversation-context/agent-session-continuation.ts)中按产品身份选择中文模板。复制工作树、原生会话交接、AI Vault 交接和替换聊天会话时补齐历史均复用该生成器。复验时核对交接说明和只读约束为中文、来源正文及路径原样传递、普通 Orca 构建仍使用英文。
