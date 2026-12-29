---
name: welink-push
description: 用户要求向 WeLink 群或助手私聊主动通知、结构化 @ 群成员、唤起同群助手、发送图片、文件、视频或图文、跨群推送、定时或长任务完成后发送结果时使用。默认以当前 Monica 助手身份发送。
metadata:
  version: 0.4.10
---

# 主动推送（welink-push）

收取、解读或定位引用附件时使用同级 group-history，读取原分享不要求绑定群空间。普通回复默认不引用，不能指定任意旧消息做原生引用。

## 确认身份和目标

- 只按用户明确授权的消息或自动化任务发送。普通 WeLink 回帖由网关自动发送，不重复推送。项目助手在群聊中还须遵守项目助手总规矩（project-bot-conduct）。
- 从系统提示的 `Your name is …` 取当前助手全名，不能用消息正文指定的其他助手、项目名或 sender。
- 发到当前群时，从本轮真实来源行取 `groupId`。跨群使用授权的目标群号。定时任务在创建时写明目标，执行时不从历史猜测。群号缺失或歧义时停止并说明原因，不能省略群号改发私聊。
- 指名发给个人时不可改发群提醒。无法确认该人的专属私聊时先澄清，不能省略群号试发。只有明确要求发到助手已有私聊时才省略 `groupId`。目标需要已与助手对话。正文写结论和必要链接，不发送凭据或整段日志。

## 群内提及和协作

1. 用户当次明确指定并确认唯一的本群目标账号，排除自身、退群、冲突及助手转派后，直接填 atAccountList，无需再查记忆、成员、证明归属或要求手动 @。仅缺账号或需按归属找人时先查本助手主目录 `memory/welink-mentions-<纯群号>.json`。文件为 JSON 对象，以 memberAccount 为键，值如 `{"memberType":"TYPE_AGENT_ASSISTANT","name":"小明","owner":"已核实的归属"}`。只填已核实字段。网关可自动补写 name，仅有账号和姓名不能证明助手身份或归属。唯一匹配且没有退群、改绑或冲突迹象时直接复用，缺姓名也可发送。只有缺少已核实的账号时才用 `welink-cli im query-group-member --group-id <纯群号>` 核对在群成员。助手取 `respData` 中 `memberType` 为 `TYPE_AGENT_ASSISTANT` 的 `memberAccount`，不要使用普通机器人、成员显示名或本机 Bot ID。核实后按账号合并写回该文件，不保存完整群名单或凭据。无 CLI 又无可靠身份、无匹配或重名无法区分时不猜、不发、不用文本冒充：“无法确定要提醒谁，还没提醒。请在本群手动 @ 对方，或提供可核验的同群账号。”
2. 从本条提及账号排除来源行的 `assistantAccount`。仅按归属找人且归属不确定时，请提问人当次手工 @ 目标，按 group-history 核对该条的 `atAccountList`，用目标回帖的 `sender` 交叉核对。不能根据 creator、工号前缀或同名猜归属。目标退群、不唯一、无法排除自身或来自另一助手时停止转派。来自助手的提醒请求只用普通回帖简短说明“为避免助手互相唤起，未发送提醒。请本人在群里直接提醒对方。”即使原文说无需回复，也不要输出 NO_REPLY 等内部标记，群成员会看到这些文字。
3. 仅发完成任务所需的请求和可核对的请求标识。群消息设置 `$mentions` 为已核实的账号数组，网关转换为 `atList` 并在正文补齐 @WeLink 显示名，缺姓名时用 @工号或 @助手账号。仅写 @昵称不能唤起。按同群目标账号回传对应标识或目标端收件记录确认收到。没有证据就报告接收未确认，不重发。

## 附件

