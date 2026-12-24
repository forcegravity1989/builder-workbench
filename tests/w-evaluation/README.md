# Monica W 行为专项复跑

> 给编写、执行和审阅同步前后对照的同事与 agent。这里只维护本目录的入口、证据和扩展约定，脚本或报告结构变化时同步更新。判据查[行为矩阵](../../ref/orca-customizations/behaviors.js)，测试分类和交付要求查[开发规范](../../docs/development.md)。

先覆盖 Monica 修改的社区行为，再覆盖独立新增模块。未改动的 Orca 能力只作必要前置。这里复用已有判据做专项验证，保留原有评测入口，不重复登记 CI 验收。当前只有 M039-01，覆盖默认卡片的分支开关与标题唯一性。

## 从仓根运行

使用仓库的 Node、pnpm、Git 和已安装的 Electron 依赖。Windows 另需 Python 3，启动器只用标准库。先按仓库要求准备依赖，发现用例不会启动桌面应用。

```powershell
node .claude/skills/workbench-start/scripts/run-bw-verification.mjs prepare --root . --assistant codex
pnpm exec playwright test --config tests/w-evaluation/playwright.config.ts --list
python tests/w-evaluation/run-windows.py M039-01
```

省略最后的筛选词可跑本目录全部用例。Windows 入口新建隐藏桌面并等待仓库验证程序退出，创建失败即停止。其他平台须先具备隔离图形环境，再运行 `node .claude/skills/workbench-start/scripts/run-bw-verification.mjs --root . --config tests/w-evaluation/playwright.config.ts --grep M039-01`。不要连接个人窗口或复用个人资料。

## 如何看结果

按终端「中文报告」路径打开 `.bw/runtime/verification/w-evaluation/<运行时间戳>/review.html`。逐步对照预期、实测和局部图，完整窗口和失败现场仅随本机原生报告保存。同目录的 `playwright-report/index.html` 供定位失败步骤，`results.json` 供机器读取，`results/` 保留 PNG。日志和原生报告可能含本机路径，仅本地使用。分享前逐图检查脱敏。

先看进程退出码与整轮状态，再查单例。启动、数据或定位失败记为受阻，定位稳定后可复现的实测差异记录为产品偏差，没跑到的判据记未验。保留首轮目录，复跑使用同样的前置和筛选条件，对照两个版本。单例通过只证明该判据。

## 如何加一条

1. 在矩阵中找到行为编号，查重后在 `cases/<编号>.spec.ts` 使用稳定的「编号-序号 · 用户结果」。用中文写前提、范围、操作和可观察预期。独立失败的判据单独成例。
2. 从 `support/evidence.ts` 引入 test 与 evidence。按 `support/card.ts` 封装领域操作。复用 Orca 的 workbenchPage 与 seededRepoPath。只在布置数据时改状态，受测动作走真实控件，关键结果同时从 UI 和独立数据源读回。临时仓库由公共 setup / teardown 回收，新增共享状态须自行恢复。
3. 每个关键状态调用 proof.check，传入操作、预期、局部定位器与返回实测文字的断言函数。动作名在场景内唯一且可作文件名。一个场景共用一个 CDP 会话，finally 释放。失败现场由公共钩子捕获。报告展示逻辑只改 `support/report.ts`。
4. `playwright.config.ts` 串行、无自动重试。提交前检查发现列表、真机复跑、失败原因与截图可读性。耗时随机器和构建缓存变化。
