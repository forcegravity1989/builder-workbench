# DeepSeek Harness CLI 接入

> **维护约定**：给维护 DSH 接入和在内部机器验收的人读取；只写 CLI 身份、原生接入契约、宿主前提与验收路径，不介绍其他 DeepSeek 产品，不承载上游完整发布记录。CLI 或接入契约变化时更新。BW 执行层边界见[会话与执行](../docs/06-module/会话与执行.md)，本篇的实现说明不代表实机已通过。

## 桌面 Chat 与旧终端续接验收

在安装 DSH 的执行主机选一个工作树，新建 Chat，选择 DSH，发送第一条消息并等回复完成，再追问上文。切换到其他工作树再返回，重新打开会话，检查消息和执行目录。另选一个升级前的 Windows DSH 终端会话，从历史入口恢复，核对原会话、原目录与 backend。分别记录每条路径的执行主机和 CLI 版本。

## CLI 与执行宿主前提

这里接入独立 DeepSeek Harness（DSH），官方引擎为 `@deepseek-ai/dsh`，终端交互入口为社区 `@deepseek-harness-tui/dsh-tui` 的 `dsh-tui`（别名 `dst`）。BW 移植 Orca 的 CLI 适配代码，CLI 本体由**工作区的执行宿主**安装并提供 PATH；本仓不包含或改写 DSH 引擎、社区 TUI 的源码。仅配置其他智能体使用 DeepSeek 模型不满足此条件。DSH Console、DeepSeek Build 不在接入范围。

本地、WSL、SSH 和同事共享宿主分别拥有自己的 CLI、目录、DSH 配置与账号。先在目标工作树所在主机确认 `dsh --version`、`dsh-tui --version`，并按对应 CLI 的说明完成账号、模型访问及网络配置。自定义 `DSH_HOME` 时，DSH 与 hooks 安装进程须使用同一值；SSH 的 SFTP 安装沿原生入口使用远端默认 `~/.dsh`，自定义远端 home 不在自动发现范围。

DSH 的 hook bridge 还需要每个已初始化 profile 的 `node_modules` 中存在 `@deepseek-ai/dsh-hooks-claude-code` 与 `@deepseek-ai/dsh-hook-protocol`，版本须匹配该 profile 的 DSH。集成只写托管配置，不自动安装这些包；本地缺包会报告 `partial`，详细目录和包名见 `orca agent hooks status --json` 的 `detail`，纯文本输出只显示状态。父目录中的包不能替代 profile 自己的依赖。远端安装返回值只说明托管文件写入成功，须实际收到 SessionStart 才能证明 bridge 可用。

上游 #24589 的真实启动证据覆盖 DSH `0.2.0-rc.2` + dsh-tui `0.12.0`，#27949 的后端选择修复针对 `0.14+`。这些版本说明上游证据的适用范围；BW 的验证结果以对应提交的 PR 验证报告和内部实测为准。

## 发现、启动与续接契约

- 发现需要 `dsh-tui`（或 `dst`）和 `dsh`。默认启动 `dsh-tui . --backend=dsh`，使用原生工作区 cwd，避免首次裸启动进入会话浏览页，也避免沿用 launcher 记住的其他 backend。用户自定义命令仍由用户选择；profile 中显式的 `backend:` 配置可能高于 CLI 选项，验收须确认实际 backend。
- 首条输入沿原生 `stdin-after-start` 投递；等待 alternate screen 内的 `❯` composer 标记，保留既有 bracketed-paste quiet fallback。DSH 持续重绘鲸鱼开场，不能只依赖静默。草稿仍由用户发送，普通启动任务沿既有提交路径。
- 识别区分官方 `dsh` 的 profile 和社区 launcher 的工作区参数；`web`、`headless`、`sdk`、`sdk-minimal`、`acp`、`desktop` 与 plugin 管理不当成交互 agent。launcher 后的 `web`、`plugin` 可以是普通目录名。
- 状态使用 DSH 自己的 Claude Code hook bridge，托管块写在 `$DSH_HOME/cordis.patch.yml`，保留用户行。DSH 会过滤变量名含 KEY/TOKEN 的环境项，因此本地、daemon、relay 生成身份别名，WSL 透传别名，hook 再恢复原生 pane/launch 身份；别名不携带账号凭据。
- 只有 bridge 报告的合法 `session_id` 能进入原生睡眠/恢复流程；续接命令固定 `--backend=dsh --resume <id>`，避免上次选择的其他 backend 接收 DSH id。仍须同一执行宿主和原工作目录，旧宿主通过 `agent-session.dsh-resume.v1` 能力门控降级；不新增 BW 会话库或跨主机迁移。
- `ask_user_question` 的工具事件可以报告等待用户；权限批准没有独立 hook，不能保证显示 waiting。睡眠和自动续接仍依赖 hook session ID。

