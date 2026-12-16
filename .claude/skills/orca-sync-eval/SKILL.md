---
name: orca-sync-eval
description: 在内部 Windows 机器独立复跑 Monica 整版同步前后的单机 CDP 和一项双机专项，分批独立检视新旧旅程、代码和实测证据，在原矩阵比较首轮与修复复测。
---

# Monica 整版同步独立评测

供独立执行者试跑和复测。这里维护执行、证据和比较方法。行为预期归 #1084 的矩阵和特性规格，版本移植归 [orca-sync](../orca-sync/SKILL.md)。脚本接口、环境和判据改变时同步本篇。未授权不改产品、不推送证据、不替人验收。

## 固定版本与环境

1. 从评测 PR 的干净独立工作树执行。读取目标 AGENTS、[开发规范](../../../docs/development.md)、目标特性 STATUS、[启动参考](../workbench-start/references/verification.md) 和 [Windows 真壳参考](../workbench-start/references/codex.md)。查看主 checkout 的 .bw/runtime/verification/environment.json，按本机事实准备。使用已装好依赖的被测树解析 playwright-core，工具树不需要另装。这里只用 dev CDP，不改 CI 白名单。
2. 工具树保持同一提交。向同步窗口取得同步前 B、补齐后冻结的矩阵 K、同步后修补前 F 和修复后 R，以及同步清单 checklist.json。用完整 SHA，阶段分别为 base、first、repair。首轮可单独跑 base，试跑未发生同步时 B 与 K 均取这次选定的 main 提交。配置 catalog 和 report 传参都用 K。用 git show 读取 K 的 ref/orca-customizations/{behaviors.js,matrix.html,README.md,paths.tsv}。缺提交时从授权的 origin 获取。同一轮不换 K、不用工具树提交冒充 B/F/R。
3. 单机评测优先使用专用 Windows 测试账户。人明确授权使用本机当前 Windows 登录时，可在该登录下使用合成项目与专用隔离 profile。缺少该授权时只能使用已获准的专用测试账户，否则记录阻断。M091 按双机规则另行取得授权。先核对 git rev-parse HEAD、工作树和进程来源。仅复用匹配且无未加载变更的实例，否则按 workbench-start 启动，记录实际进程、CDP 监听 PID、renderer origin、主进程构建和 profile。将 ORCA_DEV_USER_DATA_PATH 指向专用目录，启动前核实隔离。下例在被测树单独终端执行。

```powershell
$target = (git rev-parse --show-toplevel).Trim()
$env:ORCA_DEV_USER_DATA_PATH = 'C:/eval/profiles/single-machine'
node .claude/skills/workbench-start/scripts/run-bw-verification.mjs dev --root $target
```

## 首次准备和复用

同一主仓的工作树共用主仓忽略目录 `.bw/runtime/verification/orca-sync-eval.json`。先从本 Skill 目录运行 `node reuse.mjs check`。找不到登记文件时按下文首次准备，两个专用数据目录分别初始化工作流和分享场景，确认活动 profile 与机器记录一致、分享授权为空，再执行一次 `node reuse.mjs register <machine.json> <manifest.json> <工作流数据目录> <分享数据目录>`。登记只写本机名和路径，不覆盖已有文件。把这些资产保存在持久目录，清理旧轮次时保留登记引用的目录。更换机器时重新准备，路径或夹具变更时先归档旧索引，重新核实后登记。

若只有夹具服务停止，核对端口空闲，在独立终端运行 `node reuse.mjs serve`，再 check。若读数不符先修复对应前置，不能直接沿用。每轮执行 `node reuse.mjs prepare <被测树绝对路径> <被测完整SHA> <矩阵完整SHA> <本轮新目录绝对路径>`，父目录须存在。脚本复查夹具、活动 profile 和版本，生成 pending.json、空克隆父目录、日志和输出目录。在副本补全下述场景配置，核实当轮隔离和授权。更换被测版本时重新构建主进程和 preload，启动对应 renderer。登记不复用旧进程、授权或证据。

