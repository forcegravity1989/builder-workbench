---
name: orca-sync-eval
description: 在内部 Windows 机器独立复跑 Monica 整版同步前后的四项单机 CDP 和一项双机专项，分批独立检视新旧旅程、代码和实测证据，在原矩阵比较首轮与修复复测。
---

# Monica 整版同步独立评测

供独立执行者试跑和复测。这里维护执行、证据和比较方法。行为预期归 #1084 的矩阵和特性规格，版本移植归 [orca-sync](../orca-sync/SKILL.md)。脚本接口、环境和判据改变时同步本篇。未授权不改产品、不推送证据、不替人验收。

## 固定版本与环境

1. 从评测 PR 的干净独立工作树执行。读取目标 AGENTS、[开发规范](../../../docs/development.md)、目标特性 STATUS、[启动参考](../workbench-start/references/verification.md) 和 [Windows 真壳参考](../workbench-start/references/codex.md)。查看主 checkout 的 .bw/runtime/verification/environment.json，按本机事实准备。使用已装好依赖的被测树解析 playwright-core，工具树不需要另装。这里只用 dev CDP，不改 CI 白名单。
2. 工具树保持同一提交。向同步窗口取得同步前 B、补齐后冻结的矩阵 K、同步后修补前 F 和修复后 R，以及同步清单 checklist.json。用完整 SHA，阶段分别为 base、first、repair。首轮可单独跑 base，试跑未发生同步时 B 与 K 均取这次选定的 main 提交。配置 catalog 和 report 传参都用 K。用 git show 读取 K 的 ref/orca-customizations/{behaviors.js,matrix.html,README.md,paths.tsv}。缺提交时从授权的 origin 获取。同一轮不换 K、不用工具树提交冒充 B/F/R。
3. 只用专用 Windows 测试账户、合成项目和专用 profile。先核对两端 git rev-parse HEAD、工作树和进程来源。仅复用匹配且无未加载变更的实例，否则按 workbench-start 启动，记录实际进程、CDP 监听 PID、renderer origin、主进程构建和 profile。指定 ORCA_DEV_USER_DATA_PATH 到专用目录，环境隔离由执行者在启动前核实。不要把默认个人环境标成 isolated。下例在被测树单独终端执行。

```powershell
$target = (git rev-parse --show-toplevel).Trim()
node .claude/skills/workbench-start/scripts/run-bw-verification.mjs dev --root $target
```

## 首次准备和复用

在主 checkout 忽略目录 .bw/runtime/verification/issue-1090 下给本轮分配新目录。复制本技能的 example.json 到本机，填绝对路径。output 是该轮证据目录，fixture 是同一编号跨阶段不变的合成数据版本。renderer 只写 origin，无尾斜杠。pid 是 Electron 主进程，profile 是 activeOrcaProfileId（不是文件夹）。核准隔离后才设置 isolated 为 true。每个场景可以用各自的配置和 profile。保留同一 output 和 stage，重启后更新下一次启动的 PID。远端客户端使用已获准的本机回环转发，禁止直接对局域网开放 CDP。不要填写凭据。

新机或夹具变更时，按上述方式准备一次，在工具树根目录执行以下命令提取该机器的稳定字段。保留专用测试项目、已登记报告、常用链接、合成仓库与只读数据。机器记录与本轮结果分开放置。不得把真实用户数据、口令或带签名的 URL 写入配置。

```powershell
node .claude/skills/orca-sync-eval/environment.mjs C:/eval/config.json C:/eval/machine.json
```

已有机器可直接复用。新一轮配置从完整配置去掉 M096 和 fixture，增加 `"environment": "machine.json"`（相对于配置文件），M026 只保留新的 parent 和 trace。其余连接和版本信息按现场填，profile 可按编号独立指定。复用前检查机器名、测试仓 HEAD、正文标记、链接和登记仍有效；变化时重新提取并更新 fixture。脚本不覆盖已有机器记录，不复用 PID、版本、目标目录、授权和双机探针。每轮先从普通工作区起跑，不预开设置。M099、M026 使用可见真壳并保持前台；M084 单独使用可稳定重启的 dev 实例。

## 执行

在工具树根目录用下列命令，每次选择已准备好夹具的一项。先按 M096、M099、M026、M084 执行单机试点。M091 在双机就绪且获授权时单独执行。各项之间恢复规定初态。Agent 只准备环境、调用脚本、检查隔离与收尾。所有被测交互由脚本完成。找不到控件时保留阻断，不临场换路径或让模型看图判过。

```powershell
$configFile = 'C:/eval/config.json'
$output = (Get-Content -Raw $configFile | ConvertFrom-Json).output
$skill = '.claude/skills/orca-sync-eval'
node "$skill/run.mjs" $configFile M099
$catalog = (Get-Content -Raw $configFile | ConvertFrom-Json).catalog
node "$skill/report.mjs" $output $catalog
```

