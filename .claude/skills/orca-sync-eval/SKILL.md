---
name: orca-sync-eval
description: 在内部 Windows 机器独立复跑 Monica 整版同步前后的五个 CDP 场景，按存量矩阵编号比较首轮保留率与修复复测，生成带证据的矩阵。
---

# Monica 整版同步独立评测

供独立执行者试跑和复测。这里维护执行、证据和比较方法。行为预期归 #1084 的矩阵和特性规格，版本移植归 [orca-sync](../orca-sync/SKILL.md)。脚本接口、环境和判据改变时同步本篇。未授权不改产品、不推送证据、不替人验收。

## 固定版本与环境

1. 从评测 PR 的干净独立工作树执行。读取目标 AGENTS、[开发规范](../../../docs/development.md)、目标特性 STATUS、[启动参考](../workbench-start/references/verification.md) 和 [Windows 真壳参考](../workbench-start/references/codex.md)。查看主 checkout 的 .bw/runtime/verification/environment.json，按本机事实准备。使用已装好依赖的被测树解析 playwright-core，工具树不需要另装。这里只用 dev CDP，不改 CI 白名单。
2. 工具、行为目录、同步前 base、完成同步后修补前 first、修复后 repair 各自固定完整 SHA。首次可只跑 base。不要拿矩阵 PR 当升级版本。试点目录取 #1085 的 a9e5292a111e962b00d9fb4980f1d0796bec6eba，先用 git show 查 ref/orca-customizations 下 behaviors.js、matrix.html 和 README.md。工具树缺对象时从已授权的 origin 获取该提交。后续可换已复核的目录 SHA，同轮保持一致。
3. 只用专用 Windows 测试账户、合成项目和专用 profile。先核对两端 git rev-parse HEAD、工作树和进程来源。仅复用匹配且无未加载变更的实例，否则按 workbench-start 启动，记录实际进程、CDP 监听 PID、renderer origin、主进程构建和 profile。指定 ORCA_DEV_USER_DATA_PATH 到专用目录，环境隔离由执行者在启动前核实。不要把默认个人环境标成 isolated。下例在被测树单独终端执行。

```powershell
$target = (git rev-parse --show-toplevel).Trim()
node .claude/skills/workbench-start/scripts/run-bw-verification.mjs dev --root $target
```

4. 在主 checkout 忽略目录 .bw/runtime/verification/issue-1090 下给本轮分配新目录。复制本技能的 example.json 到本机，填绝对路径。output 是该轮证据目录，fixture 是同一编号跨阶段不变的合成数据版本。renderer 只写 origin，无尾斜杠。pid 是 Electron 主进程，profile 是 activeOrcaProfileId（不是文件夹）。核准隔离后才设置 isolated 为 true。每个场景可以用各自的配置和 profile。保留同一 output 和 stage，重启后更新下一次启动的 PID。远端客户端使用已获准的本机回环转发，禁止直接对局域网开放 CDP。不要填写凭据。

## 执行

在工具树根目录用下列命令，每次选择已准备好夹具的一项。按 M099、M096、M026、M084、M091 逐项执行，各项之间恢复规定初态。Agent 只准备环境、调用脚本、检查隔离与收尾。所有被测交互由脚本完成。找不到控件时保留阻断，不临场换路径或让模型看图判过。

```powershell
$configFile = 'C:/eval/config.json'
$output = (Get-Content -Raw $configFile | ConvertFrom-Json).output
$skill = '.claude/skills/orca-sync-eval'
node "$skill/run.mjs" $configFile M099
node "$skill/report.mjs" $output a9e5292a111e962b00d9fb4980f1d0796bec6eba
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

## 读回和交付

- 退出 0 表示本项已有完整通过证据。退出 2 检查对应阶段、编号下的 result.json，区分断言失败和前置阻断。配置或启动失败也要报告原因。尚无记录为未验。首次目录不可覆盖。修复用 repair，环境重试或工具修改另起一轮并保留原证据，比较前保证同工具、同夹具、同一基线。
- 每阶段后重跑 report。只打开 output 下的 matrix.html。它直接使用指定版本的原矩阵，点「只看试点」再展开行即可看路径、子项实际值和截图。summary.json 用于后续汇总。保留整个输出目录，原始配置和日志留在目录外。核对图像可读、没有敏感信息。未经许可不向外上传。
- 同步前整项通过的 M 去重作分母。首次及修复各以对应阶段仍整项通过的数量作分子。基线未知、分母为零或分母内尚有未判定项则比率未知，另报已证实数量。同步前已坏的行为不进分母，仍逐子项查新增失败。新失败按原路径独立复跑后再归因。试点不推算全量，不按文件、检查点或截图张数计数。
- 向评测维护者报告首次与复测的 SHA、保留数、疑似新增回退、既有缺口、恢复、阻断、缺用例与误判。按执行起止时间区间并集统计墙钟，另报准备、复核和重试成本。Codex 额度只用可归属本轮的独占同窗口真实读数；脚本无来源时为未知。给出下一轮优先改进的一项及依据。
