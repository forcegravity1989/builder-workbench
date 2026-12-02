---
name: codehub-issues
description: 在绑定项目的 CodeHub 仓库提单/查单/管单。当用户说"提个issue"、"查下open的单"、"#42 什么状态"、"把#45关了"等涉及 CodeHub 单据操作时使用。不用于 GitHub（那是 github-issues）。
metadata:
  version: 0.1.0
---

# CodeHub 单据操作

## 前置检查（每次执行前）

1. 已按 project-bot-conduct 读取绑定项目的 `AGENTS.md`/`CLAUDE.md`。**项目自己对提单标题、正文结构、标签或流程有约定时，以项目约定为准**；下面的标题与正文规范只在项目未规定时使用。
2. `codehub-cli --version`——命令不存在 → 回复：❌ 未找到 codehub-cli，请在 bot 所在主机安装
3. `codehub-cli auth status`——无认证条目/401 → 见「降级引导」

## 仓库来源（绑定项目）

操作的 CodeHub 仓库从 bot 主目录 `memory/project-binding.md`（绑定项目）读取：

- `CodeHub 仓库`：仓库完整路径（namespace/project；多级 namespace 有几层传几层，禁止只传部分路径）→ 命令参数 `--project`
- `CodeHub 域名`：API 域名或实例别名（如 codehub-y.huawei.com 或 yellow；各实例 token 不通用，必须与仓库同源）→ 命令参数 `--host`

绑定缺这两个字段 → 见「降级引导」。

## 提单流程

1. **防重复**：`codehub-cli issue list --project <仓库> --host <域名> --state opened --limit 20 -f json`，对照近期单据标题
2. 已有同问题单 → 直接回已有单链接，不重复创建
3. 未命中 → `codehub-cli issue create --project <仓库> --host <域名> --title "<标题>" --description "<正文>"`
4. 回传单据 `web_url`

标题规范：`[AI上报][<具体模块名>] <简短描述≤30字>`（第二个方括号必须是具体模块名，禁止写"代码"）。
正文必含：问题总结、复现步骤（按编号）、预期行为、实际行为。
子命令完整参数 Read `references/cli-reference.md`（本目录下）。

## 查单/管单

- 查状态：`codehub-cli issue view <单号> --project ... --host ...`
- 评论：`codehub-cli issue comment create <单号> --project ... --host ... --body "<内容>"`
- 补附件：评论或建单加 `--image "<图片路径>"`（可多次，本机文件路径）
- 盘点/汇总：`--state` 只接受 `opened` / `closed`（**没有 `all`**），要全量盘点就分别查两次再合并：`codehub-cli issue list --project ... --host ... --state opened --limit 100 -f json` 与 `--state closed`，然后归类汇总（按状态/标签/模块）
- 关闭：`codehub-cli issue close <单号> --project ... --host ...`（关闭前向用户确认一句）

## 回复模板

成功：`✅ 已提单 <repo>#<单号>「<标题>」` + 链接一行。
失败：`❌ <什么失败>：一句话原因` + 用户做什么（最多一句）。

## 降级引导

- 绑定缺仓库/域名：按 project-bot-conduct 的「缺信息怎么办」处理——在本轮回帖里说明缺 `CodeHub 仓库` 和 `CodeHub 域名` 两项，然后结束本轮，**不要发起等待式提问**。用户下一条消息给出后，更新 `memory/project-binding.md` 对应字段行、同步 MEMORY.md 的绑定行，再继续原任务。
- 401/无 token：请到 CodeHub → 设置 → TOKEN管理 新建，配置到 bot 所在主机 `~/.claude/commit-push-pr/.env` 的 `CODEHUB_TOKEN`（多实例按域名加 `CODEHUB_TOKEN_<域名>`）
