# 材料与运行能力

> 给计划/验收会话在实际读写或恢复时读。本文只说明工具能力核对与读写边界，目标流程在 Skill，业务协议在 [版本材料](../../../references/version-records.md)。运行接口变化时替换对应说明。

## 使用宿主提供的入口

核对项目根、工作区、版本、流程和实际工具路径。已有文件先读修订再改，不依靠宿主 cwd 推断项目。右板编辑会自动保存，“更新代码”先把本屏工作树快进到主干最新、再重读材料（快进不了保持原样并提示交会话处理，材料仍照常重读）；模型写入前仍须重新读取 revision，不能假定刚才看到的值未变。模型与右侧编辑器必须调用同一材料服务，以 expectedRevision 保存；冲突保留双方输入，不能用直接写文件绕开校验。

结构使用 `ORCA bw materials schema --workflow plan|acceptance --json` 读取；子命令清单与参数以 `ORCA bw materials --help` 为准（context/select/list/read/save/schema 等），修订约束以版本材料 reference 为准。宿主未提供入口时，报告缺失、可以讨论并保留草稿建议，但不能编造命令或宣称已保存。自动化只创建/恢复 Orca 运行，不代替用户认可。Skill 安装目录是工具与模板来源，项目 .bw 是业务材料；不在项目里复制日常 HTML 编辑器，不另起浏览器服务。普通项目缺产品资产时由宿主补分发，不能要求用户克隆 BW 源码。

项目里程碑可提前登记未来版本；开始计划先读已有材料并沿用身份，不重新初始化覆盖。已合入的 `.bw/milestones.json` 与 `versionPlans` 是可选参考，没有里程碑照常制定和渲染计划。预期与本版采用日期的分工、旧材料读法、名称同步及评审边界见[里程碑与版本排期](../../../references/version-records.md#里程碑与版本排期)；宏观安排不代替版内特性 Issue、目标与范围讨论。

## 进展的验收来源

版本进展的固定引用结构见[版本材料](../../../references/version-records.md)。先读取计划已保存的 `summary.progressSource`，已有引用始终保持。没有来源时由宿主按材料版本顺序选择紧邻前版，只检查该版是否有可核验的验收；前版只有计划则提醒尚未完成验收、回顾留空，不跳到更早版本；首版直接留空。不能按日期或 mtime 选版，也不清空用户已有进展。计划屏「打开验收屏」定位同一固定来源的只读验收整页；人明确要求改源时，模型核验其来源后经材料 save 写入 `progressSource`。

从所选固定提交读取验收 JSON，并沿其 planRef 核对当时的计划，不能拿当前验收树或最新计划替代。计划屏计划准备区按固定材料回显延期遗留 / 会议遗留两行（编号 + 标题 / 编号 + 描述，缺项如实显示未记录，不解析 note 自由文本、不按 open 状态推断）；总览计划列直接读取材料存储的 `minutes` 节呈现两块纪要；固定来源读取失败沿现有诊断说明，不另设回顾错误卡或重试入口，不把失败说成没有验收，也不回退最新材料。材料入口以 `ORCA bw materials --help` 为准；不存在 `bw history`，不能编造历史命令；会话可用项目已有 Git 能力核对固定提交，但无法核验归档时应明确待核。

整理进展时保留所述版本及依据，复述真实结果、未达项与后续，不把旧人工读数当本期实测。已有编辑先与人核对，按既有授权合并内容，不自动覆盖；用刚读取的 expectedRevision 经材料 save 同时保存 `summary.progress` 与对应 `summary.progressSource`。

### 固定提交的读法

计划准备先读本版 `summary.progressSource`，已有引用保持不变。在工作树所属宿主仓库用 `git show <sourceCommit>:.bw/planning/<version>/acceptance.json` 读固定验收，核对版本与 cycleId；对 Git blob 原始字节计算 `sha256:` 修订，与引用 revision 比较，避免 PowerShell 文本管道重编码。沿验收 planRef 的固定提交读取计划 data.json，同样核对身份与修订。

来源提交须可从项目实际基线追溯；以宿主提供的项目正式基线为准。fork 项目使用流程入口提供的主仓跟踪引用；主仓方向暂不可用时先核对项目设置，保留已有材料。普通单仓项目取原生 repo show 读回的 worktreeBaseRef，缺省才用登记主检出的 HEAD。材料服务 read 只读当前流程树，不能借它绕过绑定守卫跨版读验收。没有 progressSource 时先重读宿主已采用的来源；仍缺且无法核验时报告缺口，不跳到更早版本、不改读验收草稿、不编造历史命令。

## 补写阶段状态（存量材料升级）

旧材料可能缺 `workflow` 节，会话恢复校准与自动化因此读不到进度，项目墙和版本总览也缺少阶段记录。进入计划或验收会话、或恢复会话时，若发现材料缺 `workflow.stage`，按实际进度补写并经材料 save 保存：

- 已完成、能追溯归档 PR 的历史版本：写 `stage=archive`；能从 Git 或 provider 诚实定位到那一条归档 PR 时一并写 `archivePr`（provider/repository/number），定位不到就不写，宁缺毋造。
- 进行中的版本：写到实际到达的阶段（计划 preparation/goals/review/breakdown；验收 preparation/showcase），不虚标。
- 判断不了实际进度时问用户，不猜。

补写让存量材料的会话校准与自动化读取恢复真实，不必逐文件手工修。
