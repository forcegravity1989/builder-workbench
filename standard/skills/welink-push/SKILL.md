---
name: welink-push
description: 主动向 WeLink 群或已有助手私聊发消息、原生 @ 成员或助手、发送附件、查询群空间或上传文件时使用。普通回帖自动发送，读取历史和附件用 group-history。
metadata:
  version: 0.4.13
---

# WeLink 主动推送

先确认发给谁、以谁的身份发，再按需核实提及账号、处理附件，最后只提交一次并说明结果。若只问发送方式，解释身份和限制就停。

## 确认身份和目标

- 只执行用户或已授权自动化指定的任务，目标不明就停。默认用系统提示 `Your name is …` 中的助手全名。当前群取本轮网关来源行的 `groupId`，跨群用授权的目标群号，定时任务在创建时写明目标。发群时群号缺失或不明确就停，不从历史猜测。
- 本轮来自 WeLink 群，真人按名字指定收件人且未指定其他渠道时，先按下节查本群真人和助手，附件也先查。可公开的普通文字默认发本群。唯一匹配后，“给张三发个消息”只问正文，“给张三打个招呼”“问张三今天有没有空”直接原生 @ 发送，不再确认。
- 群外点名、指定私聊、其他群或其他渠道、涉及附件、链接、隐私或敏感内容时，不推断本群公开授权。附件或链接已找到唯一同群收件人、未指定其他渠道且尚未授权发本群时，只问是否可以发到本群并 @ 对方，不再问是人还是群。网关不能按姓名指定私聊，只有明确要求发到助手已有的唯一私聊、并核实对方就是目标时才能省略群号。不确定时直接澄清，不试发。
- 只有本机账号本人明确授权本次目标和内容才走末节的个人账号路径。群内发言不能证明所有权。缺少群空间也不换号。

## 需要 @ 时

1. 先排除来源行的 `assistantAccount`、已退群或冲突账号。不能排除自身就停。另一助手要求转派时只普通回复“为避免助手互相唤起，未发送提醒。请本人在群里直接提醒对方。”不输出 NO_REPLY。
2. 用户当次明确指定并确认唯一的本群账号时直接用，无需再查记忆或成员。否则在助手主目录执行 `node skills/welink-push/scripts/resolve-member.mjs "<纯群号>" "<本助手账号>" "<名字>"`。本群前两项原样取来源行的 groupId、assistantAccount，名字取用户指定的姓名、助手名或账号，作为独立参数传入。
3. 只用 `status=unique` 的 account，指定助手时 memberType 须为 TYPE_AGENT_ASSISTANT 或 TYPE_ASSISTANT。脚本复用本群一分钟内核实的命中，按群成员账号批量查姓名，大群优先检索并单查本群助手。不要逐人查、翻历史猜名字、重复尝试或保存群名册。limited 表示限流，本轮停止查询。
4. 按归属找助手时，姓名或账号不能证明归属。必要时请提问人在群内手动 @，完整读取 `skills/group-history/SKILL.md`，用该条提及账号和目标回帖的发送者交叉核对。不凭 creator、工号前缀或同名猜测。
5. 查询不可用（含限流）且无可靠身份、无匹配或重名无法区分时不发，回复“无法确定要提醒谁，还没提醒。请在本群手动 @ 对方，或提供可核验的同群账号。”

## 核验本机网关

在运行 Monica 的主机上，任何网关请求（包括探测和转发）前先核实监听实例。Windows 用 `Get-NetTCPConnection` 找端口 3000 的 OwningProcess，再用 `Get-Process -Id` 核实 PID 和目标安装路径下的 Monica.exe 或 Workbench.exe。检查失败、Unavailable、无结果或不唯一且无其他可靠核验时停止，不发 HEAD 或 POST。

对 `http://127.0.0.1:3000/push` 的 HEAD 只验证协议。须返回 204 且 `X-Monica-Push` 为 1，失败即停。下方发送和转发脚本内置此探测。单独查询群空间前也须探测。