在主 checkout 忽略目录 .bw/runtime/verification/issue-1090 下给本轮分配新目录。复制本技能的 example.json 到本机，填绝对路径。output 是该轮证据目录，fixture 是同一编号跨阶段不变的合成数据版本。renderer 只写 origin，无尾斜杠。pid 是 Electron 主进程，profile 是 activeOrcaProfileId（不是文件夹）。核准隔离后才设置 isolated 为 true。每个场景可以用各自的配置和 profile。保留同一 output 和 stage，重启后更新下一次启动的 PID。远端客户端使用已获准的本机回环转发，禁止直接对局域网开放 CDP。不要填写凭据。

新机或夹具变更时，在工具树根目录运行生成器。目标目录须尚不存在，端口须空闲。profile 参数填写专用目录内的活动 profile ID，新建 profile 通常为 `local-default`。生成器建立合成 Git 仓库、验收工作树、四份材料及 `manifest.json`、`machine.json`。服务终端保持运行，另开终端核对夹具。

```powershell
$skill = '.claude/skills/orca-sync-eval'
$fixtureDir = 'C:/eval/fixtures'
node "$skill/fixtures.mjs" $fixtureDir 19326 local-default
node "$skill/serve.mjs" $fixtureDir
```

```powershell
node .claude/skills/orca-sync-eval/check-fixtures.mjs C:/eval/fixtures/machine.json C:/eval/fixtures/manifest.json
```

已有完整配置的合成夹具可用以下命令提取稳定字段。保留专用测试项目、报告、常用链接、合成仓库及清单。机器记录与本轮结果分开放置。配置只收录合成数据和本机回环链接。

```powershell
node .claude/skills/orca-sync-eval/environment.mjs C:/eval/config.json C:/eval/machine.json
```

仓库、回环服务、机器记录与 M096 绑定在同一套夹具和专用 profile 下可复用。每轮核对服务属于该夹具，停过就重启服务，再跑 `check-fixtures.mjs` 检查本机与服务端 HEAD、正文标记和材料来源。另在目标实例读回 M096 的绑定和入口。若换夹具，重新生成或提取到新目录。若换 profile，重新登记并绑定。

新一轮从完整配置去掉 M096 和 fixture，增加 `"environment": "相对于配置文件的机器记录路径"`，M026 只保留新的 parent 和 trace。逐轮核实授权并填写版本、被测树、PID、CDP、renderer、profile 和新输出目录。每轮恢复普通工作区及各场景初态。M099、M026 使用可见真壳并保持前台。M084 单独使用可稳定重启的 dev 实例。M091 逐轮准备另行授权的双机身份、探针和日志。

### M096 首次登记与读回

在已核对来源的专用 dev renderer 中，先核对 `window.__store.getState().activeOrcaProfileId` 与机器记录和专用目录内 `orca-profile-index.json` 的活动项一致。用 `window.api.repos.list()` 按规范化本机路径查找 `manifest.materials.repo`。缺失时用 `window.api.repos.add({ path: manifest.materials.repo, kind: 'git' })` 登记，检查返回的 `repo` 或 `error`。依次调用 store 的 `fetchRepos({ runtimeEnvironmentId: null })` 和 `fetchWorktrees(repo.id)`，从最新状态 `worktreesByRepo[repo.id]` 按 `manifest.materials.acceptance` 路径选中本机工作树 `row`。

确认 `row.instanceId` 存在，并使用该实例清单的真实 ID。下面的 IPC 仅用于准备夹具。

```js
const scope = {
  repoId: row.repoId,
  worktreeId: row.id,
  hostId: 'local',
  ...(row.projectId ? { projectId: row.projectId } : {}),
  instanceId: row.instanceId
}
const binding = { schema: 1, version: manifest.version, workflow: 'acceptance' }
const written = await window.api.runtime.call({
  method: 'workbench.versionBinding.set',
  params: { ...scope, binding }
})
const read = await window.api.runtime.call({
  method: 'workbench.versionBinding.read',
  params: scope
})
```

