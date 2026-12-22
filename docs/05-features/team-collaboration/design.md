# 团队多人协作实现设计

> 给实现与技术评审者读取。本文记录 G1 的实现落点、复用边界和持久化契约；用户结果见 [intent](intent.md)，交互与验收见 [spec](spec.md)，当前证据边界见 [STATUS](STATUS.md)。不记录施工流水；实现边界变化时更新。

## Windows 项目共享设计

按[项目共享规格](spec.md#Windows-项目共享)，团队目录只负责发现。持有人核实独立配对的设备后，按设备和本地项目根目录授予只读或完全访问。成员姓名、群文件中的链接和自报账号只用于展示。原有团队设备记录不能证明设备归属，也不能直接迁移授权。以下章节描述既有实现，其中整机授权及共享链接的信任假设不适用于项目共享。

宿主需要在转发或分派之前确认设备、项目与操作。只读仅允许浏览和搜索项目文件。完全访问也不得调用宿主通用接口。终端输入、输出订阅和会话恢复都沿用创建会话时的授权范围。授权失效时先阻断请求和数据流，再销毁对应运行环境。重新授权不能复用旧连接上已经失效的会话句柄。

文件操作和命令均在主机端的 MXC 隔离环境运行。每名成员在每个项目有独立的配置、临时目录和会话存储，共用原项目文件。智能体由宿主选择启动命令，关闭内置沙箱时仍保留工具审批。启动前检查隔离后端能力和项目目录实体，无法建立隔离时停止共享，禁止回退到宿主命令行。验收覆盖范围见[PS1 至 PS3](spec.md#项目共享验收)。

## 入口与数据流

项目墙页头的团队设置图标复用现有项目墙工具栏。一台主机只绑定一个团队：本机没有绑定时，团队设置弹窗只要求按群名称选择 WeLink 群（#790），群 ID 与群空间 ID 由主进程经 OneBox 在已登录 W3 分区内自动获取，绑定后每次直接打开团队目录。读取时 `welink-cli im query-group-member --group-id` 返回群成员账号和角色，再用 `welink-cli contact detail` 批量补成员中文名和头像。若通讯录遗漏群工号且成员缺少姓名，先显示成员列表，打开「成员与主机」后在后台用 `welink-cli search person` 逐个限速补查。仅当搜索结果中恰有一条 W3 账号与工号完全匹配（忽略大小写）时，才用其中文名展示。缺失的姓名或头像仍以账号或首字母占位。团队目录以群成员账号作为成员键。当前成员优先用 `auth status` 的账号直接匹配。直接匹配不到时，用该账号查询联系方式，仅在返回的 WeLink 登录账号一致、且其 W3 账号唯一匹配群成员时视为当前成员。这里的 W3 账号来自 WeLink 通讯录。群名称到两个 ID 的映射由 OneBox 内网接口完成：`teamSpaceList` 分页拉取群空间列表（无服务端名称过滤，本地匹配），选定后 `openGetTeamInfo` 解析群号；入口页是无 HTTP 跳转的 SPA 壳，SSO 与 `WAPCSRFTOKEN` 种植由页面 JS 完成，会话预热须在 W3 分区内的隐藏窗口进行。本机保存这一组绑定（`bw:team-group-id`、`bw:team-space-id`），之后从绑定和群空间文件读回。OneBox 读写在群空间的 `BW/team.json` 中完成。

团队目录是薄目录。它保存群绑定、成员/主机身份和仓库身份；不保存完全访问授权状态、日志、项目负责人或人工维护的来源名单；主机地址保存为 Orca 只读配对链接（只用于发现，访问另需项目码）。登记项目时，`TeamSettingsDialog` 通过现有项目墙仓库身份写入团队项目，并把本机项目的 `projectVisibility` 设为 `team`。其他成员在自己的项目墙执行同一动作；项目墙按 `repoId` 读回各主机来源并聚合成一张现有项目卡。个人项目没有登记就继续留在个人范围。

```text
项目墙团队设置
  ├─ W3 分区 → OneBox 群列表/群 ID 解析（隐藏窗口预热 SSO）
  ├─ welink-cli 群成员/群主 ──┐
  ├─ OneBox BW/team.json       ├─ 团队目录读取/保存
  └─ 本机项目墙 repo identity ─┘

项目墙项目卡 ← 各主机项目墙来源按 repoId 聚合
左下角管理远程主机 → Orca 原生连接状态 → 团队项目来源
```

## Orca 复用与身份显示

- 远程主机入口复用 `SshStatusSegment` 的 `MonitorSmartphone` 图标、popover、连接/断开动作和「管理远程主机」设置入口。团队目录只提供地址和人类可读的成员信息，不另造连接协议。
- 连接和配对复用 `RuntimePairingUrlGenerator`、`RuntimeAccessGrantList`、`DeviceRegistry`、WebSocket RPC 和原生设备凭据。团队地址生成使用 `scope: runtime`、`accessMode: team-read` 和 `teamBinding`；已有 Orca 地址直接填入目录，缺少地址时从同一入口生成并填入。任何入口生成的链接如果没有显式命名，都由主进程用当前 WeLink 身份（已记住的团队成员，否则 `welink-cli` 现查姓名与头像）命名，只有 welink-cli 不可用时才退回「Runtime 日期」。共享列表固定分「成员 / 链接」两个页签，一侧为空时显示空态，不改变视图形状；每条链接行可复制完整地址（地址在生成时记录，旧链接需重新生成）。
- 主机在「共享此主机」选择目录、成员设备与权限。通过可信渠道核对设备并私发一次显示的项目码。宿主只保存项目码摘要。
- 客户端按主机公钥派生设备凭据。宿主按父链接和凭据摘要识别成员。复制客户端应用数据目录可能复制身份。

## 权限边界

团队连接只保留最小状态和项目请求。详见[团队共享访问策略](../../06-module/团队共享访问策略.md)。旧团队链路上的评审、交接和跨主机项目汇总暂停。

Windows 宿主使用 MXC ProcessContainer，显式允许项目、必要系统运行库和授权专属的用户目录。将可信的独立 codex.exe、cursor-agent.exe、claude.exe、dsh.exe 及依赖放在只读的 %LOCALAPPDATA%\Monica\SharedTools。不要在此放置个人配置与凭据。Codex 和 Cursor 通过启动参数关闭内层沙箱，Claude 与 DSH 沿用各自默认值。每个授权独立登录。

默认禁止出网。宿主可设置 MONICA_PROJECT_PROXY_IP 为受控代理的 IPv4 地址，终端环境只开放到该地址的 TCP 3128。代理需要自行限制目标与内网访问，终端里的任意程序均可连接它。

## 宿主访问日志

日志继续由宿主 `RuntimeAccessAudit` 写入 `userData/logs/orca-shared-host/`，默认保留 14 天并自动清理，界面在同一 Orca 共享设置页提供动作、结果、时间和成员/设备筛选，以及清理按钮。

记录的是元数据：时间、成员、访问级别、动作分类、结果、错误码、耗时和请求 ID。记什么、不记什么和动作名用语见[团队共享访问策略](../../06-module/团队共享访问策略.md#日志规范)；请求参数、文件内容、模型输入、shell 正文、终端流和凭据永不进入日志。

## 关键代码落点

| 能力      | 现有落点                                                                                                                                                                         | G1 适配                                                                                                                                                                                                                     |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 群发现    | `src/main/workbench/team-collaboration/onebox-group-space-client.ts`、`src/renderer/src/workbench/TeamGroupSpaceCombobox.tsx`、`use-team-group-picker.ts`                        | W3 分区隐藏窗口预热 SSO、分页列表本地匹配、选定后按需解析群 ID                                                                                                                                                              |
| 团队目录  | `src/main/workbench/team-collaboration/team-directory-client.ts`、`team-host-sync.ts`、`src/main/ipc/team-collaboration.ts`、`src/renderer/src/workbench/TeamSettingsDialog.tsx` | 群成员/群主读回、`BW/team.json` 读写、登记即标为团队项目。`mobile:getRuntimePairingUrl` 生成团队链接时优先选择合适的办公网 `10.x`，无候选时复用原生自动选择。刷新时按配对公钥或已记住的成员写回原主机，旧团队地址不另存一台 |
| 项目聚合  | `ProjectWallPage`、项目来源与仓库身份读取                                                                                                                                        | 以 `repoId` 聚合团队来源，保留现有卡片和未连接状态                                                                                                                                                                          |
| Orca 连接 | `SshStatusSegment`、`RuntimePairingUrlGenerator`、`DeviceRegistry`                                                                                                               | 默认 `team-read`，共享访问列表按成员显示，保留来源身份                                                                                                                                                                      |
| 项目路由  | runtime-rpc-websocket-dispatch.ts、project-share/project-shares.ts                                                                                                               | 团队请求逐设备与项目检查，拒绝通用转发                                                                                                                                                                                      |
| 日志      | `runtime-access-audit.ts`、`RuntimeAccessAuditLog.tsx`                                                                                                                           | 14 天轮转、筛选/清理、抑制成功常规读取                                                                                                                                                                                      |

原型 [prototype.html](prototype.html) 只表达上述入口、状态和旅程；不另造生产组件或协议。生产实现必须回查原生组件与本设计，不能把原型中的示例头像、地址或目录数据当作真实事实。