新版 dsh-tui `0.17` 的 launchpad 可能已能粘贴但尚不接受回车，首次引导也可能盖住输入页。上游 #33316 / #33499 借助后续会话系统的 held-draft 重试处理；本次不移植该系统、不盲目重复回车。首次引导须先完成；若首条任务留在输入框，等会话就绪后手动回车并记录 CLI 版本，不能记为自动首条提交通过。

当前 BW 的 worker idle 等待读 OSC 状态，DSH 的 HTTP hook 状态不会直接进入该字段；编排 worker 的自动空闲等待不在接入契约内。hook 状态与 session ID 仍由现有 hook store 处理。

## Windows 本机会话历史

原生 AI Vault 从桌面进程环境的 `$DSH_HOME/sessions`（默认 `~/.dsh/sessions`）只读发现历史。自定义目录时，桌面进程和 DSH 启动配置需指向同一路径。扫描每个会话目录的最新日志代际，支持纯文本及追加 Zstandard 帧，排除委派子会话。列表和搜索共用现有记录、索引和工作区范围。 已识别会话的正文达到读取或解压上限时，保留恢复入口，预览可能截断。历史恢复使用日志头的 session ID 和原 Windows 工作目录，仍沿现有 TUI 启动链。目录缺失时由 Windows 终端启动入口拒绝回退。

适配参考 [Orca #41640](https://github.com/stablyai/orca/pull/41640)，沿用 `dsh`、原生 session ID 和 AI Vault 数据结构。Orca 正式发布等价能力后，按 orca-sync 替换 DSH 来源、解析和恢复接线，并用相同日志和 Windows 恢复场景核对。会话正本由 DSH 保管。

## 内部人工验收

两端使用同一 BW 构建版本。各项记录提交、CLI 版本、宿主、工作树绝对路径和“通过 / 失败 / 未验”，失败附实际输出及截图。

1. 在自己的测试工作树写入唯一 sentinel；在同事的同仓工作树写不同 sentinel。分别在真实宿主终端记录 `hostname`、当前目录和 CLI 版本，勿用客户端机器结果替代。
2. 从 BW 原生智能体菜单选择 DeepSeek Harness，在自己的树启动，首条要求“报告主机名、当前目录并只读取 sentinel”。应直接出现 composer，回答对应自己的宿主、目录和内容；记录首次引导或手动回车情况。
3. 进入同事共享宿主的树重复；应由同事主机执行并读回同事的 sentinel。检查访问双方显示的会话身份一致，启动/输入不落到自己的同名仓库。
4. 完成一轮后按原生休眠/恢复路径重新打开同一会话，再问上一轮 sentinel；应续接原 session，仍在原宿主与目录，不能悄悄另开或切 backend。若没有收到 session ID，记录未满足前提；不要用重新启动成功充当续接成功。
5. 检查缺 CLI、缺 profile hook 包和模型账号不可用时的真实失败；缺 CLI 不应报为已发现，缺 hook 包不应承诺续接，账号错误由 CLI 显示。WSL/SSH 需单独执行以上路径；未执行写未验。

CI 检查算法与协议，不能证明账号、配对宿主或模型交互可用；实机证据需按以上路径独立读回。

## 上游来源

| 来源 | 采用内容 |
|---|---|
| [Orca #22468](https://github.com/stablyai/orca/pull/22468)，`45f3512a336201988289bdb6dba36a5d3f29ccd7` | 定向适配 agent 注册、随包图标、发现、hooks、状态、首条输入与续接；不带入其他智能体、Mobile、SCM 文本生成 |
| [Orca #24589](https://github.com/stablyai/orca/pull/24589)，`cd8d03bc06398b856f6db734aef11df4e2afe15a` | `.` 工作区启动、0.2 positional profile，复用现有 interpreter parser |
| [Orca #27949](https://github.com/stablyai/orca/pull/27949)，`280dee2477496a662d8fc162854056d42b133c85` | 续接固定 `--backend=dsh` |
| [Orca #31205](https://github.com/stablyai/orca/pull/31205)，`672ee2c53e68d2e3a512efae03d74f7ba70ea9a1` | WSL 透传身份别名 |
| [Orca #37446](https://github.com/stablyai/orca/pull/37446)，`f4d89b94c92ff8aa9461c723bf2f183325782de0` | profile 缺 hook 包的 partial 诊断，不扩展其他 agent 的 CLI 输出 |
