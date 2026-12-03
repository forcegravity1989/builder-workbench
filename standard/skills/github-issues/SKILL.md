---
name: github-issues
description: 在绑定项目的 GitHub 仓库提单/查单/管单。当用户说"在 GitHub 提个 issue"、"给这个开源项目报个 bug"、"查下 GitHub 上的单"时使用。不用于 CodeHub（那是 codehub-issues）。
metadata:
  version: 0.1.0
---

# GitHub 单据操作

## 前置检查（每次执行前）

1. 已按 project-bot-conduct 读取绑定项目的 `AGENTS.md`/`CLAUDE.md`。**项目自己对提单标题、正文结构、标签或流程有约定时，以项目约定为准**；下面的标题与正文规范只在项目未规定时使用。
2. `gh --version`——命令不存在 → 回复：❌ 未找到 gh，请在 bot 所在主机安装
3. `gh auth status`——退出码非 0（未登录）→ 见「降级引导」

## 仓库来源（绑定项目）

操作的 GitHub 仓库从 bot 主目录 `memory/project-binding.md`（绑定项目）读取 `GitHub 仓库` 字段（如 `owner/repo`）。
**一个 bot 绑一个仓，提单都往该仓提。** 未绑定该字段 → 见「降级引导」。

所有命令必须带 `-R <owner/repo>` 显式指定仓库（会话工作目录不保证是目标仓，不能依赖 cwd 自动检测）。

## 提单流程

1. **防重复**：`gh issue list -R <repo> --state all --limit 30 --json number,title,url`，对照标题
2. 已有同问题单 → 直接回已有单链接
3. 未命中 → `gh issue create -R <repo> --title "<标题>" --body "<正文>"`
4. 回传 `html_url`

标题规范：`[AI上报][<具体模块名>] <简短描述≤30字>`。
正文必含：问题总结、复现步骤（按编号）、预期行为、实际行为。
子命令完整参数 Read `references/cli-reference.md`（本目录下）。

## 查单/管单

- 查状态：`gh issue view <N> -R <repo>`
- 评论：`gh issue comment <N> -R <repo> --body "<内容>"`
- 补图：gh 不支持直接传图——先把图传到可访问地址（云空间归档 onebox-archive skill 的分享链接，或用户提供的 URL），再以 Markdown 图片语法（叹号 + 方括号标签 + 圆括号链接）嵌入评论正文
- 盘点/汇总：`gh issue list -R <repo> --state all --limit 100 --json number,title,state,labels` 后归类汇总（按状态/标签/模块）
- 关闭：`gh issue close <N> -R <repo>`（关闭前向用户确认一句）

## 回复模板

成功：`✅ 已提单 <repo>#<单号>「<标题>」` + 链接一行。
失败：`❌ <什么失败>：一句话原因` + 用户做什么（最多一句）。

## 降级引导

- 绑定缺仓库：按 project-bot-conduct 的「缺信息怎么办」处理——在本轮回帖里说明缺 `owner/repo`，然后结束本轮，**不要发起等待式提问**。用户下一条消息给出后，更新 `memory/project-binding.md` 的 `GitHub 仓库` 字段行、同步 MEMORY.md 的绑定行，再继续原任务。
- gh 未登录：请在 bot 所在主机执行 `gh auth login`（交互式，选 GitHub.com → HTTPS → 浏览器/token 授权）
