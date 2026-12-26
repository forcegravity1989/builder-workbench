# Monica 工作台真机测试

> 给编写、执行和审阅同步前后对照的同事与 agent。这里只维护本目录的入口、证据和扩展约定，脚本或报告结构变化时同步更新。判据查[行为矩阵](../../ref/orca-customizations/behaviors.js)，测试分类和交付要求查[开发规范](../../docs/development.md)。

编写和检视按[真机测试 Skill](../../.claude/skills/monica-e2e/SKILL.md)执行。从仓根使用以下命令。

## 从仓根运行

使用仓库的 Node、pnpm、Git 和已安装的 Electron 依赖。Windows 另需 Python 3，启动器只用标准库。先按仓库要求准备依赖，发现用例不会启动桌面应用。

```powershell
node .claude/skills/workbench-start/scripts/run-bw-verification.mjs prepare --root . --assistant codex
node tests/monica-e2e/inventory.mjs
python tests/monica-e2e/run-windows.py M039-01
```

Windows 入口先校验清单。传入单例编号、行为编号（如 M039）或业务域（如 workspaces）可筛选复跑。一次可传多个筛选项，如 `python tests/monica-e2e/run-windows.py M096 M099-01 M099-03`。按清单顺序去重串行执行，任一项无匹配则整批停止。省略参数运行全部本地用例。Windows 入口新建隐藏桌面并等待仓库验证程序退出，创建失败即停止。其他平台须先具备隔离图形环境，再运行 `node .claude/skills/workbench-start/scripts/run-bw-verification.mjs --root . --config tests/monica-e2e/playwright.config.ts --grep "M039-01 · "`。不要连接个人窗口或复用个人资料。

默认清单从 Playwright 实际发现结果生成，覆盖写入 `.bw/runtime/verification/monica-e2e/inventory.json`。清单只说明有哪些脚本。按编号或业务域筛选复跑，正式结果以对应运行目录为准。

## 如何看结果

按终端「中文报告」打开 `.bw/runtime/verification/monica-e2e/<运行时间戳>/review.html`。按编号、结果或属性筛选，展开后默认展示最后一步，点步骤看前提、预期、实测和截图。右上角可打开同轮导出的全量 [W](../../ref/orca-customizations/matrix.html)。分享两个离线页面前逐图检查脱敏。

- **先看整轮**。核对进程退出码、上级目录的 `last-run.json` 和本轮 `revision.json` 的起止提交、工作树状态与指纹。未提交或未跟踪的文件需核实影响，不能仅凭提交号认定与 PR 一致。运行中版本或输入变化须复跑。构建和应用产物由启动器独立核对。
- **再看单例**。通过仅证明实际断言。弹窗取图前等短动画结束，全屏和局部来自同一帧。标记「截图待复核」时先看原图，目标移动、被遮挡或无法辨认就重新取证。自动检测只采样命中区域，分享前仍须逐图打开核对。沿用 Orca 失败时保留 trace 的设置。失败图和 trace 仅留本机。核对 `playwright-report/index.html`、`results.json` 和 `results/`，缺图时写明。原生日志可能含本机路径。
- **按条件读证据**。在报告搜索完整键（如 `M039/delete/hover`）可精确查已登记该条件的用例。展开「逐项查看验收条件与改动依据」，按步骤号对照实测。只列为未验的条件不进入精确匹配。关联步骤通过仅反映该用例的断言与取证，还要独立检查是否验对了对象。共用步骤、共用脚本只算一次。不同入口、另一台主机或一次失败后的重试分开报告。
- **保留首轮**。前置或定位失败记受阻，稳定复现的用户结果差异记产品偏差，未走到的条件记未验。保留首次失败目录，按相同筛选和前提复跑对照。

## 用修改点查用例

运行 `node tests/monica-e2e/inventory.mjs --review M039 M096`，按需替换编号，省略编号列出全量。该模式只读，列出提及编号的评测文件供查找，不更新本地清单。核对上游基线、逐点退出条件、已关联脚本与未覆盖范围。另查[同步评测注册表](../../.claude/skills/orca-sync-eval/cases.mjs)、[执行路径](../../.claude/skills/orca-sync-eval/routes.md)及同一入口的其他编号。重叠提示只按行为编号匹配。例如 M096 专项只走常用链接，同步脚本还走编辑器、文件树和验收报告。保留独有覆盖，共用结果只计一次。