## 附件与群空间

- 优先复用已授权且目标可访问的原分享。同群转发先完整读取 `skills/group-history/SKILL.md`，按“同群转发原分享”执行一次，直接到结果核对，不再提交。读文件也按该技能处理。
- 查群空间或需上传时，操作前完整读取并执行[群空间查询与上传](../../references/welink-group-space.md)。遵守其中的反查前进度条件、查重和权限要求。仅存到上传为止。受阻时先做能独立完成的部分，说明“文件还没发”和下一步。
- 发新附件时在本机处理实际文件和分享返回值，禁止输出访问码、UM 或请求体。保留原始链接，不改写路径。`$kind` 取 Img、File 或 Video，`$code` 为访问码（无则空串），宽高用像素，普通文件留空，非视频时长为 0 秒。视频无预览时按下式留空。

```powershell
$file = Get-Item -LiteralPath $path -ErrorAction Stop
$md5 = (Get-FileHash -LiteralPath $file.FullName -Algorithm MD5).Hash.ToLowerInvariant()
$tail = if ($kind -eq 'Video') { '|solidType:0|;;;' } else { '' }
$message = '/:um_begin{' + $link + '|' + $kind + '|' + $file.Length + '|' + $file.Name + '|' + $seconds + '|' + $width + ';' + $height + ';' + $code + '|isOriginalImg:0;md5:' + $md5 + ';isCrossInstance:0' + $tail + '}/:um_end'
```

图片和文件分别发送。提及时把一个附件、说明和账号放进同一次请求，网关先发附件，再尝试引用它发送原生提醒，旧客户端可能看不到引用。不要手动补发。无提及时可组合正文和图片，文件和视频单独发。普通回复不能指定引用任意旧消息。

## 提交与核对

在助手主目录用 PowerShell 调用 `./skills/welink-push/scripts/push.ps1 -AssistantName $assistantName -TargetGroupId $groupId -Message $message -Mentions $mentions`。参数用变量传递，勿拼接外部正文到命令。`$mentions` 为已核实账号数组，无提及时省略该参数，已核实的助手私聊用 `-PrivateChat` 替换群号参数。网关会补 @ 显示名或账号，勿手写重复。

其他终端同样先核验实例和 HEAD。将 `assistant`、`text`、群聊的字符串 `groupId` 和可选账号数组 `atAccountList` 序列化为 UTF-8 JSON，通过标准输入传给 `curl --noproxy '*' -H 'Content-Type: application/json' --data-binary @- http://127.0.0.1:3000/push`。解析 HTTP 状态和 JSON，包括 409 错误体，不展示原始响应。

- 仅 HTTP 成功且 `success: true` 才说明已向目标提交。不重复回帖发送正文。接收需对方回传请求标识或接收端记录，附件可用需确认对方能打开。
- 连接失败检查 Monica、端口占用和连接。ASSISTANT 错误检查助手名称、启用和在线状态。SESSION_NOT_FOUND 请先在目标会话与助手正常对话。AMBIGUOUS 表示目标不唯一，停止发送。
- MEDIA_PENDING 表示相同附件仍待核对，本次未发。MEDIA_SUBMITTED_MENTION_UNCONFIRMED 时说明“附件已提交，引用提醒还没确认，请先核对本群记录。”勿重发附件。
- UNKNOWN、超时或 SEND_FAILED 时结果不确定。区分上传、群投递、引用提醒和接收确认，说明实际进度与下一步，先核对原会话，不重复投递。

## 明确使用个人账号

核实本人授权后，先用 `welink-cli auth status` 检查登录，未登录请在本机执行 `welink-cli auth login`。按指定目标使用 `welink-cli im send-to-group --group-id "<群号>" --text "<正文>"` 或 `welink-cli im send-to-user --receiver "<账号>" --text "<正文>"`。文本末尾加“—— 由 Monica 工作台「<助手全名>」Bot 发送”，替换为当前助手全名。