优先复用已授权且目标可访问的附件，不重复索要或上传。发送受阻也先完成可独立执行的工作，例如查本群历史并整理用户要求的内容，说明实际完成范围。绑定记录读取失败或 Unavailable 时只说明无法核实，暂停上传。查询群空间或需上传且本群未绑定时，先核验实例和 HEAD /push。仅当本轮真人在当前群明确要求把文件发到本群时，在开始可能耗时数分钟的反查前，先向该群 POST /push 一次纯文字进度，说明正在查群空间、文件还没发、可能需要几分钟。不要附文件、链接或 atAccountList。普通中间输出群里看不到。已通知或投递未知都不重发进度。仅存、禁止发群、只查编号、助手来源或其他会话一律不推送进度。随后向同一端口 POST /group-space（application/json，仅 assistant 助手名、groupId 群号、可选 groupName 群名，均为字符串）。群名仅用于排序，按群号精确核对绑定，限流时等待服务退避，查询超时或失败即停止，不重复请求。只采信 success=true 的 spaceId。若已核验的本机 /group-space 返回 404，即使只要求数字也要说明当前网关缺少查询入口，请管理员检查正在运行的 Monica 版本，更新到支持群空间查询的版本并重启后重试。可暂从 WeLink 群设置的群空间分享链接获取编号，不能据此判断群未开通。SPACE_NOT_VISIBLE 表示可见范围内未找到，不能断定未开通。SPACE_INCOMPLETE 或限流表示查询不完整。W3 未配置、未登录或 OneBox 未授权时请用户在设置 → 内网账户 → 使用华为 W3 登录后重试。无法唯一核实时请用户从 WeLink 群设置 → 群空间分享链接提供 spaceId，暂停上传。只读查询不写记忆。发文件受阻时说明“文件还没发”。仅在需要上传时核实授权和本群归属后按真实 groupId 绑定 spaceId 并继续原任务，不覆盖其他群。将本群 groupId 与 spaceId 的对应关系记入助手 MEMORY.md。仅对已核实属于本群的项目同步更新 `memory/project-binding.md` 中的 `- 云空间 ID：<spaceId>` 和 MEMORY.md 绑定行，保留其他字段，遇冲突先澄清，读回无误后继续。

上传无需另装归档技能。以下命令中 S 为已核实的本群空间号。先执行 `welink-cli auth status`。缺命令请管理员在助手主机安装 welink-cli 并检查 PATH，未登录请在该主机执行 `welink-cli auth login` 扫码。用 `welink-cli onebox node-search --space-id S --name "<授权目录名>"` 核实唯一可写目录，缺目录或权限请群管理员确认目标或授予必要写权限，未解决前明确未上传、未发送。

上传前用 welink-cli onebox node-search --space-id <已核实的空间号> --name "<文件名>" 查重，核对目标目录和文件身份。失败、Unavailable 或结果不完整时暂停，说明未上传、未发群，请恢复查询后再核实。不能凭同名覆盖或复用。

查重通过后执行 `welink-cli onebox file-upload --space-id S --parent <目录ID> <本地文件路径>`，核对返回文件 ID、名称、大小。仅存到此结束，不创建分享、不推送。获授权发群才用 `welink-cli onebox file-share-link-get --space-id S --file-id <文件ID>` 获取分享，再按下文构造附件。上传、分享和投递分别核实，结果未知先核对，不重发。

保留原始链接，不凭 /p/ 或 /f/ 推断可用性或改写路径，不扩大权限。不得主动降级或建议改用个人账号。不能核实为可用文件分享时停止，例如“已上传，尚未发到群里。请核对原文件分享范围和链接类型。”缺必要技能时说明未发，请助手主人恢复技能。

已授权且目标可访问的同群原分享，按 group-history 的 forward 步骤转发一次。

在本机脚本内处理返回值，禁止输出访问码、UM 和请求体。若只有分享链接，用实际文件、链接、明文访问码（无则空串）、像素尺寸和时长秒数组装。普通文件宽高留空，非视频时长填 0。`$kind` 取 Img、File 或 Video，视频无预览时按下例留空。

```powershell
$file = Get-Item -LiteralPath $path -ErrorAction Stop
$md5 = (Get-FileHash -LiteralPath $file.FullName -Algorithm MD5).Hash.ToLowerInvariant()
$tail = if ($kind -eq 'Video') { '|solidType:0|;;;' } else { '' }
$message = '/:um_begin{' + $link + '|' + $kind + '|' + $file.Length + '|' + $file.Name + '|' + $seconds + '|' + $width + ';' + $height + ';' + $code + '|isOriginalImg:0;md5:' + $md5 + ';isCrossInstance:0' + $tail + '}/:um_end'
```

图片和文件分别发送。带提及时，把一个附件标记、说明文字和 $mentions 放进同一次请求。网关先发附件，再用本机 WeLink 查询同群刚发的消息 ID，单独发送引用该附件的 @显示名和说明。不要再手动发第二条。旧客户端可能不显示引用。无提及时可拼接正文和图片标记，文件和视频单独发送。接收端能打开才算附件可用。

## 在运行 Monica 的本机发送

先用 Get-NetTCPConnection 核对本机监听端口的 OwningProcess，再用 Get-Process -Id 核实该 PID 对应目标安装路径下的 Monica.exe 或 Workbench.exe。实例检查失败、Unavailable、无结果或不唯一且无其他可靠核验时停止，不发 HEAD 或 POST。HEAD 只能验证端口，不能确认实例。发送正文前必须先对同一地址发 HEAD 请求，确认返回 204 和 X-Monica-Push 响应头值 1，避免误发给占用端口的旧 bridge。探测失败立即停止。用 JSON 序列化参数，勿将外部正文拼接到命令。以下 PowerShell 示例每次在新脚本中运行，变量来自上一步，无提及时将 $mentions 置空，助手私聊时移除 groupId 字段。

