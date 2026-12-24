# 规格 — 内网账户

> **状态：内网账户原型与规格已确认，Windows 真壳已核对联动主路径。** 本篇维护 Monica 桌面上的内网账户入口、登录与身份核验、退出、W3 内网复用及验收；行为或验收点变化时更新。价值见[意图](intent.md)，目标交互见[可点击原型](prototype.html)，现有实现与验证边界见[状态](STATUS.md)。

## 内网账户与一键登录

[#1168](https://github.com/forcegravity1989/builder-workbench/issues/1168) 原提案保留两处设置入口。本规格的目标是合并成一页，但服务和会话继续独立。下面原有 W3 章节是现行基线，旧入口和页面文案由本节目标替代，后台行为不变。

在仓库根目录运行 `pnpm exec vite --config docs/05-features/w3-account/prototype/vite.config.mjs`，打开[本地评审原型](http://127.0.0.1:14382/prototype.html)。[原型入口](prototype.html)与[可编辑源码](prototype/)归本特性。原型加载 Monica 真实的设置侧栏、搜索、页头、设置分组、按钮、徽标、退出确认弹窗和轻量通知；头像按现有账户样式呈现。登录、身份、超时及官网登录窗口为本地演示，不运行桌面宿主或访问内网。

### 入口与完整旅程

1. 在 Monica 本机桌面打开「设置 → 初始设置 → 内网账户」。初始设置只显示一个账户入口；搜索「W3 账户」「建木账户」都找到同一页。团队设置中「打开 W3 账户设置」的恢复入口仍能直达，定位到 W3 项；建木相关引导指向同页的建木项。非 Monica 壳、Web、配对与远端宿主不新增账户能力。
2. 页面分两项展示状态和经各自服务确认的登录人。两项未登录时提供一个主按钮「一键登录」；点击按 W3、建木顺序完成，在免密可用时无需再点官方按钮。只有一项未登录时只补该项：W3 已登录就不重做 W3；建木已登录就只登录 W3。两项已登录不再提供一键操作，不重开网页、不切换账号。每项保留自己的「手动登录」，已登录时保留对应官网快捷入口和「退出登录」。
3. 等待时说明正在处理 W3 还是建木，提供「取消」，同一档案不重复提交。只有各自服务确认身份才显示「已登录」。打不开接口或读不到身份时显示「暂未确认」，提供「重试确认」；状态未确认时不发起一键登录，防止覆盖可能有效的登录。
4. 失败留在本页。受影响的一项显示原因和下一步；可以重试，或主动点「手动登录」打开对应的官方页面。W3 未就绪时不自动打开建木网页，但用户仍可单独使用建木官方密码或页面提供的 W3 登录。手动操作只影响选中的一项。

### 账户卡片与反馈

- 已登录项保留 Monica 现有圆形头像（姓名首字、缺名时用图标）及右下绿点。卡片内保留账号、登录人、「已登录／未登录」常态徽标与账户动作。两个官网按钮的可见文案都用「打开首页」，可访问名称保留 W3 或建木以区分目标；各自打开原有会话中的首页。
- 卡片下方集中显示登录进度、免密失败、超时、身份不一致及「暂未确认」。共用提示行的排版，用图标及文字区分状态；「取消」「重试确认」与相应提示同处。登录中的项不重复展示「登录中」徽标。持续问题直到重试或实际状态变化才清除，不重复弹出相同内容。
- 主动登录成功、取消、退出及打开首页的短暂结果使用 Monica 的轻量通知（Toast），不在卡片下方留回执。退出前的确认仍用原有弹窗；启动读回不弹成功通知。

### 建木后台登录与续期

[#1275](https://github.com/forcegravity1989/builder-workbench/issues/1275) 沿用本页布局和取消按钮。在[可点击原型](prototype.html)中选择「建木启动补登」或「建木后台补登失败」，查看启动反馈和人工恢复；原型不执行真实登录或定时续期。

1. 每次启动，在本机确认 W3 已登录后，若建木确定未登录且当前档案未主动退出，后台免密尝试一次。有效会话保持原样；无法确认建木状态时不尝试。应用不为建木补登主动建立 W3 会话，刷新 UI 或打开设置不会重新触发。
2. 仅在启动尝试期间，内网账户页显示「正在从系统浏览器复用建木登录…」和「取消」。后台只走免密路径，不弹登录窗口或成功通知；失败仍可主动点「一键登录」或「手动登录」。
3. 本次运行确认建木已登录后，每 25 分钟静默尝试续期。只有能确认当前建木会话和 W3 同人、新会话也属于同一建木账户，才替换原会话。失败重新核对现有会话：仍有效则保留，明确失效才显示未登录，无法确认显示暂未确认。W3 未确认、正在进行用户操作或已主动退出时不启动续期。
4. 主动退出按档案记住，重启不恢复，主动再次登录后恢复自动能力。全新档案与升级后的旧档案默认允许启动登录；旧版没有退出记录，之前退出的人升级后可能被自动登回一次。切档案、取消或退出不得留下过期尝试的结果。

**验收**：在 Windows 真壳分别核对新档案、升级档案、已有会话、状态未知和主动退出的档案；独立读回同人和重启后状态。至少跨一个续期周期，确认有效会话不被错误替换、失败和取消不弹窗口，以及用户退出后跨重启、跨一次 W3 续期仍不自动登录。不新增遥测。

### 异常与账户边界

| 场景                                         | 可观察结果                                                                                                                                                                                   |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 已有两个有效登录，可靠身份信息显示不是同一人 | 显示两边的登录人并提示「W3 和建木当前登录的不是同一人」。保留两边，不自动替换或退出。不用姓名、缺失字段或猜测算法判断冲突。                                                                  |
| 自动建立的建木身份不同或无法确认同一人       | 一键流程不报成功，不接受本次未通过确认的建木登录；仅清理本次尝试产生的未确认状态，保留已确认的 W3 和既有登录。提示原因，仍可手动登录。                                                       |
| 取消、关登录窗口、超时或切换档案             | 停止未完成步骤，关闭本次登录窗口，清理本次未确认的状态。已经确认的登录保持有效；切换档案后旧结果不得写入或展示在新档案。                                                                     |
| 退出一项                                     | 对话框写清退出哪项，确认后仅退出当前档案的该项。退出 W3 不退出建木；退出建木不影响 W3、内网页面或已写入 CLI 的配置。用户主动退出建木后，建木不因 W3 启动或续期而恢复，直到用户再次主动登录。 |

### 交付边界与验收

- Keep W3 and Axodendron in separate official sessions. TLS verification may be bypassed for the exact Axodendron gateway host; no SPKI pin is required. The controlled Chrome CDP handler continues certificate errors only for `https://ai.maas.gts.huawei.com` and cancels certificate errors from every other origin. The Electron Axodendron partition uses the same exact-host exception. Do not read or submit passwords or OTPs, store a second W3 credential, or export cookies.
- The one-click Axodendron route starts with a controlled temporary system Chrome profile. Confirm the W3 account API subject, open Axodendron `/axodendron/login`, click the single visible official W3 button once, and confirm Axodendron `GET /api/auth/me`. Copy only the host-only `axodendron_session` cookie for `ai.maas.gts.huawei.com` at `/axodendron` into the current profile's persistent Axodendron partition; require Secure, HttpOnly, and a future finite expiry, and preserve SameSite and expiry. Confirm the Axodendron identity against the W3 subject after the write. On Chrome failure, use the existing temporary Electron automatic login; if that fails, open the existing visible manual Axodendron login. Roll back automatic cookie writes on failed confirmation, cancellation, or profile change. The W3 login flow remains unchanged.
- Windows 内网真壳用干净档案只点一次，分别读回 W3 和建木身份并核对同人。另核对已有一项、两项均已登录、W3 免密失败、建木超时、取消、身份冲突、状态未知和档案切换；重启后各自重新读回，分别退出，跨一次 W3 续期确认不会恢复已退出的建木。证据不记录凭据或真实身份值。不以原型、模拟或 Chrome 调研代替真壳验收。
- 引导由页内说明、分项状态与恢复动作承载，不新增入门必做项、自动弹窗、教程或遥测。交付时核对 [F06、F08 和 F29](../../04-design-system/guidance.md#探索-bw-矩阵) 的模型接入、内网复用和团队设置恢复入口；[模型接入规格](../agent-model-connection/spec.md#登录取钥与失败恢复)继续维护建木登录后的取钥及失败恢复。

## 现有 W3 行为基线

W3 既有主路径是「从系统浏览器复用登录」会话桥接（[#728](https://github.com/forcegravity1989/builder-workbench/issues/728)），手动网页登录保留为兜底，Windows 真机已验证。原 [W3 独立页历史原型](https://github.com/forcegravity1989/builder-workbench/blob/2a34b34c1dfeaba1e3a74d534118aa9ded5720b2/docs/05-features/w3-account/prototype.html)仅用于对照既有入口。W3 启动桥接、静默续期、手动网页登录、身份接口与内网使用方式继续沿以下约定。

## 范围与入口

**范围**：把现有设置里的 **Orca Account** 页替换为 **W3 Account** 页。仅在桌面壳显示。未登录为居中欢迎卡片（主按钮「从系统浏览器复用登录」+ 次按钮「使用华为 W3 登录」手动兜底）；登录态以**W3 账号接口可信返回**判定，会话随专用分区持久化、重启后恢复。启动时若未登录自动执行一次会话桥接（零操作），登录确认后每 25 分钟静默续期；用户主动退出后两种自动桥接都停止（持久化，跨重启）。桥接失败或不可用回退手动登录窗口。登录所用 partition 即本机常规内置浏览器访问 `huawei.com` 内网域（含子域）时的**默认专用 profile**（内网复用，见「会话与内网复用」；外站与空白新标签仍沿用用户设定的默认配置）；不提供分区 / 会话管理 UI。

**入口**：设置 →（账户组）**W3 Account**。沿用现有 Orca Account 的导航位置与渲染骨架，只改标题、图标语义与页面内容；不新增工具栏入口。

**历史原型覆盖与限制**：上方链接所指的旧 W3 样张用本地静态假体演示「账户导航 W3 Account + 未登录(主按钮桥接 + 次按钮手动兜底) / 桥接中 / 登录窗口已打开(兜底) / 登录完成(可信身份) / 登录完成(未获取资料) / 失败(重试桥接 + 手动兜底) / 退出确认」几个阶段，阶段切换是独立演示控件，不是产品设置。地址用占位 `example.test`，全程不联网；成功后姓名/工号为占位，标注「需可信身份返回」。

## 真实账户页与差距（不伪造实现）

**现有 Orca Account 是生产页面，不是 dev-preview。** 证据：

- 页面：`src/renderer/src/components/settings/OrcaAccountSettingsPane.tsx:61`（`OrcaAccountSettingsPane`）。未连接时按钮写着 `Sign in to Orca`（`L120-131`）；连接后展示 `cloud.displayName`（`L94-96`）并给「Sign out」（`L109-118`）。下半部 `L135-178` 推广 `Artifact sharing` / `Orca Relay` / `Skill sharing`。
- 导航：`src/renderer/src/hooks/settings-navigation-capability-sections.ts:130`（`id: 'orca-account'`，`title: 'Orca Account'`），在桌面端（`showDesktopOnlySettings`）显示；渲染于 `src/renderer/src/components/settings/settings-setup-workflow-section-renderers.tsx:18-26`。
- 登录 action：`OrcaAccountSettingsPane` → `connectCurrentOrcaProfile`（`src/renderer/src/store/slices/orca-profiles-auth-actions.ts:72`）→ `window.api.orcaProfiles.connectCurrent()` → IPC `orcaProfiles:connectCurrent`（`src/main/ipc/orca-profiles.ts:270-272`）→ `connectCurrentOrcaProfile`（`src/main/orca-profiles/profile-cloud-service.ts:54`）。
- 账户确实门控云功能：`src/renderer/src/components/settings/ArtifactsSettingsPane.tsx:20-23`、`ShareSkillsSettingsPane.tsx:16-19` 以 `authStatus.state === 'connected'` 判定 `signedIn`。→ 账户影响 Artifacts / Orca Relay / Skill sharing 等云功能。

**选定方向：会话桥接（主路径）+ 内置会话网页登录（兜底）+ W3 账号接口取身份（无 OAuth/PKCE/client_id）。** 用户已确认（含父会话实测依据）：

- **会话桥接（主路径，#728）**：SPES 免密在 Electron 内置浏览器不可行（服务端校验浏览器引擎指纹），但**企业策略会把 SPES 扩展强制装进系统 Chrome 的所有 profile**——包括一次性临时 profile。因此主路径为：主进程以受控参数启动系统 Chrome（`--headless=new --remote-debugging-port=0 --user-data-dir=<临时目录> --no-first-run --no-default-browser-check --window-position=-32000,-32000`，**全程无可见窗口：headless 为主保证，屏幕外位置为防御兜底**；不碰用户正在运行的浏览器：无单例锁、无调试端口争用、不复制用户 profile），等 `DevToolsActivePort` 出现后经 CDP WebSocket 驱动其导航到 `https://w3.huawei.com/`，SPES 扩展自动完成免密登录（约 6s 预热等扩展就绪，再等 URL 稳定且未停在 `login.huawei.com/login1`），随后 `Network.getAllCookies` 读取明文 cookie（Chrome 自己解密，绕开磁盘库锁与 App-Bound Encryption），过滤 **huawei.com 族**（含子域）后移植进专用 partition，**session cookie 补 7 天 TTL**（Electron 不持久化 session cookie，而 W3 cookie 约 8 成是 session cookie——这是重启可恢复的关键），最后由 W3 账号接口确认身份。全程用户零操作、零窗口；临时 profile 用毕即删（删不掉也只在 OS temp 目录）。Chrome 路径探测 win32/darwin 常见安装位，`ORCA_W3_SYSTEM_CHROME_PATH` 可覆盖（覆盖值也校验存在性）；找不到 Chrome → 桥接失败（`chrome-not-found`），回退手动登录。
- **手动登录窗口（兜底）**：桥接不可用（无系统 Chrome / SPES 未装 / 内网不通）或用户点「使用华为 W3 登录」时走原内置窗口流程。

- **登录窗口（兜底路径）**：主进程创建 `BrowserWindow`（约 1000×720、可关闭），webPreferences：`nodeIntegration=false`、`contextIsolation=true`、`sandbox=true`、**无 preload**、`session=专用 partition`；加载 `ORCA_W3_LOGIN_URL`（默认 `https://w3.huawei.com/next/indexa.html`）；禁止窗口内再开新窗口；不禁 TLS。用户在窗口内按 W3 门户原有方式完成登录（门户自身的账号体系，**不抓账号密码、不注入登录页**）。
- **身份获取（账号接口轮询）**：主进程用**同一 partition** 的 `session.fetch`（`credentials:'include'`、`redirect:'manual'`）每 **~2s** 轮询 W3 门户自身账号接口：
  - 默认 `https://w3.huawei.com/next/service/rest/my/w3account/v1/account/zh?profile=1&version=1&usergroup=1`（`ORCA_W3_ACCOUNT_API_URL` 可覆盖，`ORCA_W3_LOCALE` zh|en 拼进默认值）。
  - **实测语义（父会话）**：未登录返回 **HTTP 421**（body `No login user found.`）→ 继续等待；登录后返回 JSON。
  - **成功判定**：HTTP 200 且能解析出 `employeeNumber`（工号）或 `uid`；字段来自 W3 门户 `init.js`：`employeeNumber`、`uid`、`displayName`（数组，元素形如 `cn=张三` / `en=zhangsan`，取前缀后 3 字符）、`cn`、`en`、`profile`、`ihrManager`。**其它 4xx/5xx → `login-failed`；200 但缺标识字段 → `account-parse-failed`；网络错误视为瞬时、继续等待（总超时兜底）**。
  - **displayName 规范化**：优先 `cn=` 中文名，其次 `en=`，再平铺 `cn`/`en` 字段；仅 `display_name`/`employee_no` 两项白名单回 renderer，token/cookie/原始 JSON 不出主进程、不落日志。
  - **受信域约束**：登录页与账号接口 URL 必须 http(s)、有 host、无 userinfo，否则「未配置」；轮询响应若最终 URL 跳到其它 origin 一律不采信。
- **总等待**：默认 **120s**（`ORCA_W3_LOGIN_TIMEOUT_MS`，限 5s–10min）；超时/取消/用户关窗都停止轮询、关闭登录窗口并清理 timer；成功立即关窗。
- **不做 URL/Cookie 推定**：打开登录窗口、网页加载成功、Cookie 存在都不算登录完成；只有账号接口 200+可解析才 signed-in。
- **会话与内网复用**：登录所用专用 partition（`persist:` 分区、`internal` 隐藏 profile、不可在设置列表删除）就是后续内置浏览器复用的会话——**本机（`LOCAL_EXECUTION_HOST_ID`）常规新标签与链接访问 `huawei.com` 族（`huawei.com` / `*.huawei.com`）时默认使用该 profile**，外站（如 `github.com`）与空白新标签遵循用户设定的默认配置，不被 W3 覆盖（薄挂载：remote/ssh runtime、显式 session profile、仓库显式绑定、非共享 scope、doc-preview、客户端路由标签不套用）；标签页处于该内部配置时，浏览器工具栏「配置文件」入口显示可读名称（`W3 账户` / `W3 Account`）而非原始 UUID；退出时清该 partition 全部存储（cookies/localstorage/indexdb/serviceworkers/cachestorage + cache），不影响其它 session/profile。
- **验证入口（W3 会话内打开网页）**：已登录状态卡片内仅提供一个固定快捷方式「打开 W3 首页」（旁注域名 `w3.huawei.com`），点击即以 W3 会话打开默认地址 `https://w3.huawei.com/next/index_zh.html`（env `ORCA_W3_SHORTCUT_URL` 可覆盖，但其 host 必须为 `w3.huawei.com` 或显式配置的受信域）。**不做通用 URL 输入框与地址校验面板。** 主进程 `w3Account:openWeb`（无入参）仅在账号接口确认已登录时用**同一专用 partition** 新建强化验证窗口（nodeIntegration=false/contextIsolation=true/sandbox=true/无 preload、拒窗口内新窗口，约 1000×720）；未登录拒绝（`not-signed-in`）且不新建窗口；非受信域一律拒绝；可多次打开，关闭即清理引用。**限制**：验证窗口复用该分区可验证内网访问，但**常规内置浏览器标签仍需在某个工作区内创建**（无工作区无法开普通标签）。
- **保留的边界**：W3 登录成功**不授权** Orca 云（Artifacts/Relay/Skill）；不提取/复制外部浏览器 Cookie；不引入 client_secret/令牌交换（**本方向不需要**）。

**待部署配置（env，不硬编码实际值）**：`ORCA_W3_LOGIN_URL`（默认 `https://w3.huawei.com/next/indexa.html`）、`ORCA_W3_ACCOUNT_API_URL`（默认 zh 账号接口）、`ORCA_W3_LOCALE`（`zh|en`，拼进默认接口）、`ORCA_W3_LOGIN_TIMEOUT_MS`（默认 120000）、`ORCA_W3_SHORTCUT_URL`（「打开 W3 首页」默认 `https://w3.huawei.com/next/index_zh.html`，其 host 成为唯一额外受信快捷域）。URL 非法（非 http(s)/无 host/userinfo）→「未配置」态。**不再需要** `ORCA_W3_CLIENT_ID`/`ORCA_W3_REDIRECT_URI`/`ORCA_W3_AUTHORIZE_URL`/`ORCA_W3_TOKEN_URL`/`ORCA_W3_USERINFO_URL`/`ORCA_W3_SCOPE`/`ORCA_W3_W3_VERSION`（PKCE 实现与配置已删除）。

## 完整用户旅程（主路径）

1. **自动桥接（启动一次 + 周期续期）**：应用启动、首次状态查询为未登录时，自动执行一次会话桥接（后台 headless Chrome 免密 → cookie 移植 → 账号接口确认），**用户零操作**；桥接期间设置页显示「正在从系统浏览器复用登录」。登录确认后进入**周期续期**：把 W3/SPES 会话按约 30 分钟计，每 **25 分钟**主动重跑一次桥接，目标是在会话到期前续上（#915，用户决定，硬编码不提供配置）。续期是**静默**的：不显示「桥接中」，状态、身份和分区未变时不重新广播，也不清理团队群列表缓存。只有账号接口返回 421 才发布未登录，让页面显示常规恢复入口。续期重新确认登录后，页面恢复登录状态。
   - **两种自动桥接都不在用户主动退出后运行**：主动退出按 Orca profile 持久化，退出后重启应用也不会被自动桥接复活；用户再次主动登录（点任一登录入口）即解除该抑制。
   - 周期续期只在**本进程已确认登录过**之后武装，因此从未桥接成功过的机器不会每 25 分钟后台拉起一次 Chrome。
   - 续期与用户操作不并发：有登录窗口或手动桥接在跑时，续期让位并顺延到下一周期。主动退出等待已开始的桥接写入结束后再清理分区。
   - 桥接失败（含启动那次）不再自动重试到成功——由用户决定；但已进入周期续期的会话会按周期继续尝试自愈。
2. **进入**：设置 → W3 Account（原 Orca Account 位置）。
3. **未登录**：居中卡片「欢迎回来 👋」+ 一句说明，主按钮「从系统浏览器复用登录」+ 次按钮「使用华为 W3 登录」（手动兜底）。无账号/密码输入，无其它入口。
4. **打开登录窗口（兜底路径）**：点次按钮后主进程打开 **Orca 内置 W3 登录窗口**（专用 session），页面显示「请在 Orca 登录窗口完成登录」+ 次要「取消登录」。**打开窗口、网页加载成功都不代表登录完成。**
5. **登录完成**：只有**账号接口返回 200 + 可解析出 `employeeNumber`/`uid`** 才进入「登录完成」，随即关闭登录窗口。可信身份返回时显示姓名（`cn=` 中文名）/ 工号；官方成功但缺用户资料时显示「登录完成（未获取用户资料）」，不猜测。角落出现小次要入口「退出登录」。
6. **恢复**：重启 / 重新打开设置页时，对专用 session 做一次账号接口校验：200+可解析 → 登录完成；421 或其它 → 未登录（**不凭窗口/Cookie 判登录**）。桥接移植的 cookie 带 7 天 TTL，重启后无需再次桥接即可恢复登录。运行期间每 25 分钟主动续期（见旅程 1）。7 天 TTL 是本地 cookie 的上限，服务端会话寿命待取证。
7. **失败**：显示简短原因（未配置 / 打开失败 / 超时 / 取消 / 登录未完成 / 身份解析失败 / 桥接失败）+「重试」（重试即再走一次桥接）+「使用华为 W3 登录」手动兜底。
8. **退出**：点「退出登录」→ 确认弹窗 → 确认后关闭登录窗口（若在）、清除该专用 partition 全部存储与本地身份；**不承诺全局 W3 退出**，不影响其它会话/profile。退出成功后按 Orca profile **持久化「用户主动退出」标记**，停止周期续期并抑制启动自动桥接，因此退出跨重启生效、不会被自动登录复活；用户再次主动点任一登录入口即解除抑制。退出前先保存标记，写入失败时保留现有会话并允许重试。清理失败时恢复原标记状态并报告退出失败。

## 行为规则与异常

**状态机**（页面自身状态；身份只在可信返回时使用）：

| 状态                               | 触发                                                                      | 展示                                                                             |
| ---------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 未配置                             | URL 配置非法                                                              | 「登录尚未配置，请联系管理员」；按钮不触发流程                                   |
| 未登录                             | 账号接口 421 / 校验失败                                                   | 欢迎卡片 + 主按钮「从系统浏览器复用登录」+ 次按钮「使用华为 W3 登录」            |
| 桥接中（sync-pending）             | 自动/手动触发桥接、账号接口未 200                                         | 「正在从系统浏览器复用登录」+ 次要「取消」；不重复触发                           |
| 登录中（登录窗口已打开，兜底路径） | 已点手动登录、窗口已开、账号接口未 200                                    | 「W3 登录窗口已打开 · 请在 Orca 登录窗口完成登录」+ 次要「取消登录」；不重复触发 |
| 登录完成（有可信身份）             | **账号接口 200 + 可解析身份**                                             | 姓名 / 工号 + 小次要「退出登录」                                                 |
| 登录完成（未获取用户资料）         | 200 + 有 `employeeNumber`/`uid` 但无姓名/工号可展示                       | 「登录完成（未获取用户资料）」+「退出登录」，**不猜测**                          |
| 失败                               | 桥接失败 / 打开失败 / 超时 / 用户取消或关窗 / 接口 4xx-5xx / 200 解析失败 | 简短原因 + 「重试」（再桥接）+「使用华为 W3 登录」兜底                           |
| 退出确认                           | 点退出                                                                    | 确认弹窗（取消 / 退出）                                                          |

- **登录完成判定**：**只有账号接口 200 + 可解析 `employeeNumber`/`uid` 才进入「登录完成」**；打开登录窗口、网页加载成功、Cookie 存在、URL 到过内网站点，都**不**作为登录完成依据。
- **身份判定**：只有账号接口返回才显示姓名/工号（`displayName` 取 `cn=` 中文名）；否则只显示中性结论，不猜测。
- **会话与内网复用**：登录专用 partition 仅在本机（local host）常规内置浏览器访问 `huawei.com` 族 URL 时作为默认 profile，外站与空白标签沿用用户默认配置（显式 profile/仓库绑定/remote/ssh/doc-preview/客户端路由不套用）；profile 保持 `internal` 隐藏、不可删，工具栏显示可读名称而非 UUID；退出清其存储并撤销默认挂载。
- **内部最小边界（不铺 UI）**：Cookie / 凭据不进 renderer 明文、AI 通道或日志；账号接口只访问受信默认域（可配置但需 http(s)+host 校验，防任意域）；不导入外部浏览器 Cookie；不注入/抓取登录页；TLS 与证书保留现有确认。

**异常与失败**：

| 场景                                                                | 处理                                                                                  |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| URL 配置非法（非 http(s)/无 host/userinfo）                         | 「登录尚未配置，请联系管理员」；不打开空白外网、不猜地址                              |
| 找不到系统 Chrome / Chrome 启动失败 / CDP 端口超时                  | 桥接失败（`chrome-not-found`/`launch-failed`/`debug-port-timeout`），回退手动登录入口 |
| SPES 免密未完成（URL 停在登录页）                                   | 桥接失败（`sso-failed`），回退手动登录入口                                            |
| cookie 读取失败 / 桥接被取消                                        | 桥接失败（`cookie-read-failed`/`aborted`），回退手动登录入口                          |
| 桥接成功但账号接口未确认（421/解析失败）                            | 不假成功：`sync-failed`，回退手动登录入口                                             |
| 登录窗口打开失败                                                    | 「失败：无法打开 W3 登录窗口」+ 重试，不留半成品状态                                  |
| 账号接口 421                                                        | 未登录，**继续轮询**直到 200/超时                                                     |
| 网络错误（接口不可达）                                              | 视为瞬时，继续轮询（总超时兜底）                                                      |
| 其它 4xx/5xx 连续失败                                               | 「失败：W3 会话未完成登录」+ 重试；关窗清理                                           |
| 200 但缺 `employeeNumber`/`uid` / 非 JSON / 超限                    | 「失败：W3 已登录但未读取到有效资料」+ 重试；**不假成功**                             |
| 等待超时（默认 120s，可配） / 用户点「取消登录」 / 用户关闭登录窗口 | 「失败：超时 / 已取消」或回到未登录；清理 timer、关窗                                 |
| 恢复时 421 / 校验失败                                               | 回到未登录（signed-out），不凭 Cookie 判登录                                          |
| 退出失败                                                            | 保持状态并提示，可重试                                                                |

## 验收与衡量

**验收点（需在真实环境核验，文档不宣称通过）**：

1. 账户导航显示 **W3 Account**（取代 Orca Account）；页面为欢迎卡片（主按钮桥接 + 次按钮手动登录），**无账号密码输入、无额外工具栏入口、无会话分区配置**。
2. **会话桥接主路径**：启动时未登录自动执行一次（零操作）；桥接用受控临时 profile headless 系统 Chrome 完成 SPES 免密，不碰用户正在运行的浏览器；移植 cookie 仅 huawei.com 族、session cookie 补 7 天 TTL；**只有账号接口 200 + 可解析身份才进入「登录完成」**，桥接成功但接口未确认不假成功。
3. 登录有「桥接中 / 登录中 / 登录完成 / 失败 / 退出确认」状态；pending 可「取消」；退出需确认，清除专用 partition 存储，仅影响本账户。
4. **重启恢复**：桥接移植的 cookie 重启后仍有效（7 天 TTL），无需再次桥接即可恢复登录。
   4b. **周期续期**：登录确认后每 25 分钟静默重跑一次桥接；续期过程中不显示「桥接中」，状态、身份和分区未变时不重新广播、不清团队群列表缓存。账号接口返回 421 时显示未登录，后续续期恢复登录时同步更新页面。续期只在已确认登录过后武装；有登录窗口或手动桥接在跑时让位顺延。
   4c. **主动退出跨重启生效**：退出成功后启动自动桥接与周期续期都停止，重启应用也不会被自动登录复活；再次主动登录即恢复自动桥接与续期。退出标记写入或清理失败时报告失败，可重试。
5. **内网复用**：登录成功后，本机（local）常规内置浏览器访问 `huawei.com` 族 URL 默认使用 W3 专用 profile，外站（如 GitHub）与空白新标签仍沿用用户默认配置。在常规空白新标签的地址栏首次提交内网地址时，先启用 W3 专用配置，再发出该地址的请求；标签处于 W3 内部配置时工具栏显示可读名称而非原始 UUID；显式 session profile / 仓库绑定 / remote / ssh / doc-preview / 客户端路由不套用；退出后默认撤销并关闭该会话标签。
   5b. **验证入口**：已登录卡片仅提供「打开 W3 首页」固定快捷方式（旁注 `w3.huawei.com`，不做通用 URL 输入）；`w3Account:openWeb` 无入参、默认打开 w3 首页/配置受信域、未登录拒绝、已登录用同一 partition 打开强化验证窗口（可多次）；普通浏览器标签仍需工作区（验证窗口不替代工作区标签）。
6. 页面**不把 W3 会话传给 Orca cloud / Artifacts / Relay**，不出现这些云功能推广，也不声称 W3 登录授权它们。
7. 界面与日志无凭据明文；无外部浏览器 Cookie 导入（桥接读取的是受控临时 Chrome profile 中由 SPES 免密产生的 cookie，非用户浏览器数据）；登录窗口无 Node/preload、sandbox+contextIsolation；账号接口仅受信域；TLS/证书保留现有确认。
8. **证据与边界**：当前运行证据统一见 [STATUS](STATUS.md)及其链接的 PR 主验证评论。内网助手报告的人工检查与独立复验分别记录，不能据源码或自动检查宣称真实登录已通过。

**测试与人工验收**：单测覆盖配置与受信 URL、账号身份响应、持久分区隔离与读回、Cookie 移植、IPC 发送方权限五项数据契约，外加**自动会话调度**（周期续期触发与静默、接口暂不可用、明确失效与恢复、在途续期结束后退出及跨「重启」抑制、主动登录解除抑制、频繁状态查询不顺延续期期限），以注入时钟单测看护边界。首轮 25 分钟触发与主动退出跨重启有 Windows 内网真机记录，见 [STATUS](STATUS.md)。其余登录、取消、退出和超时行为沿上述真实环境判据验证。文档预览不采用 W3 默认会话，退出 W3 后应保持预览打开。

## 取舍与待决问题

**取舍**：

- 采用「替换原 Orca Account 页」而非「新增独立 W3 入口」——用户明确否决额外入口与独立会话管理。
- 登录流程经用户多轮确认：先「复用 OMD W3 后端」→ 再「Orca 直连 W3（PKCE）、端点从 OMD 复用」→（用户实测 404/客户端无效后）改为**内置会话网页登录 + W3 账号接口取身份**，**完全不需要 OAuth client_id / PKCE / client_secret**；PKCE 与 token-store 实现已删除 → 本轮并入 #728：用户判断「每次手动登录完全无价值，除非周期自动登录、用户无感知」，SPES 免密在 Electron 不可行（服务端校验引擎指纹），故主路径改为**受控临时 profile headless 系统 Chrome 会话桥接**（企业策略强制 SPES 扩展进所有 profile，临时 profile 也能免密），手动网页登录降为兜底。
- 不采用「导入/提取用户正在运行的浏览器 Cookie」；桥接读取的是**受控临时 Chrome profile** 中由 SPES 免密新产生的 cookie，不碰用户浏览器数据（无单例锁、无调试端口争用、不复制 profile）。手动兜底路径登录在 Orca 自有专用 session 内完成，W3 门户登录页本身负责凭据交互（不注入、不抓取）。
- 后端 Orca 云模块暂不删，只从 W3 页移除推广，降低回退成本。
- **周期续期（#915）取代原「启动仅此一次」**：原规格把自动桥接限为启动一次、之后一律由用户决定，实测结果是应用常驻时会话在运行中到期、用户无感掉线，直到打开团队设置或 W3 页才发现，且必须重启或手动点一次才恢复。本次按用户决定改为**到期前主动续期**，这正是本文件早前记录的用户判断「每次手动登录完全无价值，**除非周期自动登录、用户无感知**」的落地。
  - 节奏取 **25 分钟硬编码**（会话按约 30 分钟计），不提供 env 配置：用户明确要硬编码，且该值只影响后台 Chrome 拉起频率，不影响身份判定（身份永远只认账号接口）。
  - **已知代价**：每次续期拉起一个 headless 系统 Chrome（约 6s 预热 + 导航至 URL 稳定，典型 10–15s），25 分钟一次即每天约 58 次后台拉起，按每次 10–15 秒估算占空比约 0.7%–1%。用户零可见窗口。
  - **静默而非可见**：续期仅发布实际变化。团队群选择器在 W3 状态更新时清空 OneBox 群列表缓存，重复发布会导致周期性重新分页拉取。
  - **续期失败不报失败**：被续期的会话可能仍然有效，每 25 分钟弹一次失败是噪音；只有账号接口确认会话真的没了才广播 signed-out（诚实状态，而非错误）。

**待决 / 待真实验证**：

1. feature id / 目录名 `w3-account`（已定）。2. 账号接口字段结构（`employeeNumber`/`uid`/`displayName` 数组）**真机已验证**（真实身份返回）。3. SPES 免密桥接、账号接口、openWeb、重启恢复**真机已验证**（Windows 内网真机，2026-11-24）；macOS 路径待验。**W3/SPES 会话的真实 TTL 尚未取证**——25 分钟续期基于「按约 30 分钟计」的用户判断，不是实测值（#854 记录的「约 30 分钟自动续」说的是 welink-cli token，不是 W3 会话）。若日后取证明真实 TTL 远长于 30 分钟，应放宽该节奏以省掉不必要的后台 Chrome 拉起；因已硬编码，调整需改代码重新出包。周期续期的首轮触发已在 Windows 内网真机观测，连续多轮及故障恢复仍待验。4. 成功页只取 `displayName`（`cn=` 规范化）/`employeeNumber` 两项。5. 内网复用已按薄挂载实现（本机 local 默认），普通标签证据及独立复验边界见 STATUS。6. UI 是否彻底移除 Orca 云登录入口（后端模块保留）。