检查两个响应的 `ok` 和 `result.ok`，确认读回 `result.value` 与 `binding` 一致。复用时先执行 read，读回正确即可沿用。刷新工作树并核对对应行的 `workbenchVersionBinding`。切到该工作树的普通终端工作区，恢复单分组和零浏览标签，打开编辑器源码，展开右侧文件树。核对常用链接标题和「打开本版验收证据报告」可见。生成夹具的 `reportPath: []` 表示报告按钮可从活动组直接定位。

## 分工补充脚本

1. 主 Agent 给出工具提交、被测提交和冻结矩阵 K。先按编号查 [统一注册表](cases.mjs)、[执行路径表](routes.md)及下文分组和专项入口，已有脚本只补缺口。按共用夹具小批分工，每项明确由谁修改。工具树的矩阵与 K 不同时以 K 为准。
2. 编写者对照 K 的操作、预期、来源和被测源码，用一句话写清从哪里操作、看到什么才算满足预期。逐个预期说明真机断言和截图位置、需独立读回或源码分析的部分、缺少的环境与授权。无法触发的分支保留缺口，不能换成更容易的场景判过。
3. 没有 dev 环境也可交付合成夹具、脚本、入口和对应路径表，写明初态、清理、复跑命令及已做的静态检查。只交付可复用内容，机器登记、凭据和实测产物留在本机。静态检查后标明待真机验证。
4. 真机执行者按下文复跑，将失败步骤、断言读数和证据位置反馈给编写者。修订后固定新的工具提交，另起目录重测。由未编写该项的检视者核对原件。逐项说明实测范围、源码判断、未验分支及需要人操作或判断的原因，再按下文扩展下一批。

## 执行

新增分组见[帮助与引导 7 项](help-routes.md)、[项目墙 7 项](wall-routes.md)、[侧栏 9 项](sidebar-routes.md)。按[执行路径表](routes.md)核对每项操作、断言和取证边界。在工具树根目录用下列命令，每次选择已准备好夹具的一项。先按 M015、M016、M041、M102、M148、M098、M096、M099、M026、M084、M103、M147 执行单机试点。M091 在双机就绪且获授权时单独执行。各项之间恢复规定初态。Agent 只准备环境、调用脚本、检查隔离与收尾。所有被测交互由脚本完成。找不到控件时保留阻断，不临场换路径或让模型看图判过。

```powershell
$configFile = 'C:/eval/config.json'
$output = (Get-Content -Raw $configFile | ConvertFrom-Json).output
$skill = '.claude/skills/orca-sync-eval'
node "$skill/run.mjs" $configFile M099
$catalog = (Get-Content -Raw $configFile | ConvertFrom-Json).catalog
node "$skill/report.mjs" $output $catalog
```