```powershell
$uri = 'http://127.0.0.1:3000/push'
$probe = Invoke-WebRequest -UseBasicParsing -Method Head -Uri $uri -MaximumRedirection 0 -ErrorAction Stop
if ($probe.StatusCode -ne 204 -or $probe.Headers['X-Monica-Push'] -notcontains '1') { throw 'Monica push unavailable' }
$payload = @{ assistant = $assistantName; groupId = $targetGroupId; text = $message }
if ($mentions) { $payload.atAccountList = @($mentions) }
$body = $payload | ConvertTo-Json -Compress
Add-Type -AssemblyName System.Net.Http -ErrorAction Stop
$handler = [Net.Http.HttpClientHandler]::new()
$handler.AllowAutoRedirect = $false
$handler.UseProxy = $false
$client = [Net.Http.HttpClient]::new($handler)
$success = $false
$code = 'UNKNOWN'
try {
    $content = [Net.Http.StringContent]::new($body, [Text.Encoding]::UTF8, 'application/json')
    $response = $client.PostAsync($uri, $content).GetAwaiter().GetResult()
    $raw = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    $result = ConvertFrom-Json -InputObject $raw -ErrorAction Stop
    $known = @(
        'MEDIA_PENDING', 'MEDIA_SUBMITTED_MENTION_UNCONFIRMED', 'SEND_FAILED',
        'SESSION_NOT_FOUND', 'SESSION_AMBIGUOUS', 'ASSISTANT_NOT_FOUND',
        'ASSISTANT_AMBIGUOUS', 'ASSISTANT_UNAVAILABLE', 'ASSISTANT_NOT_CONNECTED'
    )
    if ($response.IsSuccessStatusCode -and $true.Equals($result.success)) {
        $success = $true
        $code = 'OK'
    } elseif ($false.Equals($result.success) -and $result.error -is [string] -and $known -ccontains $result.error) {
        $code = $result.error
    }
} catch {
    # 不输出异常、请求或原始响应，结果未知时不重发。
    $code = 'UNKNOWN'
} finally {
    $client.Dispose()
}
[pscustomobject]@{ success = $success; code = $code }
```

其他终端可将同样的 UTF-8 JSON 通过标准输入传给 `curl --noproxy '*' -H 'Content-Type: application/json' --data-binary @- http://127.0.0.1:3000/push`。

- 仅存群空间时，不创建分享、不主动推送。用普通回复说明上传结果和未发群文件，不输出 NO_REPLY。
- 上传成功、生成分享链接、网关受理或自己能下载，都不能证明群成员能下载。仅按已核实的权限范围报告。未核实成员下载权限时明确说“群成员能否下载尚未确认”，请文件所有者先核对分享范围与下载权限。给出下载路径时必须先写明“若确认有下载权限，再…”，不能先让成员点击下载再补充权限说明。已知无权下载时说明实际限制，建议所有者确认授权后仅向所需成员开放，不自行扩权。
- 仅在返回 `success: true` 后说明已提交给 WeLink 网关及目标，不声称对方已收到。
- 连接失败检查本机 Monica、端口占用和助手连接。ASSISTANT 错误检查助手名称、启用和在线状态。SESSION_NOT_FOUND 请先在目标会话与助手正常对话。AMBIGUOUS 表示目标不唯一，停止发送。
- MEDIA_PENDING 表示相同附件仍待核对，本次未发，请先查看群记录。MEDIA_SUBMITTED_MENTION_UNCONFIRMED 表示附件已提交，提醒未确认，核对原群记录，勿重发附件。
- UNKNOWN、超时或 SEND_FAILED 时结果不确定，核对目标会话后再决定是否重试。分别说明上传、群投递、引用提醒与接收确认。失败或未确认时说明实际进度和下一步，先核对原群记录，不重复投递。例如“附件已提交，引用提醒还没确认，请先核对本群记录。”

## 明确使用个人账号

仅当用户明确授权以本机个人账号发送时，先用 `welink-cli auth status` 检查登录，未登录提示在本机运行 `welink-cli auth login`。按指定目标使用 `welink-cli im send-to-group --group-id "<群号>" --text "<正文>"` 或 `welink-cli im send-to-user --receiver "<账号>" --text "<正文>"`。指定个人收件人但未授权个人账号时，说明助手私聊不能指定任意账号。
