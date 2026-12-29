---
name: orca-sync-eval
description: 在内部 Windows 机器独立评测 Monica 整版同步，盲查增量 PR，结合 CDP、多实例和分批 Sol 检视，在原矩阵冻结首轮与复测结果，保留前台 dev 供人核对。
---

# Monica 整版同步独立评测

供独立执行者试跑和复测。这里维护执行、证据和比较方法。行为预期归 [行为矩阵](../../../ref/orca-customizations/README.md#怎样使用)和特性规格，版本移植归 [orca-sync](../orca-sync/SKILL.md)。脚本接口、环境和判据改变时同步本篇。未授权不改产品、不推送证据、不替人验收。

## 固定版本与环境

1. 从最新 main 的干净独立工具树执行，试跑评测 PR 时用该 PR。读取目标 AGENTS、[开发规范](../../../docs/development.md)、目标特性 STATUS、[启动参考](../workbench-start/references/verification.md) 和 [Windows 真壳参考](../workbench-start/references/codex.md)。查看主 checkout 的 .bw/runtime/verification/environment.json，按本机事实准备。使用已装好依赖的被测树解析 playwright-core 和 Windows 进程插件，专项用例发现另按[专项说明](../../../tests/monica-e2e/README.md#从仓根运行)准备依赖。独立评测脚本使用 dev CDP，W 专项使用被测树的隔离 Electron，两者均不改 CI 白名单。
2. 只收到同步 PR 号就直接开跑。用 `gh pr view <号> --json state,baseRefName,headRefOid,body,comments,mergeCommit` 和 `git fetch origin main refs/pull/<号>/head` 获取版本及验证记录。核实 PR head 与本地对象一致。对未合入的同步 PR，用 `git merge-base origin/main <head>` 找同步前基线 B，和最近一次合入主干的父提交交叉核对。已合入时从合入前的主干历史核查 B，不能把已含同步结果的 main 当基线。按实际历史区分修补前 F 和修复后 R，当前修复版以核实的 PR head 为准。缺少对应首次提交时不推测。
3. 优先用与 B 对应的同步前补齐目录 K。若只在 PR 里留有该轮合入后的目录，以该目录的 Git 提交单独冻结本次独立评测，对照 B、旧矩阵和增量逐项还原同步前预期，标记改号、删项与判据变化。无法还原的项留待核实，不能按候选的新预期判通过。记录目录来源，不冒充同步方原始清单。用 `git ls-tree -r K -- ref/orca-customizations/` 核对 K 的完整目录，按 `git show K:路径` 读取同版基线、行为、场景与原生路径。复评迁移前的旧矩阵时，使用原评测记录中锁定的工具提交和对应 Skill，禁止用当前矩阵替换旧证据。配置 catalog 和 report 都用 K。工具、B、K、F、R 均锁完整 SHA，分别建独立被测树。试跑未发生同步时 B 与 K 均取选定的 main 提交。
4. `report.mjs` 按 K 核对专项用例。输入树一致时复用当前发现结果，旧版可读取匹配的同版索引。若提示需要清单，在 K 的干净工作树按[专项说明](../../../tests/monica-e2e/README.md#用修改点查用例)导出快照。后续每次运行 `report.mjs` 时在位置参数后加 `--case-snapshot <快照文件>`，冻结时放在 `--freeze` 前。
5. 单机评测优先使用专用 Windows 测试账户。人明确授权使用本机当前 Windows 登录时，可在该登录下使用合成项目与专用隔离 profile。缺少该授权时只能使用已获准的专用测试账户，否则记录阻断。M091 两种部署都须另行取得临时完全访问授权。先核对 git rev-parse HEAD、工作树和进程来源。仅复用匹配且无未加载变更的实例，否则按 workbench-start 启动，记录实际进程、CDP 监听 PID、renderer origin、主进程构建和 profile。将 ORCA_DEV_USER_DATA_PATH 指向专用目录，启动前核实隔离。下例在被测树单独终端执行。

```powershell
$target = (git rev-parse --show-toplevel).Trim()
$env:ORCA_DEV_USER_DATA_PATH = 'C:/eval/profiles/single-machine'
node .claude/skills/workbench-start/scripts/run-bw-verification.mjs dev --root $target
```

## 先独立查增量

主 Agent 使用同一工具提交，按「盲查增量 → 对照矩阵 → 真机与补充检视 → 冻结 → 留前台」执行。同步团队每次改变 B 或 K 就另起一轮，先前 F 只跟自己的 B、K 比。若只有已修复候选，版本文件只填 base 和 repair，首次未知。环境、脚本受阻继续其他项。耗时、重试与授权清理从开工开始记。

1. 从实际合入历史核对上一次整版同步合入点 P，独立于同步 Skill 自选的盘点起点。用完整 SHA 执行 `node .claude/skills/orca-sync-eval/inventory.mjs <output> <P> <B>`。缺历史先补齐。读取 reviews/inventory-plan.json，每批最多 8 笔，大改缩小或单列。合并按第一父提交对比，包含压缩合并和直接提交。prHint 只是线索，按关联 PR、提交和真实 diff 核对，未查明记在 reason。
2. 并行开 3–4 个独立只读 Sol subagent，按可用槽位逐批补充，每批新上下文。第一遍只给该批提交、产品源码、PR 与差异，不给同步结论、矩阵或清单。逐笔从入口、调用、默认值、异常恢复和有意退役提取用户行为。保留原始盲查输出。再对照 K、用例和同步清单，核实同编号语义，历史改号按行为来源映射，不能将旧号直接套到新 K。
3. 主 Agent 将核实后的记录写到 reviews/inventory-results.json。格式为 `{"fingerprint":"计划指纹","catalog":"K完整SHA","items":[{"commit":"本笔完整SHA","reason":"判断及PR依据","evidence":"变更文件完整相对路径及行号","changes":[{"behavior":"实际行为","id":"M096"},{"behavior":"未登记行为","gap":"缺口与影响"}]}]}`。空提交以完整 SHA 作证据。无行为影响填空 changes 和理由。已登记但不完整可同时填 id 和 gap。未查的不填，逐笔对账，矩阵外漏项也须分配补查并记录依据，交回矩阵维护者，不自编号。同步清单只供交叉验证和排序。
4. 在仓外建立 versions.json，键为 base、first、repair，值为该阶段完整 SHA，省略缺失阶段。若已有与 B、K 匹配的同步方原始 checklist.json，将它放在 output 根。核对清单中的目录摘要。缺原件时直接按独立盘点执行，清单漏项记未知。清单不匹配则保留原件另开无清单轮，禁止改摘要或重造原始清单。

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

检查两个响应的 `ok` 和 `result.ok`，确认读回 `result.value` 与 `binding` 一致。复用时先执行 read，读回正确即可沿用。刷新工作树并核对对应行的 `workbenchVersionBinding`。切到该工作树的普通终端工作区，恢复单分组和零浏览标签，打开编辑器源码，展开右侧文件树。主仓的 `.bw/quick-links.json` 仅供首次迁移。复用夹具时从状态栏核对实际标题和回环网址，勿改旧文件来更新链接。核对常用链接标题和「打开本版验收证据报告」可见。生成夹具的 `reportPath: []` 表示报告按钮可从活动组直接定位。

## 分工补充脚本

1. 主 Agent 给出工具提交、被测提交和冻结矩阵 K。先按编号查 [统一注册表](cases.mjs)、[执行路径表](routes.md)及下文分组和专项入口，再按[专项说明](../../../tests/monica-e2e/README.md#用修改点查用例)核对重叠和缺口。专项启动器从当前工作树构建。分别在 B、F、R 对应的被测树核对 HEAD、用例定义和判据后运行，核实报告版本、工作树状态和截图。相同结果只计一次，保留不同环境、操作或读回的差异。缺同版用例或隔离环境时标未验，不能用工具树的结果替代。保留按编号执行的原脚本、独有夹具、异常分支和独立读回，逐点找出尚未覆盖的断言。按共用夹具小批分工，每项明确由谁修改。工具树的矩阵与 K 不同时以 K 为准。
2. 编写者对照 K 的操作、逐点预期、来源和被测源码，用一句话写清从哪里操作、看到什么才算满足预期。逐个预期说明真机断言和截图位置、需独立读回或源码分析的部分、缺少的环境与授权。无法触发的分支保留缺口，不能换成更容易的场景判过。
3. 没有 dev 环境也可交付合成夹具、脚本、入口和对应路径表，写明初态、清理、复跑命令及已做的静态检查。只交付可复用内容，机器登记、凭据和实测产物留在本机。静态检查后标明待真机验证。
4. 真机执行者按下文复跑，将失败步骤、断言读数和证据位置反馈给编写者。修订后固定新的工具提交，另起目录重测。由未编写该项的检视者核对原件。逐项说明实测范围、源码判断、未验分支及需要人操作或判断的原因，再按下文扩展下一批。

## 执行

新增分组见[帮助与引导 7 项](help-routes.md)、[项目墙 7 项](wall-routes.md)、[侧栏 9 项](sidebar-routes.md)。按[执行路径表](routes.md)核对每项操作、断言和取证边界。在工具树根目录用下列命令，每次选择已准备好夹具的一项。先按 M015、M016、M041、M102、M148、M098、M096、M099、M026、M084、M103、M147 执行单机试点。M091 优先探测单机多实例，获授权后单独执行。各项之间恢复规定初态。Agent 只准备环境、调用脚本、检查隔离与收尾。所有被测交互由脚本完成。找不到控件时保留阻断，不临场换路径或让模型看图判过。

```powershell
$configFile = 'C:/eval/config.json'
$output = (Get-Content -Raw $configFile | ConvertFrom-Json).output
$skill = '.claude/skills/orca-sync-eval'
node "$skill/run.mjs" $configFile M099
$catalog = (Get-Content -Raw $configFile | ConvertFrom-Json).catalog
node "$skill/report.mjs" $output $catalog
```

- M016 从帮助菜单打开反馈，核对品牌、版本、合成附件预览和发送按钮状态，取消并恢复草稿。脚本不发送反馈，群端送达需另获授权后读回。
- M041 每轮用一次性空白 profile，须无项目和项目筛选。脚本在证据目录创建两个本地 Git 项目、绑定版本工作树并设置专用工作树目录。按[执行路径表](routes.md)核对菜单默认值、项目筛选及关开侧栏前后主工作树与计划卡片各自的可见性。单主机不能验证跨主机分组，该步骤保留阻断。
- M103 和 M147 的 B 仓先用 `node "$skill/fixture.mjs" <隔离父目录>` 逐个创建专用空仓，登记到隔离实例，保留主工作树可见。复用本机环境和回环服务，每轮另建空仓。
- M149 单独运行 `node .claude/skills/orca-sync-eval/share-annotations.mjs <目标工作树> <目标完整SHA> <Chrome路径> <新建的仓外输出路径> [base|first|repair] --catalog <K>`。输出路径须尚不存在。仅验证本机回环分享页，保留 evidence.json 和截图。
- M103 配置 `"M103": {"repo":"专用空仓绝对路径"}`，激活该工作树，保持前台。默认跑回环页。另开输出目录和新空仓，在 M103 配置内加 `"localHtml": true` 复测本地 HTML。两轮均添加批注，核对内层滚动前后编号的位置、刷新后记录与编辑草稿、跨页隔离。当前缺少受控图片粘贴夹具，贴图记为阻断，不能判整项通过。
- M147 的 A 仓用 `node "$skill/fixture.mjs" <隔离父目录> M147` 生成，带一条供首次迁移的旧链接。两仓都在生成后再登记。配置 `"M147": {"repos":["A 绝对路径","B 绝对路径"],"userData":"隔离应用数据目录绝对路径","clipboard":false}`。userData 指向该实例的 ORCA_DEV_USER_DATA_PATH，两次重启沿用。复用 M096.url 和正文标记，打开状态栏，从应用数据 `orca-quick-links.json` 逐项目读回，核对列表和计数。旧文件仅核对原样保留。默认链接不计作自建链接。只有获当轮剪贴板覆盖授权才设 clipboard 为 true，否则复制记为阻断。两次重启均通过应用自身执行。
- M098 打开隔离的本机工作区。脚本临时启动两个回环站点，验证同站刷新与跳转保留图标、跨站重定向清除旧图标并显示新图标。加载中可显示进度，刷新期间检查图标状态，完成后核实图像已解码。结束时关闭夹具并核对原布局和活动页签。
- M099 在已打开的本机工作区运行。独占可见前台，保持系统默认快捷键。脚本向回环测试页发送真实 Windows 按键，核实刷新按钮正控、主文档请求数、页面编号、壳与地址草稿。脚本尝试激活目标窗口，发送前后记录前台窗口与 PID。发送前焦点不符时停止发键，先恢复独占前台再另起一轮。F5 与 Ctrl+R 分判。
- M015 的[同步脚本](routes.md)只展开和收起一个版本。验证整个工作区列表时另跑[真机用例 M015-01](../../../tests/monica-e2e/cases/workspaces/navigation.spec.ts)，在应用栏开启时点击标题栏开关。少一条路径就写明未验范围，不得用版本折叠的截图证明列表已收起。只打开反馈并取消，不发送、不登录、不操作分享链接。
- M148 使用与 M102 相同的初态。新增本地批注，编辑未发送的正文和意图。收起托盘时核实原编辑区命中当前网页，展开后读回两项草稿内容。只用合成页面，不发送批注。
- M102 复用 M096 登记的回环常用链接和正文标记。在普通工作区保留单分组、零浏览器页签。切换独立批注开关后从主进程读回，核对工具栏、元素点选、抓取确认、绘制笔画和三合一菜单，恢复开关和布局。不执行复制，不读写系统剪贴板。开关读回只覆盖本次运行，未验证重启后持久性。
- M096 在同一个已登记的本机验收工作树，单分组打开 editor 文件的源码，展开右侧文件树使 tree 文件可见。四份材料各自包含 content 的唯一可见正文标记。quick 是已配置常用链接标题，url 为其页面，内置浏览器打开。report 是该版已生成并登记的本地报告文件名。reportPath 填从活动组到验收准备区的固定 Playwright 定位器数组（不含最终打开按钮）。quickTrigger 可覆盖本机语言的常用链接按钮选择器。按被测版可见的二选一或旧开关，当前窗格、分屏无邻组、分屏有右邻各测四入口。关闭测试页签后恢复设置。若有中断，检查残余测试页签。
- M026 启动被测 dev **前**把 GIT_TRACE2_EVENT 指向新的绝对路径，与 trace 一致，使用独立进程环境，禁止记录真实项目。准备有足够检出时间的合成 Git 服务、固定 head、空父目录。只允许本轮一项克隆。若检出过快，可仅给该测试进程设置 `GIT_TEMPLATE_DIR` 指向新建的本机空模板，创建可执行的 `hooks/post-checkout`，以 LF 写入两行 `#!/bin/sh` 和 `sleep 4`。两版使用相同模板，延长 Git 退出前的观察时间，不改产品事件或判据。open 是从项目墙到克隆表单的固定选择器数组。中文界面，folder 与默认目录名一致。脚本填表提交，按帧观察百分比、提示与关窗。完成提示须在最后一个达到 100% 的 Git 阶段出现并持续至 Git 退出，前一阶段的同名提示不能替代。再独立比对真实 clone 退出事件、Git HEAD 和本机登记。不要回传原始 Git 跟踪。未观察到足够窗口就换大夹具另起一轮。不要在同目录覆盖首次结果。
- M084 单独使用没有授权的专用 profile，登记合成仓、激活主工作树并停在普通工作区，确认可重启、可覆盖测试剪贴板。默认走原生重启，沿用 CDP 端口和 renderer。只生成本机链接，两次复制、两次重启，仅截链接列表。异常、超时、中断也要核对专用授权已撤销。
- M086 仅单独执行 `node "$skill/run.mjs" $configFile M086`，本次进程设 `MONICA_EVAL_TEAM=M086`，本轮配置添加 `"M086":{"readOnly":true}`。只在获授权的专用 Windows 账号、专用 W3 和 WeLink 账号下运行。使用已登记的 sharing 数据目录，独立于报告目录，启动时使用自动分配的回环 CDP 端口并核对 DevToolsActivePort。先停在项目墙，仅绑定甲、乙两群，甲的本人主机地址可编辑，另有可选的丙群。不得复制登录资料或使用个人群。独立读回需要本机 CLI 支持 auth status、node-search、file-info 和 file-download。
  在主仓 `.bw/runtime/verification/orca-sync-eval-team.json` 预登记白名单。machine、fixture、profile、sharing 与现有登记一致，dedicated 为 true，windowsUser 是测试用户，binary 是本机 welink-cli.exe 的绝对路径。w3Digest、loginDigest 和 memberDigest 分别为 W3 员工号、WeLink 登录 UID 和目标群中本人登记的成员编号原文的 UTF-8 SHA-256 小写十六进制。primary、additional、candidate 分别填甲、乙、丙的 name、groupId、spaceId 字符串，三群名称和编号各不相同，candidate 另填 owner 群主显示名。仅在本机维护，不附报告。未具备专用身份和目录版本时阻断。此项仅验取消并标部分实测。
- M091 可先在一台 Windows 起宿主 H 和成员 X、Y 三个真实 Electron 实例。设置 M091.topology 为 loopback，host 与 clientHost 同代号，三者同源码树同 SHA，独立 PID、数据目录、CDP 端口和成员身份。用实际产品仅回环邀请并独立核对连接目标，不能改设备标识冒充另一台电脑。无法生成隔离邀请或分开身份则停在阻断，转 Sol 检查。跨设备网络、系统身份和故障恢复只在 physical 模式验证，须显式填写 topology，physical 需两台 Windows，主机代号不同。以下 C 在回环时就是本机。H 上只放合成数据。C 的两个独立测试身份分别经同一个新团队只读链接访问 H，保持连接。两个独立终端各自在 H 上先启动下列探针之一，留在前台。文件必须尚不存在。为每轮选不同编号。H 执行 run，x/y 分别填 C 对应客户端的本机端口（跨机用授权转发）、原始 renderer origin、C 上 PID、工作树、活动 profile、SHA、成员显示名、探针 token 和 H 上的日志路径。host 与 clientHost 填机器代号。必须确认两位均为测试成员且已获临时授予整机完全访问的许可，才设 allowGrant 为 true。H 只备一条新的团队只读链接和两名测试成员。持有人从设置 → 服务器 → 管理 → 共享主机访问日志查看设备、动作、顺序和时间，与审计接口交叉核对并保留脱敏截图。脚本只给 X 改权，在原终端输入随机行，查两端持续输出、宿主日志和两条审计记录。完成或中断后先核对 H 已恢复只读，撤销专用测试链接并停探针和转发。单机不作双机通过。

```powershell
node "$skill/probe.mjs" EVALX01 C:/eval/x.log
node "$skill/probe.mjs" EVALY01 C:/eval/y.log
```

## 汇入实测与分批独立检视

- 单项 run 直接写入 output。按 [批跑及专项路径](routes.md) 执行的结果，逐个批次或专项目录运行 `node .claude/skills/orca-sync-eval/evidence-import.mjs <output> <batch-*目录或含evidence.json的目录>`。两个专项都在采集命令末尾传 `--catalog <K>`，汇入命令只收两个目录。汇入会保留原始证据，校验版本、截图和清理状态。已存在的阶段与编号禁止覆盖。旧轮缺字段重新取证，不能手填通过。外部启动器 M084 直接用本轮 output。
- 确认本阶段证据收齐后执行 `node .claude/skills/orca-sync-eval/report.mjs <output> <K> <versions.json>`。零 CDP 也可生成完整计划。按 reviews/阶段-plan.json 的 batches 分派，保持 3–4 个独立 Sol 并行，按机器资源调整。每批读一次原始输入，只交给未编写本项的检视者。每项保留证据路径、反例和未验分支。无 subagent 保留待检视。
- 可在生成计划前写 reviews/routing.json，按实际变更为特例提供依据，如 `{"M096":{"kind":"conflict","basis":"冲突路径及采用决定"}}`。kind 可选 own、linked、journey、conflict、sensitive。只有对照 diff 和依赖确认纯自研未改才可标 own。按编号结合执行状态和风险自动分派，风险叠加从严，累计超过 12 图拆批，单项超限按截图分工后合并为一个结论。

| 角色                 | 每批上限 | 重点                                                   |
| -------------------- | -------: | ------------------------------------------------------ |
| 自研未改             |       15 | 入口、依赖是否仍接通                                   |
| 间接依赖             |        8 | 接口、默认值、跨层读写                                 |
| 冲突适配或无脚本交互 |        4 | 对照 B 与 F 或 R 的源码、旅程和预期，查迁移遗漏        |
| 读数与画面           |        5 | 打开原图，核实关键状态、截图时机、独立读回和未覆盖分支 |
| 异常分诊             |        3 | 区分脚本、环境、既有缺口和新增回退，定向复测           |
| 先核历史依据         |        2 | 待梳理且未提供分批依据时，先查历史与当前适用条件       |
| 权限与持久化         |        2 | 权限隔离、重启、授权回收和原链接                       |

主 Agent 对照计划逐项验收 Sol 输出，不能接受整批一句通过。无脚本或脚本阻断时先做源码快检，保留实测阻断。脚本覆盖部分时对照截图与代码补查余项。主观体验、特定身份或真实跨机条件才列人工，给出上机原因和一步步操作。分歧交给另一位独立检视者核对，仍有疑问保留待核实。异常项给出 cause（脚本、环境、既有缺口、新增回退、待定位）。仅 base 不归因同步遗漏。

每阶段汇总写入 reviews/阶段-results.json，指纹照抄计划。每个编号最多一次，verdict 从 plan.decisions 选取，coverage 可选完整实测、部分实测、源码快检、未核。仅在全部预期有对应该阶段的真机断言、原图和独立读回时选完整实测。实测失败只有同路独立复现后才归因产品。未查的编号不填。manual 按需填写，示例只说明结构。

遇到**待梳理**编号，按[历史查证方法](../../../ref/orca-customizations/README.md#维护行为与修改点)读回迁移前记录、来源与 B 的调用链。对照旧脚本的真实断言，逐点写出适用边界。给出「未发现遗漏」时，必须在该项 `historyBasis` 写明查证依据（提交、文件位置和判据），`coverage` 必须有实际核对范围。缺依据保留未核。单项脚本通过、旧预期和关联用例数均不足以判整项通过。

```json
{
  "fingerprint": "本阶段计划指纹",
  "items": [
    {
      "id": "M142",
      "coverage": "部分实测",
      "verdict": "用例漏测",
      "reason": "已验证悬停，焦点变化仍缺实测",
      "evidence": "base/M142/result.json 的 checks、shots",
      "manual": {
        "reason": "需判断键盘焦点是否可辨",
        "action": "在测试项目展开版本区，按 Tab 到新建版本，观察焦点边框"
      }
    }
  ]
}
```

再执行相同 report 命令。版本、批次或证据变化后重新核对指纹，原轮留存，禁止移植旧结论。

## 读回和交付

- M084 在 Windows 上用 `node launch-m084.mjs <配置.json> <分享专用数据目录绝对路径>` 启动监督轮。配置省略 pid，port 为首次端口，要求专用目录无人使用且起始授权为空。检查 `M084-launcher/supervision.json` 的进程、请求、清理错误、剩余授权和释放端口。另起一轮在创建测试授权后仅中断该记录的 runner，保留失败及清零证据。若 dev 原生重启无法保活，保留失败，另轮配置 `"M084": {"restart":"supervised","restartPorts":[19504,19505]}`。事先核对两个备用端口空闲，不传 restartPorts 时复用原端口。外层启动器依次等待本轮 `output/<stage>/M084/restart-1.request` 和 `restart-2.request`。脚本先写 profile 随机标记并请求正常退出，确认旧 PID 退出后才发布文件。启动器逐次核对 JSON 的 mode、sequence、previousPid、port、renderer、profile 与预期一致，每份只消费一次，用同一构建、环境、数据目录和 renderer 在指定端口启动，记录新 PID。脚本校验新 PID、新 WebSocket、工作树、活动 profile、随机标记和五秒存活。此项验证跨进程持久性，不能据此声称原生重启正常。
- 退出 0 只代表本次脚本断言通过。退出 2 检查对应阶段、编号下的 result.json，区分断言失败和前置阻断。issues 逐项记录缺图、按键受阻和清理异常，events 提供前台 PID、重启与授权回收读数。清理异常立即独立核对并回收。配置或启动失败也要报告原因。尚无记录为未验。首次目录不可覆盖。修复用 repair，环境重试或工具修改另起一轮并保留原证据，比较前保证同工具、同夹具、同一基线。
- 打开 output/matrix.html，逐行查看测试方式、路径、结果、截图与独立检视。summary.json 供后续汇总。检查已变更、待重测、待检视和需要我上机筛选。无编号的独立发现查看增量区。保留整个目录，日志、账号和真实配置不得附在公开报告中。
- 首次及修复分别以 B 经独立复核的整项实测通过编号去重作分母，分子为候选已复核通过且判据可比的编号。B 已坏项仍查新增失败子项。缺原始清单时须有非空且逐笔查完的增量盘点，否则比率未知。无不同版本、分母为空或分母内尚有未判定项时比率也未知。并列覆盖数与全量分母，不外推到全量。源码快检、部分实测、单机模拟跨机及人工确认均不计整项实测通过。M084 重启方式、M091 部署方式不同均不可比。
- 人介入前执行 `node .claude/skills/orca-sync-eval/report.mjs <output> <K> <versions.json> --freeze`，再用 `node .claude/skills/orca-sync-eval/seal.mjs <output>` 核对报告与证据摘要。即使存在未知也如实冻结，披露独立盘点、检视和缺测数量。报告中分别记录首次、复测、漏项、阻断、脚本执行区间并集。另报准备、排障和复核耗时。额度无可归属读数填未知。
- 完成所有测试收尾后，**在内部执行机留一个前台 dev**。用最后候选 R 或 F 的独立工作树与无测试授权的专用 profile，按 workbench-start 可见入口在独立终端运行 `pnpm run dev:workbench`，确认没有后台启动开关，读回进程、端口、源码、活动项目和可见窗口。准备人工清单所需合成材料，停在首项入口，交付唯一 matrix.html 路径、运行版本、PID 和上机入口。缺条件明确报告，不保留临时授权或额外测试进程，不关他人的实例。
- 人工发现另录为 `{"sha":"最后候选完整SHA","items":[{"id":"M142","reason":"复现差异","evidence":"脱敏证据定位"}]}`，每个编号一次。运行 `node .claude/skills/orca-sync-eval/seal.mjs <output> <人工发现.json>` 输出独立 feedback.json。已报风险、预先列明的待验确认、未覆盖发现和判正常后发现的漏检分开。经复核的误报填 type 为误报复核。同一编号的人另发现了报告没指出的独立缺陷，核实后填 type 为另有遗漏。矩阵外新发现保留原始说明并补回产品矩阵。不要回写冻结结果。
- 后续按共用夹具和本次漏测分批补用例，按[开发规范](../../../docs/development.md#orca-稳定差异随-pr-维护)回查受影响的编号、路径及两类脚本。每批另轮验证，不要求等全量脚本完备才交付本次评测。