- M016 从帮助菜单打开反馈，核对品牌、版本、合成附件预览和发送按钮状态，取消并恢复草稿。脚本不发送反馈，群端送达需另获授权后读回。
- M041 每轮用一次性空白 profile，须无项目和项目筛选。脚本在证据目录创建两个本地 Git 项目、绑定版本工作树并设置专用工作树目录。核对菜单默认值、项目筛选、版本目录开关与关开侧栏后的状态。单主机不能验证跨主机分组，该步骤保留阻断。
- M103 和 M147 先用 `node "$skill/fixture.mjs" <隔离父目录>` 逐个创建专用空仓，登记到隔离实例，保留主工作树可见。复用本机环境和回环服务，每轮另建空仓。
- M149 单独运行 `node .claude/skills/orca-sync-eval/share-annotations.mjs <目标工作树> <目标完整SHA> <Chrome路径> <新建的仓外输出路径> [base|first|repair]`。输出路径须尚不存在。仅验证本机回环分享页，保留 evidence.json 和截图。
- M103 配置 `"M103": {"repo":"专用空仓绝对路径"}`，激活该工作树，保持前台。默认跑回环页。另开输出目录和新空仓，在 M103 配置内加 `"localHtml": true` 复测本地 HTML。两轮均添加批注，核对内层滚动前后编号的位置、刷新后记录与编辑草稿、跨页隔离。当前缺少受控图片粘贴夹具，贴图记为阻断，不能判整项通过。
- M147 配置 `"M147": {"repos":["空仓 A 绝对路径","空仓 B 绝对路径"],"clipboard":false}`。复用 M096.url 和 M096.content 的常用链接正文标记，打开状态栏，使用能原生重启两次的独立实例。检查增改删、打开、项目隔离和重启读回。只有获当轮覆盖测试剪贴板授权才设 clipboard 为 true，否则复制记为阻断。外部拉起的结果只说明跨进程持久性。
- M098 打开隔离的本机工作区。脚本临时启动两个回环站点，验证同站刷新与跳转保留图标、跨站重定向清除旧图标并显示新图标。加载中可显示进度，刷新期间检查图标状态，完成后核实图像已解码。结束时关闭夹具并核对原布局和活动页签。
- M099 在已打开的本机工作区运行。独占可见前台，保持系统默认快捷键。脚本向回环测试页发送真实 Windows 按键，核实刷新按钮正控、主文档请求数、页面编号、壳与地址草稿。脚本尝试激活目标窗口，发送前后记录前台窗口与 PID。发送前焦点不符时停止发键，先恢复独占前台再另起一轮。F5 与 Ctrl+R 分判。
- M015 使用中文界面，只保留一个带验收会话分区的合成版本工作区，打开左侧栏。核对展开和收起时全局入口唯一，打开反馈表单后取消，进入设置的已发布链接管理页。仅验证入口，不发送反馈、不登录、不操作已发布链接。
- M148 使用与 M102 相同的初态。新增本地批注，编辑未发送的正文和意图。收起托盘时核实原编辑区命中当前网页，展开后读回两项草稿内容。只用合成页面，不发送批注。
- M102 复用 M096 登记的回环常用链接和正文标记。在普通工作区保留单分组、零浏览器页签。切换独立批注开关后从主进程读回，核对工具栏、元素点选、抓取确认、绘制笔画和三合一菜单，恢复开关和布局。不执行复制，不读写系统剪贴板。开关读回只覆盖本次运行，未验证重启后持久性。
- M096 在同一个已登记的本机验收工作树，单分组打开 editor 文件的源码，展开右侧文件树使 tree 文件可见。四份材料各自包含 content 的唯一可见正文标记。quick 是已配置常用链接标题，url 为其页面，内置浏览器打开。report 是该版已生成并登记的本地报告文件名。reportPath 填从活动组到验收准备区的固定 Playwright 定位器数组（不含最终打开按钮）。quickTrigger 可覆盖本机语言的常用链接按钮选择器。开关关、开且无邻组、开且有右邻各测四入口。关闭测试页签后恢复设置。若有中断，检查残余测试页签。
- M026 启动被测 dev **前**把 GIT_TRACE2_EVENT 指向新的绝对路径，与 trace 一致，使用独立进程环境，禁止记录真实项目。准备有足够检出时间的合成 Git 服务、固定 head、空父目录。只允许本轮一项克隆。若检出过快，可仅给该测试进程设置 `GIT_TEMPLATE_DIR` 指向新建的本机空模板，创建可执行的 `hooks/post-checkout`，以 LF 写入两行 `#!/bin/sh` 和 `sleep 4`。两版使用相同模板，延长 Git 退出前的观察时间，不改产品事件或判据。open 是从项目墙到克隆表单的固定选择器数组。中文界面，folder 与默认目录名一致。脚本填表提交，按帧观察百分比、提示与关窗。完成提示须在最后一个达到 100% 的 Git 阶段出现并持续至 Git 退出，前一阶段的同名提示不能替代。再独立比对真实 clone 退出事件、Git HEAD 和本机登记。不要回传原始 Git 跟踪。未观察到足够窗口就换大夹具另起一轮。不要在同目录覆盖首次结果。
- M084 单独使用没有授权的专用 profile，登记合成仓、激活主工作树并停在普通工作区，确认可重启、可覆盖测试剪贴板。默认走原生重启，沿用 CDP 端口和 renderer。只生成本机链接，两次复制、两次重启，仅截链接列表。异常、超时、中断也要核对专用授权已撤销。
- M091 需要两台物理 Windows。H 上只放合成数据。C 的两个独立测试身份分别经同一个新团队只读链接访问 H，保持连接。两个独立终端各自在 H 上先启动下列探针之一，留在前台。文件必须尚不存在。为每轮选不同编号。H 执行 run，x/y 分别填 C 对应客户端的转发端口、原始 renderer origin、C 上 PID、工作树、活动 profile、SHA、成员显示名、探针 token 和 H 上的日志路径。host 与 clientHost 填机器代号。必须确认两位均为测试成员且已获临时授予整机完全访问的许可，才设 allowGrant 为 true。H 只备一条新的团队只读链接和两名测试成员。持有人从设置 → 服务器 → 管理 → 共享主机访问日志查看设备、动作、顺序和时间，与审计接口交叉核对并保留脱敏截图。脚本只给 X 改权，在原终端输入随机行，查两端持续输出、宿主日志和两条审计记录。完成或中断后先核对 H 已恢复只读，撤销专用测试链接并停探针和转发。单机不作双机通过。

