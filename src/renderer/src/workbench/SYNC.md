# Workbench 叠层开发与运行说明

> **维护约定**：给维护 Electron 叠层的开发者读；只管代码边界、开发运行入口和构建入口，不写产品目标或上游版本记录。正文结构为「原则 → 日常调试 → 品牌与开关 → 禁止」；代码落点、命令或边界变化时更新。产品目标见 [architecture](../../../../docs/architecture.md)，上游快照、删迁记录与同步取舍见 [ref/upstream.md](../../../../ref/upstream.md)。

目标分支是主干 `main`（原 `bw-orca`，2026-09-30 扶正）。交互迁移须按当前 BW 意图重新决策；旧 Rust main（`archive/main-pre-orca`）与原型只能提供历史参考，不能视为现行实现正本。

总览 / 知识库挂在现有 `activity` / `space` 槽位；计划与验收从 `artifacts` 准备固定树后进入原生 `terminal`，在唯一工作区旁挂业务板（侧栏两个独立入口，保留原生项目列表，原生会话/工具侧栏不另实现）；任务挂 `tasks`（均不扩 `TopLevelView`）。知识库已对齐 V7「文档 / 代码 / 对账」。

项目墙与接入页在 `activity` 内容槽内切换，共用 Orca 的侧栏、标题栏和窗口控件。新增 BW 屏的宽度与窗口拖动约束见 [桌面壳](../../../../docs/06-module/桌面壳.md#bw-屏幕接入规范)。

Workbench 开发方法保留在 `.claude/skills/`；产品 Skill 正源在 `standard/skills/`。计划、验收、指标配置的根级 `skills/` Stub 与 CLI 指南由 `config/scripts/generate-bundled-skill-guides.mjs` 生成，随原生机制分发；合并上游时保留 [upstream 清单](../../../../ref/upstream.md) 中 BW Skill 的 manifest 登记，不手改生成物。不迁 `crates/` 与 `standard/vendor`。

## 原则

1. **upstream 核不动**：TaskPage、Automations、terminal/PTY、worktree、Explorer/SC/Diff、main runtime — 只挂载，不大段改写。
2. **改动落叠层**：界面进入 `src/renderer/src/workbench/`；BW 契约、材料事务及宿主适配进入 `src/shared/workbench/`、`src/main/workbench/`；SSH 宿主侧挂载进入 `src/relay/workbench/`。BW 界面类名走自己的设计系统 CSS（`workbench-tokens.css` 等，非 Tailwind），`config/oxlint-dead-classes.json` 对 workbench 子树关闭 Tailwind 类审计（与既有 `feature-wall-*` allow 同一机制，改动经 PR 评审）。Orca i18n coverage 审计（`verify:localization-coverage`）经 `config/localization-coverage-exclusions.json` 对 workbench 子树目录级豁免——BW 是中文优先产品面，不走 i18n 抽取；豁免条目必须带 reason，BW 国际化时移除。原生组件里个别专名/BW 壳标签走 allowlist 复核条目。
3. **原文件只留薄挂载**：界面用 `isWorkbenchShell()` 条件分支；RPC/CLI 注册与 relay 组合只登记 BW 入口，不向 Orca 工作树、连接、调度类塞入业务。Web/配对、SSH/WSL 沿用原生路由，BW 不重建连接层。
4. **参考源**：产品意图与现行结构读 `docs/`；Orca 工程参考按需读 `ref/`；旧 Rust 旅程在迁移时重新决策。

上游版本快照、身份核对、差异记录和实际同步取舍统一见 [upstream 同步说明](../../../../ref/upstream.md)。本文件不重复维护上游记录。

## 日常调试（热加载）

改 `src/renderer/src/workbench/**` 时**不要**每次 `build:mac:workbench`。用 electron-vite 开发服：

```bash
pnpm run dev:workbench
```

- Renderer（叠层 UI / CSS）保存即 HMR，所见即所得
- Main / preload 变更会整窗重启（electron-vite 默认）
- 独立 profile：macOS `~/Library/Application Support/workbench-dev`、Windows `%APPDATA%\workbench-dev`（不碰 `orca-dev`）
- Dock 标题：`Workbench: <branch>`

**自己看 UI**：不要设 `ORCA_BACKGROUND_LAUNCH=1`（该变量会隐藏窗口、藏 Dock，仅供 agent/CDP 自动化）。

**Agent 用 CDP 调试又不抢焦点**：

```bash
ORCA_BACKGROUND_LAUNCH=1 REMOTE_DEBUGGING_PORT=9337 pnpm run dev:workbench
```

`dev:workbench` 本身已跨平台可直接跑；上面的 env 前缀是 POSIX 写法，在 Windows cmd/PowerShell 下不成立，改用该 shell 自己的赋值：

```powershell
$env:ORCA_BACKGROUND_LAUNCH = '1'; $env:REMOTE_DEBUGGING_PORT = '9337'; pnpm run dev:workbench
```

开发实例和其中的终端只继承启动进程的环境变量：从 IDE、agent 等环境被收敛的进程起 dev 时，启动前要先补上本机需要的用户级变量（如内网 CA 的 `NODE_EXTRA_CA_CERTS`）；Windows 上 `dev:workbench` 会自动从用户环境补回该变量（清单见 `config/scripts/dev-workbench-env.mjs`）。

Windows 本机的实际启动差异（pnpm 可用性、端口与 profile 锁卡点、冷 worktree 依赖等）见 [windows-dev-launch](../../../../docs/10-reference/windows-dev-launch.md)；该篇维护本机实测记录与对策，本篇命令保持跨平台官方入口。

打试用包仍用：`pnpm run build:mac:workbench`（签名 / 分发 / CDP smoke 前再打）。

### Windows 原生构建前置（新工作区 / 首次 setup）

Windows 上 `pnpm install` 会就地编译原生模块（`@orca/windows-registry`、`@vscode/windows-process-tree`、`node-pty`）。编译失败会让整个 setup 中断（`ERR_PNPM_EXECUTOR_LIFECYCLE_SCRIPT_FAILED`），首次或新工作区需先具备：

- **Node 24**：以 `package.json` 的 `engines` 为准，与 CI 一致。
- **Visual Studio 2022「生成工具」含"使用 C++ 的桌面开发"工作负载**（MSVC v143 + Windows SDK）。只装 LLVM/核心组件会在 `node-gyp rebuild` 报 `missing any VC++ toolset`。补装（管理员）：
  `vs_installer.exe modify --installPath "<VS BuildTools 目录>" --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended --quiet --norestart`
- **内网头文件镜像**：node-gyp 需下载 Node/Electron 编译头文件；直连 `nodejs.org`/`electronjs.org` 常被证书吊销检查拦截（`unable to verify the first certificate`）。在 `~/.npmrc` 增加 `disturl=https://repo.huaweicloud.com/nodejs`，或设用户环境变量 `npm_config_disturl`；并确认 `~/.electron-gyp/<electron 版本>` 已有对应头文件。

**长路径（MAX_PATH 260）**：原生编译的中间产物 `.obj/.pdb` 受 260 字符限制。工作区绝对路径较长（如 `.bw/worktrees/<repo>/<中文任务名>` 叠加深层 `.pnpm/`）时，`@vscode/windows-process-tree` 的 obj 路径可达 261+，报 `C1083: 无法打开编译器生成的文件 ""`。即使 `LongPathsEnabled=1`，MSVC 的 CL 任务仍可能失败；`subst` 短盘符会被 `realpath` 还原而无效。规避：把仓库安装到较短路径（如 `C:\bw`）、工作区目录名短且用 ASCII，确保 `.obj/.pdb` 绝对路径 < 260。验证：`native/windows-registry/build/Release/*.node` 生成，`node config/scripts/rebuild-native-deps.mjs` 输出 `Native modules already load in Electron`。

## 品牌与开关

正式标志源为 `resources/icon-source/workbench.png`。运行 `pnpm run build:icons` 从同一原图生成界面/运行时 PNG、Windows 多尺寸 ICO 和 macOS ICNS（只需 Node 与仓内依赖，不依赖 Xcode）。`node config/scripts/generate-workbench-icons.mjs --check` 校验生成物。开发与生产使用同一标志；旧的水彩/蓝色 Orca 偏好归一为默认标志，macOS 启动时清除旧 Finder 自定义图标以使用包内标志。macOS 菜单栏使用同源 18px / 36px 原色图（不作模板着色），注意提示叠加在原图上，开发实例以 `DEV` 文字区分。

| Env                                            | 作用                                                                                                                                                                                                                                                      |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WORKBENCH_SHELL=1` / `VITE_WORKBENCH_SHELL=1` | 启用 Workbench 壳                                                                                                                                                                                                                                         |
| `ORCA_PRODUCT_NAME=Workbench`                  | 选择 Workbench 产品配置，默认打开壳                                                                                                                                                                                                                       |
| `ORCA_APP_ID=com.stablyai.workbench.dev`       | 与正式 Orca 并行安装                                                                                                                                                                                                                                      |
| WeLink 群空间(上报落点)                        | `src/main/workbench/reporting/welink-report-config.ts` 固定 `WELINK_REPORT_SPACE_ID = 24160277`；设置与 env 不能改道，变更须走代码 PR。反馈/崩溃/诊断包使用「Workbench 上报」目录，用户开启后的遥测使用「Workbench 遥测」目录；均使用当前 WeLink 账号上传 |
| `WORKBENCH_TELEMETRY_FLUSH_MS`                 | 遥测批次上传的定时间隔，默认 600000 毫秒（10 分钟），减少群空间文件和限流；开发/验收可缩短等待                                                                                                                                                            |

打包：`pnpm run build:mac:workbench`（本机仅 arm64，脚本 `config/scripts/build-mac-workbench.mjs`）。

Windows Monica：`pnpm run build:win:workbench`（脚本 `config/scripts/build-win-workbench.mjs`，沿用 `electron-builder` 的 Windows/NSIS 配置）。 安装器与开始菜单显示 Monica。Monica 使用带目录选择的安装向导，手动运行安装包时可选择安装位置；已有安装默认沿用原目录，应用内自动更新沿用原目录并跳过选择页。产品名与 appId 保持独立于官方 Orca。包内 `resources/bin/orca.exe` 仍使用原生命令名，按产品编译并调用同包的 `Workbench.exe`；Workbench 与 Orca 启动器分别缓存，不能混用。打包后须通过该启动器读取 Skill 与材料 schema，不能只用 Node 直接调用 CLI JS 代替验证。

Windows Workbench 的 Electron 语言资源只保留简体中文（`zh-CN`）和英语（`en-US`），其他系统语言回落英语；这不裁剪应用自身的翻译目录。打包清除运行依赖里的 MSVC 调试符号与编译中间文件，保留 `.node`、`.dll`、`.exe`。SSH relay 的全部目标平台文件只随 `extraResources` 放在 `resources/relay`，不重复进入 `app.asar`。

产物示例：

- `dist/mac-arm64/Workbench.app`
- `dist/Workbench-*-arm64-mac.zip`
- `dist/Workbench-*-arm64.dmg`

## 禁止

- 大改 `TaskPage` / automations 核心 / main PTY
- 把 Rust UI 整段搬进 Electron（迁移按用户目标与六环重新决定）
