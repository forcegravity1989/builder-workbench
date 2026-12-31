# Monica 工作台专项验证

> 给编写、执行和审阅同步前后对照的同事与 agent。这里只维护本目录的入口、证据和扩展约定，脚本或报告结构变化时同步更新。判据查[行为矩阵](../../ref/orca-customizations/README.md#怎样使用)，测试分类和交付要求查[开发规范](../../docs/development.md)。

编写和检视按[专项验证 Skill](../../.claude/skills/monica-e2e/SKILL.md)执行。从仓根使用以下命令。

## 从仓根运行

先用 `node tests/monica-e2e/inventory.mjs --review M137 M039` 看每条要求已有的证据入口。清单和矩阵只发现用例，不代表执行通过。矩阵选择「Orca 相关改动（全部）」可合看原生改造、原生缺陷修复和同步回归修复。每个修改点按所有条件、部分条件或没有条件关联脚本分开统计。两种方式使用相同的中文报告。按需分别运行。

**普通脚本**。例如 `pnpm exec playwright test --config tests/monica-e2e/script.config.ts --grep "M137-01 · "`。使用 Playwright 组织步骤和报告，跳过 Electron 构建、应用启动和桌面环境准备。只运行指定的规则，结果不含界面截图。

**真机脚本**。使用仓库的 Node、pnpm、Git 和已安装的 Electron 依赖。Windows 另需 Python 3，启动器只用标准库。先按仓库要求准备依赖，发现用例不会启动桌面应用。

```powershell
node .claude/skills/workbench-start/scripts/run-bw-verification.mjs prepare --root . --assistant codex
node tests/monica-e2e/inventory.mjs
python tests/monica-e2e/run-windows.py M039-01
```

Windows 入口先校验清单。传入单例编号、行为编号（如 M039）或业务域（如 workspaces）可筛选复跑。一次可传多个筛选项，如 `python tests/monica-e2e/run-windows.py M096 M099-01 M099-02`。按清单顺序去重串行执行，任一项无匹配则整批停止。省略参数运行默认的单实例真机用例。遇到普通脚本会提示分开运行。真实到期用例需单独指定 `python tests/monica-e2e/run-windows.py M084-03`，保持测试机唤醒，预留约 65 分钟。双进程和三进程用例需显式给出编号。Windows 联接文件复开用例 `M204-01` 会实际等待 605 秒，单独运行并预留 16 分钟。三进程使用一个隔离宿主和两个访客，优先在内存充足的测试机运行。多进程运行方式，例如 `python tests/monica-e2e/run-windows.py M093-02`。按业务域或行为筛选时会提示省略项。Windows 入口新建隐藏桌面并等待仓库验证程序退出，创建失败即停止。其他平台须先具备隔离图形环境，再运行 `node .claude/skills/workbench-start/scripts/run-bw-verification.mjs --root . --config tests/monica-e2e/playwright.config.ts --grep "M039-01 · "`。不要连接个人窗口或复用个人资料。

**需要单独准备的环境**。以下用例不随默认真机批次启动。普通脚本、开发版窗口和安装版分别运行，缺环境记未验。

| 操作                               | 怎么运行                                                                                                                                                                                                                                           |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 本机克隆到收尾、导入和就绪         | 在留有临时磁盘空间的 Windows 机器运行 `python tests/monica-e2e/run-windows.py M026-01`，会创建大量临时小文件和回环 Git 服务。                                                                                                                      |
| 重启后复制同一个共享地址或分享网页 | 在专用 Windows 测试账号关闭剪贴板历史和同步，确认剪贴板可清空。仅本次设置 `MONICA_E2E_TEST_CLIPBOARD=1`，按需运行 `python tests/monica-e2e/run-windows.py M084-04` 或 `python tests/monica-e2e/run-windows.py M107-02`。不保留原地址或剪贴板内容。 |
| 首次连接前重启共享服务             | 旧检查会临时监听所有网卡。在只剩回环网卡的断网测试机设置 `MONICA_E2E_OFFLINE_LINK=1`，用普通脚本命令指定 `M084-05`。不证明另一台电脑已连入。                                                                                                       |
| 安装、自动重启或升级后检查上报偏好 | 每条从全新断网 Windows 11 x64 虚拟机快照开始，按下方要求运行 `M001-02`、`M001-03`、`M002-02`、`M002-03`、`M006-06`、`M020-04`、`M055-02`、`M137-02` 或 `M137-03`。真实写入当前用户的安装目录和系统登记，用完或失败都丢弃快照。                     |

企业网络专机只单独运行 `python tests/monica-e2e/run-windows.py M117-04`。此项会实际向 Cursor 发送一次随机识别词拼接请求。仅使用本地普通账号 `MonicaE2E…` 和已备妥的测试身份。管理员须确认出站只允许批准的测试服务，系统信任企业重签证书。不得跳过 TLS 校验、复制个人登录态或录制终端。一次性终端清除证书覆盖和代理变量，设置 `MONICA_E2E_CASE=M117-04`、`MONICA_E2E_CURSOR_TEST=authorized-resigned-network`、`MONICA_E2E_DISPOSABLE_USER=机器名\账号`，`MONICA_E2E_CURSOR_EXE` 指向获准的独立 `cursor-agent.exe`，`MONICA_E2E_CURSOR_SHA256` 使用可信的小写摘要。未满足前提记未验。

离线命令行专机的 `M119-03` 使用断网 Windows 虚拟机和下文同样的非管理员专用账号、单例配置与命令，无需安装包。预备同版 `pnpm run build:packages` 产物、短的本地临时目录、支持 `thread/turns/list` 的原生 Codex CLI 0.157 或更新版本。指定 `ORCA_CODEX_CONTRACT_BINARY` 和可信的 `MONICA_E2E_CODEX_SHA256` 小写摘要，确认没有其他 Codex 进程。回环服务提供两次合成回复，只验托管配置迁移和实际命令行回合。

- `M106-02` 用两台独立、一次性的 Windows 测试机，使用 MonicaE2E 开头的专用账号、同版 Playwright。网络只放行指定 HTTPS 测试站和获准的专用转发，两机设置 `MONICA_E2E_REVIEW_TEST=authorized-two-machines`。接收机无工作树权限，安装 Chromium 后运行 `node tests/monica-e2e/cases/sharing/review-reader.mjs`。用专用安全通道把回环端口转发到发送机同端口，临时地址仅交给发送机的 `MONICA_E2E_REVIEW_BROWSER`，切勿入日志。发送机设置 `MONICA_E2E_REVIEW_ORIGIN` 为独立测试服务根地址（域名前缀 bw-share-test. 或 monica-e2e.），专用令牌仅放 `%LOCALAPPDATA%\MonicaE2E-share.token`。设 `MONICA_E2E_CASE=M106-02` 后单跑 `python tests/monica-e2e/run-windows.py M106-02`。核对撤销结果，用完停止接收程序、关闭转发、撤销凭据并回收两机。
- `M140-03` 只在一次性 Windows 虚拟机的本地非管理员 MonicaE2E 测试账号运行。两个独立配置用当前工作树 Electron 打开同版 E2E 桌面，各登录不同的 W3 测试身份，均有姓名与工号。甲仅配对「协作主机乙」并打开乙的共享工作树，乙只授权甲完全访问并停留在本机。均只监听 127.0.0.1 调试端口，关闭调试日志、录像和跟踪。设 `MONICA_E2E_DISPOSABLE_USER=机器名\用户名`、`MONICA_E2E_CASE=M140-03`、`MONICA_E2E_W3_TEST=authorized-pair`，`MONICA_E2E_W3_A` 和 `MONICA_E2E_W3_B` 分别填 `进程号:调试端口`，单跑 `python tests/monica-e2e/run-windows.py M140-03`。不留账号截图，完成后回收测试身份和环境。

同样的离线专机分别运行 `M223-03`、`M223-04` 时不需要安装包或 Codex。提前按 [Orca 构建入口](../e2e/global-setup.ts) 准备同版 Workbench E2E 桌面构建和 .NET Framework 4 的 64 位 C# 编译器。在没有 GH_*、GITHUB_TOKEN、CODEHUB_*、NODE_OPTIONS、SSH_AUTH_SOCK、ORCA_CLI_COMMAND 和 Git 配置注入的干净终端按下文指定单条编号。用例只改临时仓库里的同号议题，分别用离线命令替代 CodeHub 和 GitHub，不能据此认定真实服务已验证。

同一离线专机运行 `M234-02` 时，准备同版 Workbench E2E 桌面构建、Git for Windows 和支持结构化聊天的原生 Claude CLI。在系统盘上提供 Git 命令行，指定本地固定磁盘上的 `MONICA_E2E_CLAUDE_EXE`（绝对路径，文件名为 `claude.exe`）和可信的 `MONICA_E2E_CLAUDE_SHA256` 小写摘要。专用账号不登录 Claude，启动前没有 Claude 进程、ANTHROPIC_*、CLAUDE_*、网络代理、NODE_OPTIONS、SSH_AUTH_SOCK、ORCA_CLI_COMMAND 或 Git 配置注入。按下文单独指定编号。用例在真实桌面聊天中通过会话接口发送两次，回环网关返回合成答复。未验输入框、执行会话续发、企业网关或真实模型。

同一离线专机运行 `M111-05` 时，使用无已安装智能体、无代理的 Windows x64 干净快照。准备同版 Workbench E2E 桌面构建和 Git for Windows，沿用上段的干净终端要求，单独选择此编号。无需安装包或 Claude CLI。仅在测试进程内将 Claude 发行请求转到回环服务，发送不可执行的测试字节。检查普通新建菜单、断流重试和磁盘片段，在传完前取消。安装成功和启动聊天仍需另验。

安装版只用专用交互桌面和名以 `MonicaE2E` 开头的本地普通账号。保留默认任务栏和桌面，不用管理员、不重定向用户目录、无已有安装和配置。清除来自其他工作台的启动变量，事先准备依赖。在一次性终端设置以下变量，再运行 `pnpm exec playwright test --config tests/monica-e2e/isolated.config.ts`。

- `MONICA_E2E_INSTALLED=1`、`MONICA_E2E_DISPOSABLE_USER=机器名\账号`、`MONICA_E2E_CASE` 为单条编号。
- `MONICA_E2E_OLD_SETUP` 和 `MONICA_E2E_NEW_SETUP` 为不同目录的 `monica-windows-setup.exe` 绝对路径。对应 `MONICA_E2E_OLD_SHA256` 和 `MONICA_E2E_NEW_SHA256` 使用可信发布校验值。
- `M001-02` 另备未运行的原生 Orca，填写 `MONICA_E2E_ORCA_EXE` 和 `MONICA_E2E_ORCA_SHA256`。`M001-03` 使用 Git 创建一次性项目，模拟仅剩当前用户安装位置的旧登记。只允许全新快照，结束后丢弃。`M002-02` 和 `M002-03` 各用全新快照、Git 与本机 NTFS 卷，分别核对独占文件阻止暂存和迁移安装位置时旧目录的恢复。`M020-04` 用本轮新版安装包读取旧设置，需具备推广版开关和工作树用量上报，接收端只用回环服务。`M055-02` 使用本轮新版安装包、Git 和单屏桌面。仅在同一台断网虚拟机的专用账号独占桌面时设置 `MONICA_E2E_VM_DRAG=1`，允许系统指针拖动本次安装版的窗口。`M137-02` 和 `M137-03` 分别在独立快照选择 SQLite 和 JSON，仅连接已核实属于新进程的回环端口，测试配置只放合成项目。

默认清单从 Playwright 实际发现结果生成，覆盖写入 `.bw/runtime/verification/monica-e2e/inventory.json`。清单只说明有哪些脚本。按编号或业务域筛选复跑，正式结果以对应运行目录为准。

M001 在隔离 Windows 测试机完成安装后，按实际路径执行 `powershell.exe -NoProfile -NonInteractive -File tests/monica-e2e/support/installed-monica.ps1 -AppPath 'D:\Monica\Workbench.exe' -InstallerPath 'D:\Downloads\monica-windows-setup.exe'`。默认检查当前用户，全机安装加 `-Scope AllUsers`。只读核对未隐藏的安装登记、开始菜单和桌面快捷方式的名称和归属，以及程序和安装包的图标。不打开系统应用列表，不运行安装包，不验证向导、目录选择或升级。

在 Windows 有 NSIS 编译器时，指定环境变量 `MAKENSIS` 为 `makensis.exe` 的绝对路径，执行 `pnpm exec vitest run --config config/vitest.config.ts src/main/updater/install-user-content-preserve.test.ts -t M001/guard`。它用安装器原有的目录保护逻辑在临时目录检查空目录能继续、有 Git 项目的目录和仅残留安装位置的项目目录被拒绝。只使用随机测试登记，覆盖静默安装这一段。没有编译器会跳过。

M136 的 Windows 下载另用现成的 Electron 更新器夹具。执行 `node config/scripts/verify-workbench-update-download.mjs` 看断网续传，加 `--corrupt-range` 核对坏片段续传时校验失败、清理残片，重试时整包下载并校验。加 `--damaged-prefix` 单跑损坏片段遇完整响应。回环服务只发测试字节，不执行安装。检查命令退出码和 `test-results/workbench-update-download/run-*/result.json` 的请求记录。这三种检查均不计桌面脚本或安装版实测。

## 如何看结果

按终端「中文报告」打开 `.bw/runtime/verification/monica-e2e/<运行时间戳>/review.html`。按编号、结果或属性筛选，查看本轮范围、执行耗时和通过数。展开后默认展示最后一步，点步骤看前提、预期、实测和截图。右上角可打开同轮导出的全量 W。在 W 中搜完整条件（如 `M039/pin/hover`），可跳回本轮用例，按步骤号查看实测。筛选和统计按匹配的验收要求计算，「整项行为无自动脚本」看整行。脚本状态只代表该用例，未执行、未登记均不推算为通过。两个离线页面放在同一目录，分享前逐图检查脱敏。

- **先看整轮**。核对进程退出码、本轮 `results.json` 和 `revision.json` 的起止提交、工作树状态与指纹。未提交或未跟踪的文件需核实影响，不能仅凭提交号认定与 PR 一致。运行中版本或输入变化须复跑。普通脚本复用 Vitest 时核对本轮 `results/` 里的 `vitest.json`，确认目标文件、完整标题和实际通过数。只有真机脚本另查启动器的 `last-run.json`、构建和应用产物。
- **再看单例**。通过仅证明实际断言。以下取图和追踪仅适用于真机。弹窗取图前等短动画结束，全屏和局部来自同一帧。嵌入的网页可能由独立进程绘制，标为「内置网页单独取图」的原图由网页直接提供，不用它判断遮挡。标记「截图待复核」时先看原图，目标移动、被遮挡或无法辨认就重新取证。自动检测只采样命中区域，分享前仍须逐图打开核对。沿用 Orca 失败时保留 trace 的设置。失败图和 trace 仅留本机。核对 `playwright-report/index.html`、`results.json` 和 `results/`，缺图时写明。原生日志可能含本机路径。
- **按条件读证据**。在报告搜索完整键（如 `M039/delete/hover`）可精确查已登记该条件的用例。展开「逐项查看验收条件与改动依据」，按步骤号对照实测。只列为未验的条件不进入精确匹配。关联步骤通过仅反映该用例的断言与取证，还要独立检查是否验对了对象。共用步骤、共用脚本只算一次。不同入口、另一台主机或一次失败后的重试分开报告。
- **保留首轮**。先看在哪一步停止。准备失败、操作中断、断言不符和收尾失败分别记录。清理失败也算用例未通过，不能据此断定产品回归。前置或定位失败记受阻，稳定复现的用户结果差异记产品偏差，未走到的条件记未验。保留首次失败目录，按相同筛选和前提复跑对照。

## 用修改点查用例

运行 `node tests/monica-e2e/inventory.mjs --review M039 M096`，按需替换编号，省略编号列出全量。该模式只读，列出提及编号的评测文件供查找，不更新本地清单。核对上游基线、逐点退出条件、已关联脚本与未覆盖范围。另查[同步评测注册表](../../.claude/skills/orca-sync-eval/cases.mjs)、[执行路径](../../.claude/skills/orca-sync-eval/routes.md)及同一入口的其他编号。重叠提示只按行为编号匹配。例如两边都提到 M096，需分开核对编辑器、文件树、验收报告和常用链接的实际布局与返回原标签的断言。保留独有覆盖，共用结果只计一次。

用 `node tests/monica-e2e/inventory.mjs --counts <PR基线提交>` 对比当前发现的专项用例与基线。传入本地已有的完整或简写提交哈希。按[数量控制](../../docs/development.md#数量控制与存量维护)复核多例、条件重叠与换绑。例，悬停一次可核对三个按钮，单独改名时按钮隐藏需要不同前提。编号相同也要核对断言，缺专项关联时先查独立评测。

用例输入树相同时可复用当前发现结果，旧版有同版索引时可直接读取。若提示需要清单，在可信、干净的基线工作树执行 `node tests/monica-e2e/inventory.mjs --snapshot <仓外文件>`，导出带提交号和输入树指纹的 JSON。回到当前工作树执行 `node tests/monica-e2e/inventory.mjs --counts <PR基线提交> <仓外文件>`。提交或指纹不符时先核实版本，不能拿当前清单补作基线。

调整用例或关联后，运行 `node tests/monica-e2e/inventory.mjs` 校验并更新本地清单，无需提交生成物。查看离线矩阵、维护修改点和复核退役见[矩阵说明](../../ref/orca-customizations/README.md#怎样使用)。

## 如何加一条

先问一句，现有场景少验了什么？同一操作能补读数就改原例。若同一步也能核对另一项行为，在 `pointNotes` 第三个参数按行为编号绑定具体验收条件，见[左栏与活动中心](cases/workspaces/rail-upgrade.spec.ts)。每一步仍需写全实际核对的条件。Windows 按任一行为编号可选中原用例，同时选择只运行一次。能稳定复用的前提放在 support，允许一次操作核对多个结果。不同操作即使共用准备也要能分别指出哪里失败。

- **标题**写用户动作和能判断的结果。例如「两处都有同名分支」是前提，标题用「初始化版本工作区时遇到同名分支，提示冲突并停止创建」。不要把实现函数、模拟手段或纯环境描述当标题。
- **前提和操作**交代谁在什么页面、原来有什么。一次操作配一条可观察的预期。两端协作写清谁操作、谁核对。避免一句「分别试一遍」包办多个入口。
- **预期与实测**说清结果属于哪个对象、什么保持原样。用实际画面或独立读回值说明发生了什么。例如「甲切为只读，原窗口尝试发送」后查甲的草稿、主机端是否新增消息，以及乙的权限。入口已隐藏，不能据此判断主机收到了请求。

**普通脚本**。按[配置选择](cases/scripts/profile-choice.spec.ts)在 `cases/scripts/` 内用 `test(...ruleCase(...))` 注册。一次调用对应一个可判断的用户结果，关联精确条件。直接调用产品逻辑并断言后返回读回值，或用 [verifyVitest](support/vitest-case.ts) 指定已有文件和完整测试名，先核对实际断言再关联。同一动作能同时捕捉另一个行为的错误时，用 `related: { M092: ['pending'] }` 关联它的实际条件。同一规则的正反对照在同一文件时，使用 `verifyVitestGroup` 一次选中全部目标，逐条核对完整标题和状态。目标缺失、跳过、重复或失败都不能算通过。复用旧断言时报告说明哪些既有检查通过，不伪造运行时读数。未打开的窗口、未接入的服务写进范围。禁止用源码字符串或预设结果证明产品可用。

**真机脚本**。

1. 在 `cases/<业务域>/<行为>.spec.ts` 使用「编号-序号 · 用户结果」。没有细分条件时用 `...pointNotes('M040', ['version'])`带出 W 的模块、类型、依据和判据。混合或跨行为关联时，把每个结果绑到实际操作，如 `{ 'title/codehub': check, command: inspectTerminal }`。已有细分条件的点必须指定条件键。[Windows 上的 CodeHub](cases/tasks/windows-codehub.spec.ts) 用一次启动核对两处入口，分别保留实测。只关联实际观察的点。一次悬停看到三个按钮只计一例，不能证明执行删除。用例另写场景、环境、前提和范围，明确排除项。
2. 有条件时使用 [M039 的悬停用例](cases/workspaces/quick-delete.spec.ts) 或 [M096 的常用链接](cases/browser/placement.spec.ts)。例，`pointNotes('M039', { 'delete/hover': '悬停普通工作树', 'delete/main': '悬停主工作树' })` 声明条件和操作。一个条件依赖多步时填有序操作名数组。动作和对象写成用户能照做的短句。预期写看得见的变化，实测返回真实标题、位置、读数或独立读回，范围写明还没验到的相邻入口。不要把内部函数或测试准备步骤当成用户操作。
3. 引入 [test 与 evidence](support/evidence.ts)。调用 `proof.check(操作, 预期, 截图目标, 验证函数)`，每步动作名唯一且可作文件名。验证函数操作真实控件，断言后返回实际读数。能确认部分结果时，抛出 `FailedObservation` 写明做到哪一步、缺什么。只传可分享的观察，不拼接原始错误、身份或路径，失败仍判未通过。检查了条件的步骤用第五个参数显式传完整键数组，如 `['M039/delete/hover']`。只有断言、读回、取图成功才会写入本机 `results.json` 的「已核对条件」附件。执行与声明的操作不一致会失败。用例未整体通过时不计为通过证据。先布置前置数据，受测动作不得直接写状态。每个关键状态单独留图，目标选能看出结果的可见区域。页面更换后重建 evidence，在 finally 中释放。
4. [配置](playwright.config.ts)串行且不自动重试。重复执行同一编号的报告不可采信，复跑应另开一轮。专项入口、清单和报告共用同一组用例。通用呈现维护在 [review.ts](reporters/review.ts) 和同名 CSS、JS。

## 有前置条件的场景

- [终端链接](support/terminal-links.ts)复用当前终端输出可见网址并点击。沿用测试配置的链接操作菜单，可按 Alt 或 Option 直达。单独核对目标仓库、请求或网页身份，菜单出现本身不能证明跳转正确。

- [仅本机链接](cases/sharing/local-link.spec.ts)用 [Windows 独立启动](support/local-desktop.ts)。Playwright 的 Electron 启动器会注入模拟钥匙串，无法检验系统保护的授权。这里先用临时配置正常启动，再由 CDP 接管并核对进程。禁止绕过系统存储检查或将地址写入截图和日志。
- `MONICA_E2E_DESKTOP_NETWORK=1` 仅用于隔离桌面实例，取消测试环境默认对外开放的特例。测重启边界时，不指定绑定地址。先在新进程核实原端口的全部监听地址和实际连接，再打开设置。服务端显式限定回环只能用来准备配对环境，不能证明产品会自行限制访问。

需要授权账号、双机、安装环境或特殊初态且现有脚本不能完整观察时，在 [guides](guides/) 按行为维护复验步骤。每个文件以行为编号命名，内容是复验组数组，每组写标题、前提、范围和步骤，示例见 [共享地址](guides/M084.json)。已有独立评测可复用时用 `existing` 标明其实际入口。每步写操作、预期，用步骤上的 `points` 关联实际核对的点或条件（如 `live/grant`）。只做准备的步骤可省略关联，组内至少有一步验收。已有细分条件时必须精确到条件。每组的标题、组内的操作要能区分。矩阵展开「按步骤复验」即可查看。分步清单记录要复核的旅程，不等于人工任务单。先看已有同步评测入口，再区分可在本机复现的操作和需要内网账号、专用群或真实设备的结果。清单校验引用，单独复验不计入自动用例数。能隔离复跑后迁入专项，删去重复步骤。

选择能够真实触发目标行为的最小环境。临时文件、浏览器和应用重启先在本机隔离准备。多实例配对须显式启用、核对网络隔离，不能替代物理双机。真实身份、群目录和跨机权限使用获授权的专用环境，缺少必要条件时报告受阻。表中上游方法供构造前提，专项可直接运行的范围以清单为准。验证在线升降权沿用[同步评测 M091 的双终端探针和清理方法](../../.claude/skills/orca-sync-eval/routes.md)。

| 遇到的难点               | 先用哪个入口、先确认什么                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 独立核对与另验范围                                                                                                                                                                        |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 隔离应用、临时仓库、首访 | [工作台夹具](../e2e/app-fixtures/workbench-app.ts) 提供 `workbenchPage`、`seededRepoPath`。已完成引导的配置补齐新用户卡片偏好，缺字段会迁到经典样式。按[首次访问](cases/browser/login-hint.spec.ts)在启动前设 `firstBrowserVisit`                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 核对实际仓库和首次提示。全新用户引导、旧配置迁移分别准备初态                                                                                                                              |
| 工作树和终端             | 验证版本目录时复用[计划工作树](support/reveal-current.ts)，在临时仓准备对应版本的真实计划分支，不能只改卡片绑定。用[卡片](support/card.ts)、[双树终端](support/sleep.ts)先确认两棵树分别有运行中的终端                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 对照目标会话退出、主树原会话仍在及 Git 分支和提交不变。恢复输入另验实际回显                                                                                                               |
| 聊天历史                 | 按[原生会话](../e2e/agents/session-fixtures/native-chat-transcript-fixture.ts)和[聊天文件](support/chat-files.ts)核对会话归属与文件内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 对照界面与磁盘记录。历史回放不能证明真实模型收发                                                                                                                                          |
| 网页请求、窗格、双项目   | [计数网页](support/browser-document.ts)、[打开位置](support/browser-placement.ts)、[双项目](support/project-links.ts)先区分项目和页面，沿用登记返回的项目编号                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 对照请求增量、正文、活动页签和所属窗格，核对另一项目未变                                                                                                                                  |
| 本地证书例外             | 参照[证书用例](../e2e/browser-local-https-certificate-trust.spec.ts)，用[回环服务](../e2e/app-fixtures/local-https-test-server.ts)起两个不同端口，先看到拦截。逐个登记清理，失败时也要关闭探针和两个服务                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 在同一会话放行一个端点，对照资源请求和 WebSocket 连接计数，另一端口仍应拦截。重启与企业证书链另验                                                                                         |
| 标签布局                 | 参照 [Orca 多窗口用例](../e2e/golden-journeys/multi-window/multi-window-tab-restore-assertions.ts)，用布局命令布置标签并等界面读回                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 刷新后核对标签、顺序和所属窗口。临时写入的标签可能被刷新覆盖                                                                                                                              |
| 应用重启                 | [withRestart](support/restart.ts) 复用 [Orca 重启会话](../e2e/desktop/electron-fixtures/orca-restart.ts)。同一隔离配置正常退出一次，换页重建 evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 核对退出码、新旧 PID、退出后同步读取的文件和重开界面。强退恢复另验                                                                                                                        |
| 本机多实例配对、重连     | 参考 [Orca 重连](../layout-owner-e2e/layout-compat-serve-restart-keeps-at-at-terminals.spec.ts)和[本仓服务端](../e2e/app-fixtures/headless-paired-runtime-host.ts)。两端分用临时配置。`--serve-pairing-address` 只设配对地址，普通 serve [默认监听所有网卡](../../src/main/startup/serve-launch/serve-pinned-bind-host.ts)。两端都有桌面时用[隔离双端](support/read-only-pair.ts)，按需[授予完全访问](support/full-desktop-pair.ts)，[按主机选主树](support/paired-worktree.ts)。无界面宿主按[配对选仓](cases/workspaces/copy-paired.spec.ts)设置 `loopbackOnly` 和客户端桌面网络规则，用[进程及端口核对](support/loopback.ts)检查两端的实际监听。无法保证隔离时停止。配对链接、令牌不进报告 | 用 `pinnedServePort: true`，保留原客户端，`restartServeProcess()` 后对照主机工作树、终端列表与客户端输入回显。在 finally 中依次释放客户端与主机，查残留进程、端口与目录。双机、群权限另验 |
| Git 连续冲突             | 借用 [Orca 临时仓构造](../../src/main/git/source-control/mutations/rebase-real-git.test-fixture.ts)和[冲突判据](../../src/main/git/source-control/mutations/continue-rebase-real-git.test.ts)。先排除继承的 `GIT_DIR`、`GIT_WORK_TREE`、`GIT_INDEX_FILE` 等重定向。调用方负责回收临时目录                                                                                                                                                                                                                                                                                                                                                                                                    | 在临时仓变基，逐次查 `git diff --name-only --diff-filter=U` 和最终提交。夹具只造分叉，界面继续、过期重试、取消均须实际操作                                                                |
| 任务来源与多仓筛选       | 单端用[双项目任务](support/task-sources.ts)隔离仓库和服务响应。Windows 双端用[离线命令](support/local-desktop.ts)核对命令解析和账号隔离。按[多仓用例](cases/tasks/folder-members.spec.ts)让成员只登记在父目录下                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 先核对项目、来源和议题或 PR，再查新请求和对应列表。同号议题用不同标题区分。真实服务另验                                                                                                   |
| 模拟账号和服务失败       | [Orca 账号夹具](../e2e/layout/rail-page-workbench-fixture.ts)提供回环 API 和失败响应。[开发登录](../../src/main/orca-profiles/cloud-auth/profile-cloud-auth-config.ts)在 Workbench、生产环境或打包版禁用，不能直接当 Monica 登录前置                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 对照请求数、错误和恢复后的数据，结束关闭服务。真实身份、授权和跨账号隔离另验                                                                                                              |

本机 HTML 跨目录资源用例要用普通的本机临时目录。若为节省系统盘空间另设 `TEMP` 和 `TMP`，避开 `.bw` 等隐藏目录，浏览器会按安全规则拒绝加载其中的跨目录资源。

配对时，先用 [Orca 的启动检查](../e2e/desktop/renderer-probes/store.ts) 等首轮工作树刷新完成，再登记临时项目。只有需要真实绘制的访客用例标 `@headful`。用 Windows 启动器提供的隔离桌面，窗口不抢焦点。先确认访客页面可见再验悬停，不靠延长等待或强制点击。

临时仓库由公共 setup / teardown 回收。自建桌面夹具须显式依赖 `registerPostElectronShutdownCleanup`，确保应用退出后再清理项目，异常路径也须回收。清单只允许已登记的本机环境。新环境同时核对清单、启动器筛选和退出清理。远端须独立显式选择、预检配对和权限，不进入默认批次。禁止连接个人会话。两实例只证明本机链路，双机需两台获授权设备。