```powershell
node "$skill/probe.mjs" EVALX01 C:/eval/x.log
node "$skill/probe.mjs" EVALY01 C:/eval/y.log
```

## 分批独立检视

每阶段收齐结果后运行 report。正式同步把原 checklist.json 放在 output 根目录，脚本检查 B 与 K 目录摘要。没有同步清单只能做试点演练。先看 reviews/<阶段>-plan.json，它覆盖冻结矩阵全部编号，按功能分组，优先标有同步影响的批次。HTML 同行分别查看用例、实测和独立检视。M084 前后重启方式缺失或不一致时不可比。保留没有运行数据的编号。输出中 priorityOutsidePilot 是清单内尚无本工具用例的编号，不能计入通过。

1. 主 Agent 按批启动独立只读 subagent。每批提供对应 plan 的完整版本、编号、原始结果路径、只读源码树和同步清单。检视者能访问证据时直接看原件；外部窗口只收到文字反馈时标证据不足。缺少 subagent 时保留待检视。
2. 每批按以下指令执行。先从 B 的旅程、行为和路径索引出发，独立查 B、F 或 R 中实际产品入口、上下游调用、默认值、权限和数据读写，再核对更新后的旅程和 K。对照新旧 ref/orca-customizations、ref/upstream.md 及涉及的 W01–W05、特性 spec/STATUS。反查删除、迁移、新接线和未登记场景。只跑 base 时检查基线覆盖和取证，不能判断同步遗漏。
3. 逐项对照用例、result.json、可读截图及独立读回。识别产品遗漏、矩阵缺行、漏测分支和脚本误判。给出编号、最重要的结论、依据与反例，附代码路径和证据定位。未编号的漏项随关联行说明并交回矩阵维护者，不自编号。缺图或尚未实测时不能据源码宣布可用。
4. 主 Agent 复核后汇总到 reviews/<阶段>-results.json，指纹照抄该阶段 plan，items 每个编号最多一条。verdict 从 plan.decisions 中选，尚未检视的编号不填。示例仅说明字段，不能当作实测。

