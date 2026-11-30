# Windows 本机起 dev:命令与卡点

> **读者与时机**:给在内网 Windows 本机(git-bash / PowerShell)为本仓起 Workbench dev 壳的模型与开发者;起壳前、壳起不来、CDP 连不上或冷 worktree 准备依赖时读取。跨平台官方命令与产品行为归 [SYNC](../../src/renderer/src/workbench/SYNC.md),验证判据与证据规则归[开发规范](../development.md)与[验证执行参考](../../.claude/skills/workbench-start/references/verification.md);本篇只记录本机实际可用的启动方法与已证实的卡点对策,不写产品行为,不记单次会话流水。
>
> **来源与局限**:内容为 2026-10-28 至 2026-11-30 本机多个开发会话的实测记录(内网代理环境;pnpm shim 11.18.0,`packageManager` 钉 pnpm@12.18.0;46 个 worktree 现场探测)。启动链以目标树 `package.json` 的 `dev:workbench` 定义为正本,别硬记本篇路径;环境或脚本布局变化时按实况重新观察并更新本篇。

## 30 秒结论:最快路径

适用:热树(node_modules 完整、含 `node_modules/electron/dist`)、新世代脚本(2026-11-27 #785 合入后)。在目标 worktree 根目录:

```bash
# 先做下节的启动前检查。跳过 pnpm 与 ensure-native-runtime,按序直跑其余四步:
node config/scripts/workspace-package-build/build-workspace-packages.mjs
node config/scripts/cli-build/build-cli.mjs --dev-emit
node config/scripts/cli-build/verify-cli-bin.mjs --fix-executable --fix-package-json
node config/scripts/development/launch/run-electron-vite-dev.mjs --workbench
```

硬规则(每条对应一类已实际发生的卡点,详见[卡点对照表](#卡点对照表为什么有的秒起有的纠结很久)):

- **仓内不用任何 pnpm 命令**:本机 pnpm 在仓内目录拒绝执行(`pnpm run/install/exec` 全挡),官方入口 `pnpm run dev:workbench` 走不通。
- **不 export `REMOTE_DEBUGGING_PORT`**:不指定时启动脚本自动探测空闲端口;手动指定的端口不做可用性检查,撞上僵尸套接字 CDP 就永不可达。SYNC「日常调试」里 `REMOTE_DEBUGGING_PORT=9337` 的示例在本机不适用(9337 已实测僵尸化)。
- **最后一步后台裸跑**:输出不接 `| head` 等管道(读端关闭会把整壳杀死);agent 后台任务 timeout 给到上限(7200000ms),默认 30 分钟到点会杀掉整棵 electron 树。
- **要给人看窗口就不带 `ORCA_BACKGROUND_LAUNCH=1`**:该变量让窗口离屏,仅纯自动化探查使用。
- **并行多壳必须显式独立 profile**:所有 Workbench dev 壳默认共享 `%APPDATA%\workbench-dev`,Electron 单实例锁全机互斥,同时只能起一个;并行时每壳 `export ORCA_DEV_USER_DATA_PATH=<独立目录>`(如 `%APPDATA%\workbench-dev-<用途>`)。

第 1 步在热树因 dist stamp 新鲜而自动跳过;若它报 pnpm 拒跑,见对照表「第 1 步 build-workspace-packages」行。

就绪判据(「进程已启动」不算数):

- 新世代:stdout 出现 `ORCA_DEV_INSTANCE {json}` 行(同内容写入 `out/dev-instance.json`),含 cdpPort、rendererPort、userData、runnerPid;旧世代以 stderr 的 `[orca-dev] Remote debugging on http://127.0.0.1:<port>` 行为准。
- `curl --noproxy '*' -s http://127.0.0.1:<cdpPort>/json/version` 返回 JSON(代理拦 loopback,不加 `--noproxy '*'` 会静默空响应)。
- 可见窗口:CDP 连页面读 `document.visibilityState === 'visible'`;窗口标题为 `Workbench: <branch>`;页面 `document.title` 是 Monica 属既有产品名,不代表 env 未生效。
- 验证场景再核对窗口加载的源码 HEAD 是本树(见验证执行参考)。

## 启动前检查(1 分钟)

1. **stale 锁**:看 `%APPDATA%\workbench-dev\orcad.lock*`。存在 `orcad.lock` 而没有对应活壳(上一个壳被 TaskStop / 后台时限杀掉)时,改名 `orcad.lock.stale-<时分秒>` 再启动;否则新壳卡在 `[single-instance] Another process is reclaiming the stale orcad instance lock` 重试循环,日志行数不再增长、DevTools 永不出现。
2. **僵尸端口**:`netstat -ano | grep 933` 有 LISTENING 但 `tasklist //FI "PID eq <pid>"` 查无该 PID → 死进程残留句柄占着端口(2026-11-30 实测 9337 即此状态)。别复用;自动选口会绕开。
3. **残留进程**:`Get-Process electron`、`Get-CimInstance Win32_Process` 按命令行确认归属;只清理本会话/本树的残留,别的会话的壳不代杀;用户自用的安装版 `%LOCALAPPDATA%\Programs\Workbench\Workbench.exe`(ws-transport 6768)不要动;以 Monica 品牌安装的机器目录可能不同,按实况核对。

## 树就绪度:先判冷热与脚本世代

```bash
git -C <树> rev-parse --short HEAD:pnpm-lock.yaml   # lockfile 指纹;跨树一致才可整份复用 node_modules
ls <树>/node_modules | wc -l                         # 不存在或为空 = 冷树
ls <树>/node_modules/electron/dist/electron.exe      # 缺 = 需补 electron 运行时
grep -o '"dev:workbench": "[^"]*"' <树>/package.json # 判脚本世代;别硬记路径
```

2026-11-30 实测:46 个 worktree 中 23 个没有 node_modules;lockfile 指纹分三代,跨代依赖不可混用。

**脚本世代**(现行两代并存;另有最老的 POSIX env 前缀世代,已于 2026-10-23 替换,见卡点对照表「脚本找不到」行):

| 世代                     | `dev:workbench` 定义                                                                            | 启动脚本                                                      | 端口与实例记录                                                            |
| ------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 新(#785,2026-11-27 合入) | 五步 node 链                                                                                    | `config/scripts/development/launch/run-electron-vite-dev.mjs` | 自动选 CDP(9333 起)与 renderer(15200 起)端口,写 `out/dev-instance.json`   |
| 旧                       | `pnpm run ensure:electron-runtime && node config/scripts/run-electron-vite-dev.mjs --workbench` | `config/scripts/run-electron-vite-dev.mjs`                    | CDP 口同样自动选(内联实现,同 9333 基、扫 64);无 renderer 选口、无实例记录 |

两代启动脚本都认 `--workbench` 并自设 `WORKBENCH_SHELL` / `VITE_WORKBENCH_SHELL` / `ORCA_PRODUCT_NAME`,无需手动导出。旧树同样跳过 ensure 步骤(即 `ensure-native-runtime.mjs`,本机必失败,见对照表)直跑其启动脚本。两代都会在 stderr 打 `[orca-dev] Remote debugging on http://127.0.0.1:<port>` 行,旧树端口以它为准;显式 `REMOTE_DEBUGGING_PORT` 在旧世代同样不做可用性探测。

**冷树依赖获取**(pnpm 不可用时,按 lockfile 指纹一致优先):

1. **从兄弟树拷 node_modules**(本机通行做法):
   - 源树判据:`git -C <源树> rev-parse HEAD:pnpm-lock.yaml` 与本树一致。
   - git-bash `cp -a` 会解引用 pnpm store 软链:源树 node_modules 表观约 2.3MB,拷完约 2GB 真实副本,先确认 C 盘余量。本机 pnpm v12 是 store-links 布局,真实路径沿 `readlink node_modules/<pkg>` 找,没有旧 `.pnpm/` 目录,用旧 glob 探测会误报缺失。
   - 拷完**必须修 workspace 包链接**:`@orca/process-host`、`@orca/windows-notifications/registry/security` 在源树里软链到源树自己的 `src/packages/`、`native/`,解引用后成了别人家的代码副本。`rm -rf node_modules/@orca/<名>` 后用 `cmd //c mklink //J` 重链到本树真实源:`@orca/windows-*` 链 `<本树>\native\<名>`,`@orca/process-host` 链 `<本树>\src\packages\process-host`(mklink 用反斜杠路径;bash `[ -d ]` 判断用正斜杠)。先用 `find <源树>/node_modules -maxdepth 2 -type l -printf "%p -> %l\n" | grep -v pnpm/store` 扫出全部指向外部的软链,别漏。rm -rf 后紧跟 mklink 报「当文件已存在时无法创建该文件」是 Windows 删除挂起态,单条重试即成功。
   - addon 产物:`@orca/windows-*` 指回本树后若报 `Cannot find module './build/Release/orca_windows_*.node'` + 日志 `addon unavailable`(壳能起、功能降级),从源树拷 `native/<pkg>/build`(两边源码一致且 electron 同版本时 ABI 匹配);`native/<pkg>/bin/` 不要拷。gitignore 按包不同:windows-registry 的 `build/`、`bin/` 被忽略,windows-notifications/security 的均未被忽略——拷入 build 产物后核对 git status,提交前排除。修好判据:启动日志 `grep -c "addon unavailable"` 为 0。
   - 旧式「把主仓 node_modules junction 进工作树」已废弃:junction 内 vitest/TS 解析到主仓路径,typecheck/vitest 报 TS2307 遍地。
2. **electron dist 缺失**:能下载时 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ node node_modules/electron/install.js`;否则从 electron **同版本**兄弟树拷 `dist/` + `path.txt`(跨版本别拷)。
3. **`pnpm install --ignore-scripts --frozen-lockfile`**(约 30 秒):仅当仓内 pnpm 恢复可用;本机 pnpm 会向 `pnpm-lock.yaml` 注入 `@pnpm/exe` 条目,提交前 `git checkout -- pnpm-lock.yaml` 还原。

## 卡点对照表:为什么有的秒起、有的纠结很久

「秒起」的会话 = 热树 + 新世代脚本 + 绕过 pnpm + 自动选口 + profile 无锁冲突。「纠结很久」的会话踩中下表一条或多条:

| 症状                                                                                                                       | 根因                                                                                                                                                                                        | 对策                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm run/install/exec` 报 `Refusing to run pnpm@12.18.0: its npm registry signature could not be verified … fetch failed` | `package.json#packageManager` 钉 12.18.0,本机只有 npm shim pnpm 11.18.0;切版本需向 registry 验签下载,代理不可达。仓外目录 pnpm 正常                                                         | 仓内全面绕开 pnpm:启动链 node 直跑;工具用 `<有依赖树>/node_modules/.bin/`(vitest、oxlint、oxfmt、lint-staged、electron-builder)                                                                                                                                                                                                                                                                                         |
| commit 被 husky 挡住                                                                                                       | pre-commit 是 `pnpm exec lint-staged`                                                                                                                                                       | 手动跑同一配置(md/json/yml 只有 `oxfmt --write`;js/ts 见 package.json lint-staged 段)后 `git commit --no-verify`,commit 正文留痕                                                                                                                                                                                                                                                                                        |
| 第 1 步 build-workspace-packages 报 pnpm 拒跑                                                                              | `@orca/process-host` 的 dist stamp(`src/packages/process-host/node_modules/.cache/orca-dist-stamp.json`)不新鲜时会 spawn `pnpm --filter … build`                                            | 主捆绑将 process-host 外部化、运行时加载其 dist,但 dev 启动时 `process-host-dev-rebuild` 插件会在 buildStart 自动跑 `tsx --conditions=orca-source scripts/build-dist.mjs` 重建(首次必跑),可尝试跳过第 1 步直接从第 3 步起(该短路本机未实测);确需预置 dist 时从内容一致的源树拷 `src/packages/process-host` 的 `dist` 与 `node_modules`(含 stamp),或在其目录手动跑 `tsx --conditions=orca-source scripts/build-dist.mjs` |
| 窗口永不出现,日志停在 `reclaiming the stale orcad instance lock`                                                           | 上一壳被强杀,`%APPDATA%\workbench-dev` 留 stale `orcad.lock`                                                                                                                                | 锁文件改名后重启(见启动前检查)                                                                                                                                                                                                                                                                                                                                                                                          |
| 第二个并行会话起壳冲突或被抢焦点                                                                                           | 所有 Workbench 树共享 `workbench-dev` profile:启动脚本在 Workbench 模式先行 `ORCA_DEV_USER_DATA_PATH ??=`,短路了 per-worktree profile 隔离;Electron 单实例锁全机互斥                        | 每壳显式 `export ORCA_DEV_USER_DATA_PATH=<独立目录>`,或串行使用                                                                                                                                                                                                                                                                                                                                                         |
| CDP 端口 LISTENING 但 curl 永不响应                                                                                        | 死 PID 僵尸套接字;显式 `REMOTE_DEBUGGING_PORT` 不做可用性探测                                                                                                                               | 不指定端口,从 `out/dev-instance.json` 读实际端口;僵尸端口绕开                                                                                                                                                                                                                                                                                                                                                           |
| 启动链第 2 步卡死或报 MSBuild FTK1011                                                                                      | `ensure-native-runtime` 检测 node-pty patched 产物缺失触发 rebuild,windows-process-tree 长路径炸;本机必失败                                                                                 | 跳过该步:node-pty 回落 prebuilds(仅 PTY job 降级)、windows-registry 可选加载,壳正常起                                                                                                                                                                                                                                                                                                                                   |
| `build-cli` 报 Bun 1.4.4 missing                                                                                           | `--ignore-scripts` 安装使 `node_modules/bun/bin/bun.exe` 为 450 字节 stub;**仅不带 `--dev-emit` 的完整 build:cli / typecheck / 打包路径触发**——dev 链第 3 步带 `--dev-emit` 走 tsc,不碰 bun | 把 `@oven/windows-x64-bin@1.4.4` 的真 bun.exe/bunx.exe 铺进 pnpm store 的 bun/bin/(store 共享,一次修复全树受益);`ORCA_CLI_BUILD_COMPILER=tsrs` 在 Windows 不可用                                                                                                                                                                                                                                                        |
| 脚本找不到,或报「不是内部或外部命令」                                                                                      | 三代布局差异;最老世代脚本用 POSIX env 前缀,pnpm script-shell=cmd.exe 必炸                                                                                                                   | 先读目标树 `package.json` 的 `dev:workbench`,按其定义逐 node 步骤直跑                                                                                                                                                                                                                                                                                                                                                   |
| 壳起一阵就死                                                                                                               | 后台任务默认 30 分钟超时杀整棵 electron 树;或输出接管道被读端关闭杀死                                                                                                                       | 后台 timeout 给 7200000;裸跑、输出重定向文件再读                                                                                                                                                                                                                                                                                                                                                                        |
| 起了壳但用户看不到窗口                                                                                                     | `ORCA_BACKGROUND_LAUNCH=1`(日志有 `Background launch: window stays off screen`)                                                                                                             | 需要可见时去掉该变量;判别见就绪判据                                                                                                                                                                                                                                                                                                                                                                                     |
| curl / Playwright 连不上 127.0.0.1 的 CDP                                                                                  | 代理拦 loopback:curl 静默空响应,`connectOverCDP('http://…')` 504                                                                                                                            | curl 加 `--noproxy '*'`;Playwright 先 curl 取 `webSocketDebuggerUrl` 再 `connectOverCDP('ws://127.0.0.1:<port>/devtools/browser/<id>')`                                                                                                                                                                                                                                                                                 |
| 改 `src/main/**` 不生效                                                                                                    | 本机 dev 壳主进程 watcher 失效,不热重建(touch 亦无效)                                                                                                                                       | 杀任务后原命令重启(增量构建约 10 秒);判据:`grep <新标记> out/main/index.js` 非 0                                                                                                                                                                                                                                                                                                                                        |
| vitest 全量挂死                                                                                                            | 本机并行跑 vitest 会 OOM 挂死                                                                                                                                                               | 手动全量加 `--no-file-parallelism`;挂死后按命令行揪出残留 vitest 进程杀掉,否则临时目录句柄被占、EBUSY 抖动加剧                                                                                                                                                                                                                                                                                                          |

## 清理与收尾

1. 定位:netstat 端口→PID;`Get-CimInstance Win32_Process` 查命令行,确认是本树开发壳。
2. 杀树:`taskkill //PID <pid> //T //F`(git-bash 双斜杠)。
3. 复查:`Get-Process electron` 无本树残留、端口释放;`workbench-dev` 若遗留 `orcad.lock` 一并改名。
4. 交付前:`pnpm-lock.yaml` 被注入 `@pnpm/exe` 时 `git checkout -- pnpm-lock.yaml` 还原。