- M099 在已打开的本机工作区运行。独占可见前台，保持系统默认快捷键。脚本向回环测试页发送真实 Windows 按键，核实刷新按钮正控、主文档请求数、页面编号、壳与地址草稿。后台无法获得焦点时改用匹配的可见 dev。F5 与 Ctrl+R 分判。
- M096 在同一个已登记的本机验收工作树，单分组打开 editor 文件的源码，展开右侧文件树使 tree 文件可见。四份材料各自包含 content 的唯一可见正文标记。quick 是已配置常用链接标题，url 为其页面，内置浏览器打开。report 是该版已生成并登记的本地报告文件名。reportPath 填从活动组到验收准备区的固定 Playwright 定位器数组（不含最终打开按钮）。quickTrigger 可覆盖本机语言的常用链接按钮选择器。开关关、开且无邻组、开且有右邻各测四入口。关闭测试页签后恢复设置。若有中断，检查残余测试页签。
- M026 启动被测 dev **前**把 GIT_TRACE2_EVENT 指向新的绝对路径，与 trace 一致，使用独立进程环境，禁止记录真实项目。准备有足够检出时间的合成 Git 服务、固定 head、空父目录。open 是从项目墙到克隆表单的固定选择器数组。中文界面，folder 与默认目录名一致。脚本填表提交，按帧观察百分比、提示与关窗，独立比对真实 clone 退出事件、Git HEAD 和本机登记。不要回传原始 Git 跟踪。未观察到足够窗口就换大夹具另起一轮。不要在同目录覆盖首次结果。
- M084 单独使用没有授权的专用 profile，确认可重启、使用同一 CDP 端口和 renderer、可覆盖测试剪贴板。只生成本机链接，两次复制、两次重启，仅截链接列表。异常、超时、中断也要核对专用授权已撤销。
- M091 需要两台物理 Windows。H 上只放合成数据。C 的两个独立测试身份分别经同一个新团队只读链接访问 H，保持连接。两个独立终端各自在 H 上先启动下列探针之一，留在前台。文件必须尚不存在。为每轮选不同编号。H 执行 run，x/y 分别填 C 对应客户端的转发端口、原始 renderer origin、C 上 PID、工作树、活动 profile、SHA、成员显示名、探针 token 和 H 上的日志路径。host 与 clientHost 填机器代号。必须确认两位均为测试成员且已获临时授予整机完全访问的许可，才设 allowGrant 为 true。脚本只给 X 改权，在原终端输入随机行，查两端持续输出、宿主日志和两条审计记录。完成或中断后先核对 H 已恢复只读，撤销专用测试链接并停探针和转发。单机不作双机通过。

```powershell
node "$skill/probe.mjs" EVALX01 C:/eval/x.log
node "$skill/probe.mjs" EVALY01 C:/eval/y.log
```

## 分批独立检视

每阶段收齐结果后运行 report。正式同步把原 checklist.json 放在 output 根目录，脚本检查 B 与 K 目录摘要。没有同步清单只能做试点演练。先看 reviews/<阶段>-plan.json，它按功能分组，优先标有同步影响的批次。保留没有运行数据的编号。输出中 priorityOutsidePilot 是清单内尚无本工具用例的编号，不能计入通过。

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

- 退出 0 表示本项已有完整通过证据。退出 2 检查对应阶段、编号下的 result.json，区分断言失败和前置阻断。issues 逐项记录缺图、按键受阻和清理异常，events 提供前台 PID、重启与授权回收读数。清理异常立即独立核对并回收。配置或启动失败也要报告原因。尚无记录为未验。首次目录不可覆盖。修复用 repair，环境重试或工具修改另起一轮并保留原证据，比较前保证同工具、同夹具、同一基线。
- 每阶段后重跑 report。只打开 output 下的 matrix.html。它直接使用指定版本的原矩阵，点「只看试点」再展开行即可看路径、子项实际值和截图。summary.json 用于后续汇总。保留整个输出目录，原始配置和日志留在目录外。核对图像可读、没有敏感信息。未经许可不向外上传。
- 四项单机和含双机在内的五项分别计算。同步前整项通过的 M 去重作分母。首次及修复各以对应阶段仍整项通过的数量作分子。两次被测提交相同、基线未知、分母为零或分母内尚有未判定项则比率未知，另报已证实数量。同步前已坏的行为不进分母，仍逐子项查新增失败。新失败按原路径独立复跑后再归因。试点不推算全量，不按文件、检查点或截图张数计数。
- 向评测维护者报告首次与复测的 SHA、保留数、疑似新增回退、既有缺口、恢复、阻断、缺用例与误判。按执行起止时间区间并集统计墙钟，另报准备、复核和重试成本。Codex 额度只用可归属本轮的独占同窗口真实读数；脚本无来源时为未知。给出下一轮优先改进的一项及依据。
- 扩展依据是真机试跑。先在同一 B 的两个新目录重复单机流程，对照截图、读回、清理和检视，确认没有阻断、漏证或不一致，产品已知失败能稳定复现。再用真实 F 检查新旧对照与复测。双机单独验证。优先把本轮查出的漏测和高风险变化补进现有用例，按共享前置条件小批扩展，每批复跑并复核后再继续。未达到条件时先修评测器，不能宣布全量完成。