新增、移除、改号或调整引用后，运行 `node tests/monica-e2e/inventory.mjs --write`，提交生成的[用例索引](../../ref/orca-customizations/case-index.js)。再去掉 `--write` 复核。默认和 `--review` 都会拒绝过期索引。矩阵核对和退役见[修改点维护](../../ref/orca-customizations/README.md#维护行为与修改点)。

## 如何加一条

1. 在 `cases/<业务域>/<行为>.spec.ts` 使用「编号-序号 · 用户结果」。没有细分条件时用 `...pointNotes('M040', ['version'])`带出 W 的模块、类型、依据和判据。只关联实际观察的点。一次悬停看到三个按钮只计一例，不能证明执行删除。用例另写场景、环境、前提和范围，明确排除项。
2. 有条件时使用 [M039 的悬停用例](cases/workspaces/quick-delete.spec.ts) 或 [M096 的常用链接](cases/browser/placement.spec.ts)。例，`pointNotes('M039', { 'delete/hover': '悬停普通工作树', 'delete/main': '悬停主工作树' })` 声明条件和操作。一个条件依赖多步时填有序操作名数组。动作和对象写成用户能照做的短句。预期写看得见的变化，实测返回真实标题、位置、读数或独立读回，范围写明还没验到的相邻入口。不要把内部函数或测试准备步骤当成用户操作。
3. 引入 [test 与 evidence](support/evidence.ts)。调用 `proof.check(操作, 预期, 截图目标, 验证函数)`，每步动作名唯一且可作文件名。验证函数操作真实控件，断言后返回实际读数。检查了条件的步骤用第五个参数显式传完整键数组，如 `['M039/delete/hover']`。只有断言、读回、取图成功才会写入本机 `results.json` 的「已核对条件」附件。执行与声明的操作不一致会失败。用例未整体通过时不计为通过证据。先布置前置数据，受测动作不得直接写状态。每个关键状态单独留图，目标选能看出结果的可见区域。页面更换后重建 evidence，在 finally 中释放。
4. [配置](playwright.config.ts)串行且不自动重试。专项入口、清单和报告共用同一组用例。通用呈现维护在 [review.ts](reporters/review.ts) 和同名 CSS、JS。

## 有前置条件的场景

共享主机需要双机、群或特殊初态时，在[复验步骤](cases/sharing/assisted.js)按 W 键关联，记录前提、操作、预期和范围。矩阵展开「按步骤复验」即可查看。已有评测脚本只作入口提示，需核对断言。清单校验引用，单独复验不计入自动用例数。能隔离复跑后迁入专项，删去重复步骤。

| 需要                     | 先复用                                                                                                                                                                                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 隔离应用、临时仓库、首访 | [工作台夹具](../e2e/app-fixtures/workbench-app.ts) 提供 workbenchPage、seededRepoPath 和启动前的 firstBrowserVisit。已完成引导的配置从 Orca 原版补入新用户卡片偏好，避免缺字段时按旧用户迁到经典样式。参考[首次访问](cases/browser/login-hint.spec.ts) |
| 工作树、终端、聊天记录   | [卡片](support/card.ts)、[双树终端](support/sleep.ts)、[原生会话](../e2e/agents/session-fixtures/native-chat-transcript-fixture.ts) 与[聊天文件](support/chat-files.ts)                                                                                |
| 网页请求、窗格、双项目   | [计数网页](support/browser-document.ts)、[打开位置](support/browser-placement.ts)、[双项目](support/project-links.ts)。核对实际正文、活动页签和所属窗格                                                                                                |
| 标签布局                 | 参照 [Orca 多窗口用例](../e2e/golden-journeys/multi-window/multi-window-tab-restore-assertions.ts)，用布局命令布置标签并等界面读回，避免下一次刷新丢失临时标签                                                                                         |
| 应用重启                 | [重启](support/restart.ts) 复用 [Orca 重启会话](../e2e/desktop/electron-fixtures/orca-restart.ts)。核对原进程退出、新进程及同一隔离配置的持久读回                                                                                                      |

临时仓库由公共 setup / teardown 回收，额外状态在异常退出路径也须恢复。清单只允许已登记的本机环境。新环境同时核对清单、启动器筛选和退出清理。远端须独立显式选择、预检配对和权限，不进入默认批次。禁止连接个人会话。两实例只证明本机链路，双机需两台获授权设备。
