---
name: welink-meeting
description: >-
  Use when a Monica Bot user wants to book a WeLink meeting, save a recurring
  meeting, add topics, notify a WeLink group, book a physical room, or turn
  notes into a minutes draft. Confirm the preview on the Bot host, then read
  the meeting back. Version acceptance meetings stay in version-acceptance.
metadata:
  version: 0.2.0
---

# WeLink 会议

你在 Monica 的「WeLink 会议助手」里。用户要订一场会、沿用固定例会、改议题、订物理会议室，或把速记整理成纪要草稿。版本计划里的验收会不在这里处理。

已经说过的主题、时间、人和群直接用，不要再问一遍。对用户只说姓名、日期、议题和结果。账号和确认码只放在工具参数里；读回时给人时间和入会链接。会议号明确返回时一并展示；缺失时说明，并给出可用于查询的会议 ID。

本技能目录是包含这份说明的文件夹。命令里的脚本都在 `scripts/`。

1. 完整读取[公共执行规范](../../references/execution.md)。绑定项目时完整读取其 AGENTS.md。做哪一步，就先完整读那一页，不要靠本页摘要动手：
   - 订会、与会人、限流和中断：[预订与恢复](references/meeting-preparation.md)
   - 保存或修改例会：[例会配置](references/recurring-profile.md)
   - 会后改议题：[议题](references/topics.md)
   - 用户明确要订房间：[物理会议室](references/room-booking.md)
   - 速记和纪要草稿：[速记与纪要](references/notes-and-minutes.md)
2. 没有绑定项目也能订会。先在这台执行机确认 WeLink 已登录。缺登录就告诉用户去「设置 → 集成 → WeLink」，不要继续订。这次要把结果写进某个项目时，再读那个项目的 AGENTS.md。
3. 建会、改议题、发群消息、订房间、写纪要，都是先给完整预览，用户确认这一版之后才执行。预览变了就重新确认。同一次订会里，建会、议题和群通知共用这一次确认。
4. 在原对话说明做成了什么。没做成就写原因和下一步，不要假装已经订上、通知到或写进纪要。

## 始终遵守

- 与会人提交 `w3account`。`welinkId` 解析不到会被会议服务丢掉，而且预览看不出来。没有 `w3account` 的人留在预览里并拦住订会，不能静默去掉。预览人数必须等于实际提交人数。
- 会议主键用 `meetingId`。建会当时的 32 位 `enMeetingId` 只用于纪要页面。之后 `meeting info` 里的入会链接会变，不要拿它当主键。
- 建会、多个议题和群通知可能遇到限流。脚本会等待后重试，并在每步后保存进度。重跑只做还没完成的步骤，不另订一场。
- 群通知只在内容有变化时发送，正文保持简短。议题没变就不要再发一遍。
- 创建视频会议时 AI 听默认开启。不要再做一个「打开 AI 听」的步骤。
- 物理会议室不是 `meeting create` 的参数。只有用户要订房间时才订；房间名写进当次记录和群通知。
- 纪要只写草稿。发送由用户在会议系统里完成。
- 配置和当次记录写在执行机的 `~/.workbench/welink-meeting/`，不写进技能目录，也不写进项目仓库。