```json
{
  "fingerprint": "该阶段计划的 fingerprint",
  "items": [
    {
      "id": "M096",
      "verdict": "证据不足",
      "reason": "设置开关尚未进入，十二个组合没有实测结果",
      "evidence": "base/M096/result.json 的 steps 和 checks"
    }
  ]
}
```

再次运行同一 report 命令，在矩阵原行读回检视和实测。指纹变化须保留旧轮并复核新证据。检视结论与脚本结果有冲突时优先排查、复跑，不能用模型判断覆盖实测或直接放行。

## 读回和交付

- M084 在 Windows 上用 `node launch-m084.mjs <配置.json> <分享专用数据目录绝对路径>` 启动监督轮。配置省略 pid，port 为首次端口，要求专用目录无人使用且起始授权为空。检查 `M084-launcher/supervision.json` 的进程、请求、清理错误、剩余授权和释放端口。另起一轮在创建测试授权后仅中断该记录的 runner，保留失败及清零证据。若 dev 原生重启无法保活，保留失败，另轮配置 `"M084": {"restart":"supervised","restartPorts":[19504,19505]}`。事先核对两个备用端口空闲，不传 restartPorts 时复用原端口。外层启动器依次等待本轮 `output/<stage>/M084/restart-1.request` 和 `restart-2.request`。脚本先写 profile 随机标记并请求正常退出，确认旧 PID 退出后才发布文件。启动器逐次核对 JSON 的 mode、sequence、previousPid、port、renderer、profile 与预期一致，每份只消费一次，用同一构建、环境、数据目录和 renderer 在指定端口启动，记录新 PID。脚本校验新 PID、新 WebSocket、工作树、活动 profile、随机标记和五秒存活。此项验证跨进程持久性，不能据此声称原生重启正常。
- 退出 0 表示本项已有完整通过证据。退出 2 检查对应阶段、编号下的 result.json，区分断言失败和前置阻断。issues 逐项记录缺图、按键受阻和清理异常，events 提供前台 PID、重启与授权回收读数。清理异常立即独立核对并回收。配置或启动失败也要报告原因。尚无记录为未验。首次目录不可覆盖。修复用 repair，环境重试或工具修改另起一轮并保留原证据，比较前保证同工具、同夹具、同一基线。
- 每阶段后重跑 report。只打开 output 下的 matrix.html。它直接使用指定版本的原矩阵，点「只看试点」再展开行即可看路径、子项实际值和截图。summary.json 用于后续汇总。保留整个输出目录，原始配置和日志留在目录外。核对图像可读、没有敏感信息。未经许可不向外上传。
- 单机和含双机在内的试点分别计算。同步前整项通过的 M 去重作分母。首次及修复各以对应阶段仍整项通过的数量作分子。两次被测提交相同、基线未知、分母为零或分母内尚有未判定项则比率未知，另报已证实数量。同步前已坏的行为不进分母，仍逐子项查新增失败。新失败按原路径独立复跑后再归因。试点不推算全量，不按文件、检查点或截图张数计数。
- 向评测维护者报告首次与复测的 SHA、保留数、疑似新增回退、既有缺口、恢复、阻断、缺用例与误判。按执行起止时间区间并集统计墙钟，另报准备、复核和重试成本。Codex 额度只用可归属本轮的独占同窗口真实读数；脚本无来源时为未知。给出下一轮优先改进的一项及依据。
- 扩展依据是真机试跑。先在同一 B 的两个新目录重复单机流程，对照截图、读回、清理和检视，确认没有阻断、漏证或不一致，产品已知失败能稳定复现。再用真实 F 检查新旧对照与复测。双机单独验证。优先把本轮查出的漏测和高风险变化补进现有用例，按共享前置条件小批扩展，每批复跑并复核后再继续。未达到条件时先修评测器，不能宣布全量完成。

M109、M110、M162 按 [桌面网页批注](routes.md#桌面网页批注) 运行 `verify-browser-annotations.mjs`，逐项核对 evidence.json 和截图。格式化验证不覆盖实际复制、发送或跨端恢复。
