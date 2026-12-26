# Monica 工作台真机测试

> 给编写、执行和审阅同步前后对照的同事与 agent。这里只维护本目录的入口、证据和扩展约定，脚本或报告结构变化时同步更新。判据查[行为矩阵](../../ref/orca-customizations/behaviors.js)，测试分类和交付要求查[开发规范](../../docs/development.md)。

先覆盖 Monica 修改的社区行为，再覆盖独立新增模块。未改动的 Orca 能力只作必要前置。这里复用已有判据做专项验证，保留原有评测入口，不重复登记 CI 验收。按用户操作的业务域分目录，同域按行为拆文件。环境写在用例里，避免为每种机器组合复制脚本。

## 从仓根运行

使用仓库的 Node、pnpm、Git 和已安装的 Electron 依赖。Windows 另需 Python 3，启动器只用标准库。先按仓库要求准备依赖，发现用例不会启动桌面应用。

```powershell
node .claude/skills/workbench-start/scripts/run-bw-verification.mjs prepare --root . --assistant codex
node tests/monica-e2e/inventory.mjs
python tests/monica-e2e/run-windows.py M039-01
```

Windows 入口先校验清单。传入单例编号、行为编号（如 M039）或业务域（如 workspaces）可筛选复跑。一次可传多个筛选项，如 `python tests/monica-e2e/run-windows.py M096 M099-01 M099-03`。按清单顺序去重串行执行，任一项无匹配则整批停止。省略参数运行全部本地用例。Windows 入口新建隐藏桌面并等待仓库验证程序退出，创建失败即停止。其他平台须先具备隔离图形环境，再运行 `node .claude/skills/workbench-start/scripts/run-bw-verification.mjs --root . --config tests/monica-e2e/playwright.config.ts --grep "M039-01 · "`。不要连接个人窗口或复用个人资料。

清单从 Playwright 实际发现结果生成，覆盖写入 `.bw/runtime/verification/monica-e2e/inventory.json`。清单只说明有哪些脚本。按编号或业务域筛选复跑，正式结果以对应运行目录为准。

## 如何看结果

按终端「中文报告」路径打开 `.bw/runtime/verification/monica-e2e/<运行时间戳>/review.html`。首屏列出用例结果，按编号搜索或按结果、模块、改动类型、修改点、环境筛选。结果筛选常驻，其他属性只有一种取值且覆盖全部用例时隐藏。展开用例查看场景和证据。右上角可打开同目录的全量产品行为矩阵 `matrix.html`，由运行时的 W 和仓内模板生成，可单独离线打开。默认显示最后一步，点步骤对照前提、预期、实测。通过的用例内嵌完整窗口，支持原始尺寸与局部细节。失败现场仅随本机原生报告保存。同目录的 `playwright-report/index.html` 供定位失败步骤，`results.json` 供机器读取，`results/` 保留 PNG。日志和原生报告可能含本机路径，仅本地使用。分享前逐图检查脱敏。

先看进程退出码与整轮状态，再查单例。启动、数据或定位失败记为受阻，定位稳定后可复现的实测差异记录为产品偏差，没跑到的判据记未验。保留首轮目录，复跑使用同样的前置和筛选条件，对照两个版本。单例通过只证明该判据。

## 用修改点查用例

在 [行为矩阵](../../ref/orca-customizations/behaviors.js) 查用户操作、来源和判据。用例只引用同一行为下已核实的修改点。若该行为还在待梳理列表，先核实原始提交、当前实现和用户预期，在矩阵登记修改点后再关联。

例如卡片悬停时同时看到固定、休眠和删除，用 `...pointNotes('M039', ['pin', 'sleep', 'delete'])` 关联三项。报告只计这条用例一次。入口可见仅能证明显示条件，实际删除要另查执行删除的断言。按清单的 points 与用例范围逐项核对，移除本地实现前确认尚未验证的条件。

新增、移除、改号或调整引用后，运行 `node tests/monica-e2e/inventory.mjs --write`，一起提交[用例索引](../../ref/orca-customizations/case-index.js)。该文件只从 Playwright 发现结果生成修改点到用例编号的映射。普通发现命令默认检查索引是否与用例一致，若有差异先查清原因再生成。发现用例和运行通过分别记录。

## 如何加一条

1. 在矩阵找到对应修改点，查重后在 `cases/<业务域>/<行为>.spec.ts` 使用稳定的「编号-序号 · 用户结果」。在 annotation 中展开 `pointNotes(行为编号, 修改点键列表)`，模块、改动类型、改动依据和判据由矩阵带出。用例写场景、环境、前提和范围，说明用户操作、可见结果与本例排除的条件。每一步写中文操作和可观察预期。独立失败的判据单独成例。
2. 从 `support/evidence.ts` 引入 test 与 evidence。按 `support/card.ts` 封装领域操作。复用 Orca 的 workbenchPage 与 seededRepoPath。只在布置数据时改状态，受测动作走真实控件，关键结果同时从 UI 和独立数据源读回。临时仓库由公共 setup / teardown 回收，新增共享状态须自行恢复。
3. 每个关键状态调用 proof.check，传入操作、预期、局部定位器与返回实测文字的断言函数。动作名在场景内唯一且可作文件名。一个场景共用一个 CDP 会话，finally 释放。失败现场由公共钩子捕获。报告展示逻辑在 `reporters/review.ts` 和同名 CSS、JS 维护。
4. `playwright.config.ts` 串行、无自动重试。提交前检查发现列表、真机复跑、失败原因与截图可读性。耗时随机器和构建缓存变化。

## 有前置条件的场景

机器预装工具和依赖。用例声明所需条件，实际数据每次运行时创建。公共配置指向 `../e2e/` 的准备和清理脚本，应用夹具启动隔离的 Electron。查看 `support/card.ts` 的工作树准备、`support/sleep.ts` 的终端检查和 `support/project-links.ts` 的临时双项目创建与回收。不要在用例中写个人项目路径、账号或固定会话 ID。

- 本机工作树、终端和双项目可在隔离环境内自动构造。双工作树终端复用临时仓库和应用自带终端。先核对两棵树绑定不同且同时存活的会话，再操作目标树。结束后核对目标会话消失、另一棵树仍绑定原会话，并读回界面与 Git。应用和终端随隔离夹具退出。项目数据用临时目录，切换前后同时核对界面和磁盘。重新打开面板、重启应用与跨机操作分别记录。
- 清单拒绝未登记的环境。引入远端前先增加独立的显式选择、配对及权限预检、退出清理和失败证据，不能直接放入默认执行。两实例联调只证明本机链路，双机验收需要两台获授权的机器。
- 改动 PR 先按行为编号查清单，已有例覆盖则原样复跑，缺少判据时增补最小场景。在验证评论写明命令、版本、观察值和未验项。正式验收与旅程继续沿用仓内登记。
