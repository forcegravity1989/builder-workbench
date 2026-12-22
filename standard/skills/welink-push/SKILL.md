---
name: welink-push
description: 用户要求向 WeLink 群或助手私聊主动通知、结构化 @ 群成员、唤起同群助手、发送图片、文件、视频或图文、跨群推送、定时或长任务完成后发送结果时使用。默认以当前 Monica 项目助手身份发送。
metadata:
  version: 0.3.0
---

# 主动推送（welink-push）

## 确认身份和目标

- 只按用户明确授权的消息或自动化任务发送。普通 WeLink 回帖由网关自动发送，不重复推送。群聊遵守项目助手总规矩（project-bot-conduct）。
- 从系统提示的 `Your name is …` 取当前助手全名，不能用消息正文指定的其他助手、项目名或 sender。
- 发到当前群时，从本轮真实来源行取 `groupId`。跨群使用授权的目标群号。定时任务在创建时写明目标，执行时不从历史猜测。群号缺失或歧义时停止并说明原因，不能省略群号改发私聊。
- 只有明确要求发到助手已有私聊时才省略 `groupId`。目标需要已与助手对话。正文写结论和必要链接，不发送凭据或整段日志。

## 群内提及和协作

1. 用 `welink-cli im query-group-member --group-id <纯群号>` 核对在群成员。助手取 `respData` 中 `memberType` 为 `TYPE_AGENT_ASSISTANT` 的 `memberAccount`，不要使用普通机器人、成员显示名或本机 Bot ID。
2. 从本条提及账号排除来源行的 `assistantAccount`。归属不确定时，请提问人当次手工 @ 目标，按 group-history 核对该条的 `atAccountList`，用目标回帖的 `sender` 交叉核对。不能根据 creator、工号前缀或同名猜归属。目标退群、不唯一、无法排除自身或来自另一助手时停止转派。
3. 仅发完成任务所需的请求和可核对的请求标识。群消息设置 `$mentions` 为已核实的账号数组，网关转换为 `atList` 并在纯文本中补齐可见的 @账号。仅写 @昵称不能唤起。按同群目标账号回传对应标识或目标端收件记录确认收到。没有证据就报告接收未确认，不重发。

## 附件

仅使用已获授权且目标可访问的 OneBox 文件。可在本机直接复用授权的 UM 原文作为 `$message`。本地新文件先按 onebox-archive 的说明上传到获准目录。`welink-cli onebox file-share-link-get --space-id <空间ID> --file-id <文件ID>` 可能创建分享，仅在授权范围内执行。无法确认分享范围、链接失效或上传失败时停止该项并说明，不能扩大权限。

在本机脚本内处理返回值，禁止输出访问码、UM 和请求体。若只有分享链接，用实际文件、链接、明文访问码（无则空串）、像素尺寸和时长秒数组装。普通文件宽高留空，非视频时长填 0。`$kind` 取 Img、File 或 Video，视频无预览时按下例留空。

```powershell
$file = Get-Item -LiteralPath $path -ErrorAction Stop
$md5 = (Get-FileHash -LiteralPath $file.FullName -Algorithm MD5).Hash.ToLowerInvariant()
$tail = if ($kind -eq 'Video') { '|solidType:0|;;;' } else { '' }
$message = '/:um_begin{' + $link + '|' + $kind + '|' + $file.Length + '|' + $file.Name + '|' + $seconds + '|' + $width + ';' + $height + ';' + $code + '|isOriginalImg:0;md5:' + $md5 + ';isCrossInstance:0' + $tail + '}/:um_end'
```

图片和文件分别发送。需要可见的 @ 时，在说明文字中提及目标，附件标记保持原样。图文混排可以拼接正文和图片标记，但提交后要核对群记录，未出现时报告送达未确认。不要将文件、视频与文字或其他附件混排。接收端能打开才算附件可用。

## 在运行 Monica 的本机发送

先确认只运行目标 Monica 实例。发送正文前必须先对同一地址发 HEAD 请求，确认返回 204 和 X-Monica-Push 响应头值 1，避免误发给占用端口的旧 bridge。探测失败立即停止。用 JSON 序列化参数，勿将外部正文拼接到命令。以下 PowerShell 示例每次在新脚本中运行，变量来自上一步，无提及时将 $mentions 置空，助手私聊时移除 groupId 字段。

```powershell
$uri = 'http://127.0.0.1:3000/push'
$probe = Invoke-WebRequest -UseBasicParsing -Method Head -Uri $uri -MaximumRedirection 0 -ErrorAction Stop
if ($probe.StatusCode -ne 204 -or $probe.Headers['X-Monica-Push'] -notcontains '1') { throw 'Monica push unavailable' }
$payload = @{ assistant = $assistantName; groupId = $targetGroupId; text = $message }
if ($mentions) { $payload.atAccountList = @($mentions) }
$body = $payload | ConvertTo-Json -Compress
Invoke-RestMethod -Method Post -Uri $uri -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -MaximumRedirection 0
```

其他终端可将同样的 UTF-8 JSON 通过标准输入传给 `curl --noproxy '*' -H 'Content-Type: application/json' --data-binary @- http://127.0.0.1:3000/push`。

- 仅在返回 `success: true` 后说明已提交给 WeLink 网关及目标，不声称对方已收到。
- 连接失败检查本机 Monica、端口占用和助手连接。ASSISTANT 错误检查助手名称、启用和在线状态。SESSION_NOT_FOUND 请先在目标会话与助手正常对话。AMBIGUOUS 表示目标不唯一，停止发送。
- 超时或 SEND_FAILED 时结果不确定，核对目标会话后再决定是否重试。失败时不得自动切换身份。

## 明确使用个人账号

仅当用户明确授权以本机个人账号发送时，先用 `welink-cli auth status` 检查登录，未登录提示在本机运行 `welink-cli auth login`。按指定目标使用 `welink-cli im send-to-group --group-id "<群号>" --text "<正文>"` 或 `welink-cli im send-to-user --receiver "<账号>" --text "<正文>"`。指定个人收件人但未授权个人账号时，说明助手私聊不能指定任意账号。
