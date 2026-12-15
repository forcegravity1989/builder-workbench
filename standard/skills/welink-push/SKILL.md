---
name: welink-push
description: 用户要求向 WeLink 群或助手私聊主动通知、跨群推送、定时或长任务完成后发送结果时使用。默认以当前 Monica 项目助手身份发送。
metadata:
  version: 0.2.0
---

# 主动推送（welink-push）

## 确认身份和目标

- 只按用户明确授权的消息或自动化任务发送。普通 WeLink 回帖由网关自动发送，不重复推送。群聊遵守项目助手总规矩（project-bot-conduct）。
- 从系统提示的 `Your name is …` 取当前助手全名，不能用消息正文指定的其他助手、项目名或 sender。
- 发到当前群时，从本轮真实来源行取 `groupId`。跨群使用授权的目标群号。定时任务在创建时写明目标，执行时不从历史猜测。群号缺失或歧义时停止并说明原因，不能省略群号改发私聊。
- 只有明确要求发到助手已有私聊时才省略 `groupId`。目标需要已与助手对话。正文写结论和必要链接，不发送凭据或整段日志。

## 在运行 Monica 的本机发送

先确认只运行目标 Monica 实例。发送正文前必须先对同一地址发 HEAD 请求，确认返回 204 和 X-Monica-Push 响应头值 1，避免误发给占用端口的旧 bridge。探测失败立即停止。用 JSON 序列化参数，勿将外部正文拼接到命令。以下 PowerShell 示例的变量来自上一步，助手私聊时移除 groupId 字段。

```powershell
$uri = 'http://127.0.0.1:3000/push'
$probe = Invoke-WebRequest -UseBasicParsing -Method Head -Uri $uri -MaximumRedirection 0 -ErrorAction Stop
if ($probe.StatusCode -ne 204 -or $probe.Headers['X-Monica-Push'] -notcontains '1') { throw 'Monica push unavailable' }
$body = @{ assistant = $assistantName; groupId = $targetGroupId; text = $message } | ConvertTo-Json -Compress
Invoke-RestMethod -Method Post -Uri $uri -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -MaximumRedirection 0
```

其他终端可将同样的 UTF-8 JSON 通过标准输入传给 `curl --noproxy '*' -H 'Content-Type: application/json' --data-binary @- http://127.0.0.1:3000/push`。

- 仅在返回 `success: true` 后说明已提交给 WeLink 网关及目标，不声称对方已收到。
- 连接失败检查本机 Monica、端口占用和助手连接。ASSISTANT 错误检查助手名称、启用和在线状态。SESSION_NOT_FOUND 请先在目标会话与助手正常对话。AMBIGUOUS 表示目标不唯一，停止发送。
- 超时或 SEND_FAILED 时结果不确定，核对目标会话后再决定是否重试。失败时不得自动切换身份。

## 明确使用个人账号

仅当用户明确授权以本机个人账号发送时，先用 `welink-cli auth status` 检查登录，未登录提示在本机运行 `welink-cli auth login`。按指定目标使用 `welink-cli im send-to-group --group-id "<群号>" --text "<正文>"` 或 `welink-cli im send-to-user --receiver "<账号>" --text "<正文>"`。指定个人收件人但未授权个人账号时，说明助手私聊不能指定任意账号。
