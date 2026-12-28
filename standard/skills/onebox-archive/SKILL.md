---
name: onebox-archive
description: 把会话产物（报告/导出文件等）上传到绑定项目的云空间并回传位置。当用户说"传到群空间"、"把报告归档"、"把文件传群里"时使用。
metadata:
  version: 0.1.2
---

# 云空间归档（onebox）

## 前置检查（每次执行前）

发群先按 welink-push 判断能否复用，需上传时先检查本群绑定，再检查登录。优先复用已授权且目标可访问的附件，不重复索要或上传。发送受阻也先完成可独立执行的工作，例如查本群历史并整理用户要求的内容，说明实际完成范围。绑定记录读取失败或 Unavailable 时只说明无法核实，暂停上传。查询群空间或需上传且本群未绑定时，按 welink-push 核验实例和 HEAD /push 后，向同一端口 POST /group-space（application/json，仅 assistant 助手名、groupId 群号、可选 groupName 群名，均为字符串）。群名仅用于排序，按群号精确核对绑定，可能需要数分钟，勿并发重试。只采信 success=true 的 spaceId。若已核验的本机 /group-space 返回 404，即使只要求数字也要说明当前网关缺少查询入口，请管理员检查正在运行的 Monica 版本，更新到支持群空间查询的版本并重启后重试。可暂从 WeLink 群设置的群空间分享链接获取编号，不能据此判断群未开通。SPACE_NOT_VISIBLE 表示可见范围内未找到，不能断定未开通。SPACE_INCOMPLETE 或限流表示查询不完整。W3 未配置、未登录或 OneBox 未授权时请用户在设置 → 内网账户 → 使用华为 W3 登录后重试。无法唯一核实时请用户从 WeLink 群设置 → 群空间分享链接提供 spaceId，暂停上传。只读查询不写记忆。发文件受阻时说明“文件还没发”。仅在需要上传时核实授权和本群归属后按真实 groupId 绑定 spaceId 并继续原任务，不覆盖其他群。

1. 已按 project-bot-conduct 读取绑定项目的 `AGENTS.md`/`CLAUDE.md`；项目对产物归档位置或命名有约定时以项目约定为准。
2. `welink-cli auth status`——未登录 → 回复：❌ welink-cli 未登录，请在 bot 所在主机执行 `welink-cli auth login` 扫码
3. 核实本群记录或本群项目的云空间 ID，禁止沿用其他群的项目空间。

## 上传流程（welink-cli 三步）

```
welink-cli onebox node-search --space-id <云空间ID> --name "<子目录名>"   # 找子目录
welink-cli onebox folder-new  --space-id <云空间ID> --name "<子目录名>"   # 不存在则创建（记下返回的目录 ID）
welink-cli onebox file-upload --space-id <云空间ID> --parent <目录ID> <文件路径>
```

- **文件路径是位置参数**（写在最后，不是 `--file`）；父目录旗标是 `--parent`（默认 `0` = 根目录），**没有 `--parent-id`**
- `<文件路径>`：本机文件绝对或相对路径（会话产物通常在当前工作目录）
- `--space-id`：**必须用核实后的绑定 ID**，禁止硬编码
- 429 限流：按 3s/6s/9s 退避重试最多 3 次；仍失败按失败模板回复
- 参数细节与输出解析 Read `references/onebox-notes.md`（本目录下）

## 回复模板

成功：`📎 已传群空间「<目录名>」：<文件名>`（一行，不贴大段输出）。
失败：`❌ 上传失败：<error 一句话>` + 用户做什么（最多一句）。

上传成功、生成分享链接、网关受理或自己能下载，都不能证明群成员能下载。仅按已核实的权限范围报告。未核实成员下载权限时明确说“群成员能否下载尚未确认”，建议在群空间检查文件分享权限，不擅自扩大权限。
上传只表示归档。要求发群时继续按 welink-push 投递，缺技能时说明仅已上传、尚未发群，请助手主人恢复技能，不建议改用个人账号。

## 补充绑定

缺绑定时按上述引导回帖并结束本轮，不发起等待式提问。用户补充后，将本群 groupId 与 spaceId 的对应关系记入助手 MEMORY.md。仅对已核实属于本群的项目同步更新 `memory/project-binding.md` 中的 `- 云空间 ID：<spaceId>` 和 MEMORY.md 绑定行，保留其他字段，遇冲突先澄清，读回无误后继续。
