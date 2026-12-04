# 预订与恢复

> 单场订会、按例会配置订会，或上次订会中断后续跑之前完整读取。命令变化时更新。

## 登录

在 Bot 执行机运行 `welink-cli auth status`。`User Token` 有效才继续。`EXPIRED` 按未登录处理。命令不存在或登录失效时，请人在这台执行机用 Monica 的「设置 → 集成 → WeLink」安装或登录，准备好后再查一次。

## 与会人

每个人都先搜索，再决定能不能加入：

```bash
welink-cli search person --text "<姓名或工号>"
```

- 结果必须能唯一对上这个人。对不上就问，不猜。
- 提交给 `--meeting-user-list` 和议题成员的标识是搜索结果里的 `w3account`。
- 只有 `welinkId`、没有 `w3account` 的人写进预览，并说明不会加入。在补上 `w3account` 或用户明确去掉这个人之前，不订会。
- 预览里的人数就是即将提交的人数。建会响应里的 `meetingUsers` 必须能对上每一个 `w3account`，并且每一条都有非空的 `userId`。只有账号、没有 `userId`，和名单里少人一样，都算没加入。少人、没有与会人列表，或有人没有 `userId` 时，停止议题和群通知，报出缺的人。会议已经创建就不要再订一场。

## 单场订会

1. 预览主题、起止时间、时区和与会人（姓名加 `w3account`）。用户确认这份预览后才执行。
2. 创建一次：

```bash
welink-cli meeting create --subject "<主题>" --start-time <开始毫秒> --end-time <结束毫秒> --meeting-user-list <w3account...>
```

3. 用返回的 `meetingId` 读 `welink-cli meeting info --meeting-id <meetingId>`，核对时间、会议号和入会链接。对人展示会议号。入会链接取 `jumpUrls` 里 `type=basic` 的地址，没有则用 `summary`。
4. 创建响应中断或结果不明时，先看本次输出和 `welink-cli meeting list`，按主题、时间和组织者找候选，再用 `meeting info` 核对。有歧义或还对不上时，请用户到 WeLink 确认，不要重试创建。已经知道 `meetingId` 时只读这一场。

AI 听随视频会议创建默认开启，预览里提一句即可。

## 例会订会

例会配置必须已经是 `active`，并且每名与会人都有 `w3account`。先预览，不写外部系统：

```bash
node "<本技能目录>/scripts/prep-command.mjs" <配置ID> [--date YYYY-MM-DD] [--location "<房间名>"]
```

预览包含日期、时间、与会人、固定议题、群通知正文和确认码。`--location` 只写进当次记录和通知。用户确认这张没变过的预览后：

```bash
node "<本技能目录>/scripts/prep-command.mjs" <配置ID> [--date YYYY-MM-DD] [--location "<房间名>"] --execute --confirm <确认码>
```

命令按顺序创建会议、录入固定议题、发送群通知，并在每步后写入 `~/.workbench/welink-meeting/meetings/<配置ID>/<日期>/state.json`。把回执里的 `meetingId`、时间和入会链接告诉用户。

同一张预览中途失败时，直接重跑同一条执行命令。已完成的步骤会跳过。状态是「结果不确定」或建会已经成功但与会人不全时，先核对 WeLink 里的这一场，不要再订。

群通知使用 meeting info 实际读回的入会地址，回执展示 receipt 中的时间和链接。会议号有明确返回时展示；接口未返回时说明，并单独提供会议 ID 供查询。读回失败时保留会议，核对后续跑。若进程异常退出留下 execution.lock，先确认记录的进程已退出并核对当次 state.json 和远端结果，再移除该场会议的锁。结果不确定的写操作须人工核实。
