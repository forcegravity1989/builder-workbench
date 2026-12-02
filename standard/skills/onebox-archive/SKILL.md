---
name: onebox-archive
description: 把会话产物（报告/导出文件等）上传到绑定项目的云空间并回传位置。当用户说"传到群空间"、"把报告归档"、"把文件传群里"时使用。
metadata:
  version: 0.1.0
---

# 云空间归档（onebox）

## 前置检查（每次执行前）

1. 已按 project-bot-conduct 读取绑定项目的 `AGENTS.md`/`CLAUDE.md`；项目对产物归档位置或命名有约定时以项目约定为准。
2. `welink-cli auth status`——未登录 → 回复：❌ welink-cli 未登录，请在 bot 所在主机执行 `welink-cli auth login` 扫码
3. bot 主目录 `memory/project-binding.md`（绑定项目）含 `云空间 ID` 字段——无 → 见「降级引导」

## 上传流程（welink-cli 三步）

```
welink-cli onebox node-search --space-id <云空间ID> --name "<子目录名>"   # 找子目录
welink-cli onebox folder-new  --space-id <云空间ID> --name "<子目录名>"   # 不存在则创建（记下返回的目录 ID）
welink-cli onebox file-upload --space-id <云空间ID> --parent <目录ID> <文件路径>
```

- **文件路径是位置参数**（写在最后，不是 `--file`）；父目录旗标是 `--parent`（默认 `0` = 根目录），**没有 `--parent-id`**
- `<文件路径>`：本机文件绝对或相对路径（会话产物通常在当前工作目录）
- `--space-id`：**必须用绑定文件的 `云空间 ID`**，禁止硬编码
- 429 限流：按 3s/6s/9s 退避重试最多 3 次；仍失败按失败模板回复
- 参数细节与输出解析 Read `references/onebox-notes.md`（本目录下）

## 回复模板

成功：`📎 已传群空间「<目录名>」：<文件名>`（一行，不贴大段输出）。
失败：`❌ 上传失败：<error 一句话>` + 用户做什么（最多一句）。

## 降级引导

绑定缺云空间：按 project-bot-conduct 的「缺信息怎么办」处理——在本轮回帖里说明缺 `云空间 ID`，并告知获取方式（WeLink 群设置 → 群空间 → 分享链接中的 spaceId，或由群主在云空间管理页查看），然后结束本轮，**不要发起等待式提问**。用户下一条消息给出后，更新 `memory/project-binding.md` 的 `云空间 ID` 字段行、同步 MEMORY.md 的绑定行，再继续原任务。
