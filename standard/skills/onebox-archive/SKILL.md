---
name: onebox-archive
description: 把会话产物（报告/导出文件等）上传到绑定项目的云空间并回传位置。当用户说"传到群空间"、"把报告归档"、"把文件传群里"时使用。
metadata:
  version: 0.1.1
---

# 云空间归档（onebox）

## 前置检查（每次执行前）

发群先按 welink-push 判断能否复用，需上传时先检查本群绑定，再检查登录。优先复用已授权且目标可访问的附件，不重复索要或上传。发送受阻也先完成可独立执行的工作，例如查本群历史并整理用户要求的内容，说明实际完成范围。绑定记录读取失败或 Unavailable 时只说明无法核实，暂停上传。仅确认需上传且本群未绑定时回复：“文件还没发，本群尚未绑定群空间。请从 WeLink 群设置 → 群空间 → 分享链接中取 spaceId，或请群主查看。只发 ID 即可。”核实授权和本群归属后按真实 groupId 绑定 spaceId 并继续原任务，不覆盖其他群。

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

上传只表示归档。要求发群时继续按 welink-push 投递，缺技能时说明仅已上传、尚未发群，请助手主人恢复技能，不建议改用个人账号。

## 补充绑定

缺绑定时按上述引导回帖并结束本轮，不发起等待式提问。用户补充后，将本群 groupId 与 spaceId 的对应关系记入助手 MEMORY.md。仅对已核实属于本群的项目同步更新 `memory/project-binding.md` 中的 `- 云空间 ID：<spaceId>` 和 MEMORY.md 绑定行，保留其他字段，遇冲突先澄清，读回无误后继续。
