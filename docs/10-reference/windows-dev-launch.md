# Windows 本机起 dev:命令与卡点

> **读者与时机**:给在内网 Windows 本机(git-bash / PowerShell)为本仓起 Workbench dev 壳的模型与开发者;起壳前、壳起不来、CDP 连不上或冷 worktree 准备依赖时读取。跨平台官方命令与产品行为归 [SYNC](../../src/renderer/src/workbench/SYNC.md),**全新工作区首次 setup 的工具链前置也以 SYNC 的[「Windows 原生构建前置」](../../src/renderer/src/workbench/SYNC.md#windows-原生构建前置新工作区--首次-setup)为正本**;验证判据与证据规则归[开发规范](../development.md)与[验证执行参考](../../.claude/skills/workbench-start/references/verification.md)。本篇只记录本机实际可用的启动方法与已证实的卡点对策,不写产品行为,不记单次会话流水。
>
> **来源与局限**:内容为 2026-10-28 至 2026-11-30 本机多个开发会话的实测记录(内网代理环境;pnpm shim 11.18.0,`packageManager` 钉 pnpm@12.18.0;46 个 worktree 现场探测)。其中「30 秒结论」的冷树路径记录了 2026-11-30 独立 agent 在空依赖 worktree(基线 `3979242289`)借用同机供体成功起壳的条件——**该次成功依赖从供体树预置的 process-host `dist`**(冷树现场 dist 的 mtime 是供体的构建时间,非本次生成),不是插件自动重建的功劳;补法见「冷树依赖获取」。证据见[卡点对照表](#卡点对照表为什么有的秒起有的纠结很久)与各项判据标注。启动链以目标树 `package.json` 的 `dev:workbench` 定义为正本,别硬记本篇路径;环境或脚本布局变化时按实况重新观察并更新本篇。
>
> **两种场景别混**:本篇的绕行(尤其「不用 pnpm」)针对**本机 pnpm 已坏、且已存在可复用热树**的常态;**全新内网机器**没有供体树也没有 pnpm store,必须先由人完成[首次 bootstrap](#全新机器首次-bootstrap人工准备) 准备,否则本篇的冷树配方一条都走不通。

## 30 秒结论:最快路径

启动前用 `git status --short -- pnpm-lock.yaml` 核对锁文件。已有变更时,留存 `git diff -- pnpm-lock.yaml` 和 `git diff --cached -- pnpm-lock.yaml` 的读数,供收尾比对。

仓内 pnpm 可用时,优先按 SYNC 的常规入口启动。遇到下文记录的验签故障,且已有可复用依赖时,在目标 worktree 根目录按下列步骤启动:

```bash
node config/scripts/workspace-package-build/build-workspace-packages.mjs   # 第1步:热树 stamp 新鲜则自动跳过
node config/scripts/cli-build/build-cli.mjs --dev-emit                      # 第3步
node config/scripts/cli-build/verify-cli-bin.mjs --fix-executable --fix-package-json  # 第4步
node config/scripts/development/launch/run-electron-vite-dev.mjs --workbench  # 第5步:起壳
```

- **热树**(node_modules 完整、含 `node_modules/electron/dist`):四步全跑,第 1 步因 dist stamp 新鲜自动跳过,增量约 10 秒。
- **冷树**(刚拷完依赖):第 1 步必然失败(stamp 绑定树路径,见对照表),**先按「冷树依赖获取」预置 `src/packages/process-host/dist`,再从第 3 步起**——2026-11-30 冷树用供体 `dist` 起壳成功。原因:第 3 步 `build-cli.mjs` 顶层 `import '@orca/process-host'`,默认导出解析到 `./dist/run-process.js`,**dist 缺失则第 3 步直接 ERR_MODULE_NOT_FOUND**(第 4/5 步不 import 它)。

硬规则(每条对应一类已实际发生的卡点,详见[卡点对照表](#卡点对照表为什么有的秒起有的纠结很久)):

- **遇到文中验签故障时,起壳绕开 pnpm**:该次现场的 `pnpm run/install/exec` 均被拒绝。先按本文复用已准备好的依赖,全新机器按首次 bootstrap 准备。
- **不 export `REMOTE_DEBUGGING_PORT`**:不指定时启动脚本自动探测空闲端口;手动指定的端口不做可用性检查,撞上僵尸套接字 CDP 就永不可达。SYNC「日常调试」里 `REMOTE_DEBUGGING_PORT=9337` 的示例在本机不适用(9337 曾长期僵尸化)。
- **最后一步后台裸跑**:输出不接 `| head` 等管道(读端关闭会把整壳杀死);agent 后台任务 timeout 给到上限(7200000ms),默认 30 分钟到点会杀掉整棵 electron 树。
- **要给人看窗口就不带 `ORCA_BACKGROUND_LAUNCH=1`**:该变量让窗口离屏,仅纯自动化探查使用。
- **并行多壳必须显式独立 profile**:所有 Workbench dev 壳默认共享 `%APPDATA%\workbench-dev`,Electron 单实例锁全机互斥,同时只能起一个;并行时每壳 `export ORCA_DEV_USER_DATA_PATH=<独立目录>`(如 `%APPDATA%\workbench-dev-<用途>`)。

就绪判据(「进程已启动」不算数):

- **实例记录**(最可靠):新世代 stdout 出现 `ORCA_DEV_INSTANCE {json}` 行(同内容写入 `out/dev-instance.json`),含 cdpPort、rendererPort、userData、runnerPid;旧世代以 stderr 的 `[orca-dev] Remote debugging on http://127.0.0.1:<port>` 行为准。
- **CDP 可达**:`curl --noproxy '*' -s http://127.0.0.1:<cdpPort>/json/version` 返回 JSON(含 `Electron/<版本>`)。代理拦 loopback,不加 `--noproxy '*'` 会静默空响应。
- **窗口可见**:CDP 连页面读 `document.visibilityState === 'visible'`。若为 `hidden` 而日志**没有** `Background launch` 行,先查窗口是否被最小化(`IsIconic=True`/`showCmd=2`):`Page.bringToFront` 救不回最小化窗,需 PowerShell `ShowWindowAsync(hWnd, SW_RESTORE)` 恢复后再判(2026-11-30 冷树实测遇到过,最小化原因未确认)。
- **别用窗口标题判归属**:Workbench 产品的窗口标题由主进程**硬编码**为 `MONICA_DISPLAY_NAME`(`src/main/startup/main-window/main-window-controller.ts:154-155`),实测原生标题、CDP target title、`document.title` 三处均为 `Monica`,冷树源码里根本不存在 `Workbench: ` 字符串。`ORCA_DEV_DOCK_TITLE` → `identity.name` 只用于**非 Workbench 产品**的窗口标题(`main-window-controller.ts:154-156` 的三元分支)与 macOS Dock 侧(`prepare-mac-dev-electron-app.mjs:100` 直接读该 env);`app.setName` 吃的是 `identity.appName`(dev 下为 `Orca Dev`),与标题无关。判壳归属用 `dev-instance.json` 的 `repoRoot` + electron 主进程命令行路径。
- 验证场景再核对窗口加载的源码 HEAD 是本树(见验证执行参考)。

## 启动前检查(1 分钟)

1. **实例锁**:检查本次 profile(默认 `%APPDATA%\workbench-dev`)的 `orcad.lock*`。关闭本次占用该 profile 的壳后重试,让 Orca 尝试自动回收陈旧锁。如果仍报告 `Another process is reclaiming the stale orcad instance lock`,按报错中的锁路径核对锁记录的持有者 PID 和身份,并检查对应 `orcad.lock.recovery-*/owner` 中的回收进程记录。只有确认持有者(含独立 daemon)和回收者都已退出,且该 profile 没有并发启动时,才可备份并改名 `orcad.lock` 后重试。归属无法确认时,保留原锁并核实占用方,或为本次启动另用独立 profile。
2. **僵尸端口**:`netstat -ano | grep 933` 有 LISTENING 但 `tasklist //FI "PID eq <pid>"` 查无该 PID → 死进程残留句柄占着端口。别复用;自动选口会绕开。
3. **残留进程**:`Get-Process electron`、`Get-CimInstance Win32_Process` 按命令行确认归属;只清理本会话/本树的残留,别的会话的壳不代杀;用户自用的安装版 `%LOCALAPPDATA%\Programs\Workbench\Workbench.exe`(ws-transport 6768)不要动——注意 `%LOCALAPPDATA%` 可能被重定向到 D 盘,且以 Monica 品牌安装时目录名可能不同,按实况核对。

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

**冷树依赖获取**(pnpm 不可用时)。**前提:本机已存在同 lockfile 指纹的热树可当供体**——全新机器不成立,先读[首次 bootstrap](#全新机器首次-bootstrap人工准备)。

1. **从兄弟树拷 node_modules**(本机通行做法):
   - 源树判据:`git -C <源树> rev-parse HEAD:pnpm-lock.yaml` 与本树一致。
   - **先判供体是哪种布局,别假设**(Windows 上 `find -type l` 检不出 junction,要用 `cmd //c dir /AL /S <源树>\node_modules`):
     - **链接树**(pnpm store-links,`dir /AL` 有输出):表观只有几 MB,`cp -a` 会解引用成约 2GB 真实副本;真实路径沿 store 找,没有旧 `.pnpm/` 内容(`.pnpm/` 可能只剩空壳),用旧 glob 探测会误报缺失。
     - **真实副本树**(`dir /AL` 无输出,例如本机主检出实测 1.9G):拷完仍是同量级,无放大。
     - 两种都要确认**拷贝目标所在盘**的余量(不必然是 C 盘;本机实测 1.9G/825 项、D 盘内 `cp -a` 约 1 分 22 秒)。
   - **重链前先救出 process-host 的 `dist`**(否则第 3 步必失败):下面的 `rm -rf node_modules/@orca/process-host` 会连带丢掉解引用拷贝里的供体 `dist`,而本树 `src/packages/process-host/dist` 属 gitignore、全新检出没有。重链前把兼容供体的 `src/packages/process-host/dist` 拷到本树同路径,供体的 `process-host` 源码应与本树一致(stamp 不必拷,跨树无效)。这条路径已完成同机起壳验证。若缺少兼容的 `dist`,等仓内 pnpm 可用后走目标树的正常构建链。
   - 拷完**必须修 workspace 包链接**:`@orca/process-host`、`@orca/windows-notifications/registry/security` 在供体里可能指向供体自己的 `src/packages/`、`native/`,拷过来就成了别人家的代码副本。`rm -rf node_modules/@orca/<名>` 后用 `cmd //c mklink //J` 重链到本树真实源:`@orca/windows-*` 链 `<本树>\native\<名>`,`@orca/process-host` 链 `<本树>\src\packages\process-host`(mklink 用反斜杠路径;bash `[ -d ]` 判断用正斜杠)。先用 `cmd //c dir /AL /S <源树>\node_modules` 列出全部 reparse point,别漏。rm -rf 后紧跟 mklink 报「当文件已存在时无法创建该文件」是 Windows 删除挂起态,单条重试即成功(2026-11-30 实测四个 junction 一次成功,未触发重试)。
   - **addon 产物按包取不同来源**(冷树 `native/*/build` 全缺;不补则日志报 `Cannot find module './build/Release/orca_windows_*.node'` + `addon unavailable`,壳能起但功能降级):
     - `windows-registry`:供体的 `native/windows-registry/build`;
     - `windows-notifications`、`windows-security`:供体的 **`node_modules/@orca/<pkg>/build`**(这两个包在供体 `native/` 下没有 build 目录)。
     - 统一拷进本树 `native/<pkg>/build`(mklink 后 `node_modules/@orca/<pkg>` 已指向本树 `native/<pkg>`)。两边源码一致且 electron 同版本时 ABI 匹配。`bin/` 不要拷。gitignore 按包不同:windows-registry 的 `build/`、`bin/` 被忽略,windows-notifications/security 的均未被忽略——拷入后核对 git status,提交前排除。修好判据:启动日志 `grep -c "addon unavailable"` 为 0。
   - 旧式「把主仓 node_modules junction 进工作树」已废弃:junction 内 vitest/TS 解析到主仓路径,typecheck/vitest 报 TS2307 遍地。
2. **electron dist 缺失**:`cp -a` 整份 node_modules 时已随拷解决(2026-11-30 实测)。单独补:能下载时 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ node node_modules/electron/install.js`;否则从 electron **同版本**兄弟树拷 `dist/` + `path.txt`(跨版本别拷)。
3. **`pnpm install --ignore-scripts --frozen-lockfile`**(约 30 秒):仅当仓内 pnpm 可用。本机观察到 pnpm 可能向锁文件注入 `@pnpm/exe`,先按「30 秒结论」开头记录文件状态。

## 全新机器首次 bootstrap(人工准备)

本篇所有「拷兄弟树」路径都依赖两项本机既存条件:**同指纹热树**和**已填充的 pnpm store**(本机 `%LOCALAPPDATA%\pnpm\store` 2026-11-30 实测约 2.9G)。全新内网机器两者皆无,由开发者按机器和网络条件准备以下各项。Windows 原生构建前置以 SYNC 同名章节为准:

| #   | 人工准备项                                                                                                                                     | 用途                                                                                                                                         | 本机实测状态(2026-11-30 佐证,**会漂移**,按实况核对)                                                |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 1   | Node 24(`package.json#engines`)                                                                                                                | 四步链全是 node 直跑                                                                                                                         | v24.18.0                                                                                           |
| 2   | VS 2022「生成工具」+「使用 C++ 的桌面开发」(MSVC v143 + Windows SDK),管理员安装                                                                | 编原生模块;只装 LLVM 会报 `missing any VC++ toolset`                                                                                         | VS 18(2026)BuildTools + MSVC 14.51.36231 已装,同样满足                                             |
| 3   | 按内网环境配置 pnpm registry                                                                                                                   | 公共 registry 不可达时,通过用户级 `~/.npmrc` 指向团队提供的内网镜像,按要求配置信任证书与代理。                                               | 本机使用内网镜像                                                                                   |
| 4   | node-gyp 头文件:`disturl=https://repo.huaweicloud.com/nodejs`(或用户级 `npm_config_disturl`),并确认 `~/.electron-gyp/<electron 版本>` 有头文件 | 直连 nodejs.org/electronjs.org 常被证书吊销检查拦                                                                                            | `~/.electron-gyp` 已有 origin/main 所需 43.8.10                                                    |
| 5   | 仓库落盘位置短且 ASCII                                                                                                                         | `.obj/.pdb` 受 MAX_PATH 260 限制,`LongPathsEnabled=1` 与 `subst` 短盘符均无效                                                                | 测试树特意建在 `D:\bwdt-doctest`                                                                   |
| 6   | 按需配置 `NODE_EXTRA_CA_CERTS`                                                                                                                 | 实例内的 Node TLS 请求需要额外信任内网 CA 时,在启动前让该变量指向团队提供的 PEM 证书文件。Windows 启动脚本可从用户环境补回已配置的有效路径。 | 本机实测未设置该变量。pnpm 的 registry TLS 配置作用于包管理器下载,实例内请求需按其实际证书链验证。 |
| 7   | **让 pnpm 能跑通一次 `pnpm install`**                                                                                                          | 这是唯一能在全新机器上产生 node_modules 与 pnpm store 的路径;本机 pnpm 因钉版验签不可达而拒跑                                                | 需人提供可达 registry / 离线包,或放行版本切换(`pmOnFail=ignore` 等,**本机未验证**)                 |
| 8   | bun 真二进制(`@oven/windows-x64-bin`)铺进 store                                                                                                | `--ignore-scripts` 装出的 `bun.exe` 是 450 字节 stub;**仅打包 / 完整 build:cli / typecheck 需要,dev 起壳走 `--dev-emit` 用 tsc,不需要**      | 本机 `node_modules/bun/bin/bun.exe` 已是 115MB 真二进制                                            |

**已知缺口(如实声明)**:若一台机器**既没有同指纹供体树、pnpm 又不可用**,本篇没有任何可行路径——必须先由人解决网络可达性或提供离线依赖包(含 node_modules、electron dist、原生模块产物),或先在可达渠道建出一棵热树再拷。冷树从零起壳的完整耗时与磁盘成本也以「有供体树」为前提。

## 卡点对照表:为什么有的秒起、有的纠结很久

「秒起」的会话 = 热树 + 新世代脚本 + 绕过 pnpm + 自动选口 + profile 无锁冲突。「纠结很久」的会话踩中下表一条或多条:

| 症状                                                                                                                       | 根因                                                                                                                                                                                        | 对策                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm run/install/exec` 报 `Refusing to run pnpm@12.18.0: its npm registry signature could not be verified … fetch failed` | `package.json#packageManager` 钉 12.18.0,本机只有 npm shim pnpm 11.18.0;切版本需向 registry 验签下载,代理不可达。仓外目录 pnpm 正常                                                         | 起壳可用本文的 Node 启动链,提交仍执行下一行的门禁。                                                                                                              |
| Husky pre-commit 报 pnpm 拒跑                                                                                              | 提交钩子使用 `pnpm exec lint-staged`                                                                                                                                                        | 恢复仓内 pnpm 和提交门禁后再提交,完整 CI 走远端。                                                                                                                |
| 第 1 步 `build-workspace-packages` 报 pnpm 拒跑                                                                            | `@orca/process-host` 的 dist stamp 不新鲜时会启动 `pnpm --filter … build`。`hashPackageInputs` 将编译依赖的真实路径哈希进 inputs,复制的 stamp 在该冷树无效。                                | 按「冷树依赖获取」预置兼容供体的 `dist`,再从第 3 步起。`build-cli.mjs` 在第 3 步加载 `@orca/process-host`,第 5 步 electron-vite 插件重建发生得更晚。             |
| 启动报 `reclaiming the stale orcad instance lock`                                                                          | 当前锁回收受阻,可能有其他进程正在回收。                                                                                                                                                     | 按「启动前检查」核对锁持有者和回收者。                                                                                                                           |
| 第二个并行会话起壳冲突或被抢焦点                                                                                           | 所有 Workbench 树共享 `workbench-dev` profile:启动脚本在 Workbench 模式先行 `ORCA_DEV_USER_DATA_PATH ??=`,短路了 per-worktree profile 隔离;Electron 单实例锁全机互斥                        | 每壳显式 `export ORCA_DEV_USER_DATA_PATH=<独立目录>`,或串行使用                                                                                                  |
| CDP 端口 LISTENING 但 curl 永不响应                                                                                        | 死 PID 僵尸套接字;显式 `REMOTE_DEBUGGING_PORT` 不做可用性探测                                                                                                                               | 不指定端口,从 `out/dev-instance.json` 读实际端口;僵尸端口绕开                                                                                                    |
| 起了壳但 `visibilityState` 是 `hidden`,日志又没有 `Background launch`                                                      | 窗口被最小化启动(`IsIconic=True`/`showCmd=2`),最小化原因未确认                                                                                                                              | `Page.bringToFront` 对最小化窗无效;用 PowerShell `ShowWindowAsync(hWnd, SW_RESTORE)` 恢复后再判                                                                  |
| 启动链第 2 步卡死或报 MSBuild FTK1011                                                                                      | `ensure-native-runtime` 检测 node-pty patched 产物缺失触发 rebuild,windows-process-tree 长路径炸;本机必失败                                                                                 | 跳过该步:node-pty 回落 prebuilds(仅 PTY job 降级)、windows-registry 可选加载,壳正常起                                                                            |
| `build-cli` 报 Bun 1.4.4 missing                                                                                           | `--ignore-scripts` 安装使 `node_modules/bun/bin/bun.exe` 为 450 字节 stub;**仅不带 `--dev-emit` 的完整 build:cli / typecheck / 打包路径触发**——dev 链第 3 步带 `--dev-emit` 走 tsc,不碰 bun | 把 `@oven/windows-x64-bin@1.4.4` 的真 bun.exe/bunx.exe 铺进 pnpm store 的 bun/bin/(store 共享,一次修复全树受益);`ORCA_CLI_BUILD_COMPILER=tsrs` 在 Windows 不可用 |
| 脚本找不到,或报「不是内部或外部命令」                                                                                      | 三代布局差异;最老世代脚本用 POSIX env 前缀,pnpm script-shell=cmd.exe 必炸                                                                                                                   | 先读目标树 `package.json` 的 `dev:workbench`,按其定义逐 node 步骤直跑                                                                                            |
| 壳起一阵就死                                                                                                               | 后台任务默认 30 分钟超时杀整棵 electron 树;或输出接管道被读端关闭杀死                                                                                                                       | 后台 timeout 给 7200000;裸跑、输出重定向文件再读                                                                                                                 |
| 起了壳但用户看不到窗口                                                                                                     | `ORCA_BACKGROUND_LAUNCH=1`(日志有 `Background launch: window stays off screen`)                                                                                                             | 需要可见时去掉该变量;判别见就绪判据                                                                                                                              |
| curl / Playwright 连不上 127.0.0.1 的 CDP                                                                                  | 代理拦 loopback:curl 静默空响应,`connectOverCDP('http://…')` 504                                                                                                                            | curl 加 `--noproxy '*'`;Playwright 先 curl 取 `webSocketDebuggerUrl` 再 `connectOverCDP('ws://127.0.0.1:<port>/devtools/browser/<id>')`                          |
| 改 `src/main/**` 不生效                                                                                                    | 本机 dev 壳主进程 watcher 失效,不热重建(touch 亦无效)                                                                                                                                       | 杀任务后原命令重启(增量构建约 10 秒);判据:`grep <新标记> out/main/index.js` 非 0                                                                                 |
| 启动后发现 `pnpm-lock.yaml` 有变动                                                                                         | 第 1 步启动 pnpm 即使遇到验签拒绝,也曾注入 `@pnpm/exe` 条目。                                                                                                                               | 对比启动前的状态和差异,按「清理与收尾」处理。                                                                                                                    |

## 清理与收尾

1. 定位:netstat 端口→PID;`Get-CimInstance Win32_Process` 查命令行,确认是本树开发壳。
2. 杀树:`taskkill //PID <pid> //T //F`(git-bash 双斜杠);杀 runner 进程即可带走整棵 electron 子树。
3. 复查:`Get-Process electron` 无本树残留、端口释放。若仍有实例锁,按「启动前检查」确认持有者和回收者。
4. 交付前:对照启动前的 `git status --short -- pnpm-lock.yaml`、`git diff -- pnpm-lock.yaml` 和 `git diff --cached -- pnpm-lock.yaml` 读数。如果原来干净且差异只来自本次 pnpm 注入,可用 `git restore --worktree -- pnpm-lock.yaml`。原来已有变更时,只手工撤销核实过的新增条目,保留原有暂存状态与内容。改动来源无法确认时保留现场。拷入的 `native/*/build` 产物按上文核对 status,提交时排除。
