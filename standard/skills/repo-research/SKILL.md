---
name: repo-research
description: 调研绑定项目的代码与文档，回答使用/行为/报错/版本/设计类问题。当用户问"这项目怎么启动"、"某功能怎么用"、"这报错什么意思"、"是不是 bug"、"为什么这样设计"、"最新版本是什么"等涉及绑定项目本身的问题时使用。不用于提单/查单（那是 codehub-issues / github-issues）。
metadata:
  version: 0.1.0
---

# 仓调研（定位仓库 → 读码 → 答问）

## 前置检查（每次执行前）

1. `git --version`——命令不存在 → 回复：❌ 未找到 git，请在 bot 所在主机安装
2. 需要 clone GitHub 仓时：`gh auth status` 退出码非 0 → 见「降级引导」
3. 需要 clone CodeHub 仓时：`codehub-cli auth status` 退出码非 0 → 见「降级引导」

## 仓库来源（绑定项目）

从 bot 主目录 `memory/project-binding.md`（绑定项目）读取，优先级从高到低：

1. `路径`——本地已有的项目工作副本，**直接用它读码，跳过 clone**（只读，不改动工作区状态）
2. `GitHub 仓库`（`owner/repo`）——GitHub 仓
3. `CodeHub 仓库`（完整路径）+ `CodeHub 域名`（域名或 green/open/yellow 别名）——CodeHub 仓

未绑定 → 见「降级引导」。

## 取仓流程（clone 缓存管理）

缓存目录约定：bot 主目录下 `repos/<host>-<owner>-<repo>`（GitHub 固定前缀 `github`；CodeHub 用域名绑定原值。同仓只 clone 一次）。

1. **`路径` 存在** → 直接进入「阅读导航」
2. **缓存已存在** → `git fetch --tags --prune`；失败（网络）→ 用本地缓存回答，并声明"基于本地缓存，可能非最新"
3. **无缓存 → 浅克隆**（`--depth 1`）：
   - GitHub：`gh repo clone <owner/repo> "<缓存目录>" -- --depth 1`
   - CodeHub：`codehub-cli repo clone <仓库> "<缓存目录>" --host <域名> --depth 1`
4. **用户报了版本**（如"我装的是 v0.3.2"）：
   - 克隆时已知 → 加 `--branch <tag>`（git clone 的 --branch 接受 tag）
   - 已有缓存 → `git fetch --tags` 后 `git checkout <tag>`（仅对 clone 缓存；绑定的本地路径不 checkout）
   - 未报版本 → 默认分支最新

## 阅读导航（通用约定，按序找）

1. `AGENTS.md` / `CLAUDE.md`——开发约定；若有"按任务读取"表，按表分流
2. `README.md`——产品介绍、快速开始、启动命令
3. `docs/`——分层文档（原则/指南/模块等）
4. `CONTEXT.md` / `GLOSSARY.md`——术语表
5. 代码本身——按需读，定位到具体文件/函数

不预设项目结构：以上文件缺哪个跳过哪个；仓内有更好的索引（如 docs/README.md 文档地图）优先用它。

## 回答规范

- **引用出处**：结论附文件路径（+章节/行号），如"见 `docs/03-guide/xxx.md` §2"
- **版本声明**：回答基于哪个 tag/分支；用户报的版本与默认分支最新不一致时，明确点出差异
- **判定类问题**（"是不是 bug"）给明确结论，四区分：
  1. **bug**——代码/文档证实是缺陷 → 建议走提单流程（github-issues / codehub-issues skill）
  2. **设计如此**——引用规范原文出处，直接告知"这是设计约定，不是 bug"
  3. **环境问题**——本机环境/权限/网络导致，给排查步骤
  4. **使用误解**——给正确用法 + 文档出处
- **诉求与设计冲突**：用户想要 X 但设计规范明确不支持 → 直接告知 + 引用规范原文 + 说明设计理由，不当和事佬；诉求有代表性可建议用户提 feature request 单
- 长回答先给结论再给依据；群聊场景保持简洁

## 降级引导

- 未绑定仓库：按 project-bot-conduct 的「缺信息怎么办」处理——在本轮回帖里说明缺仓库信息（`owner/repo`，或 CodeHub 完整路径+域名，或本地已有 clone 的绝对路径），然后结束本轮，**不要发起等待式提问**。用户下一条消息给出后，更新 `memory/project-binding.md`、同步 MEMORY.md 的绑定行，再继续原任务。
- gh 未登录：请在 bot 所在主机执行 `gh auth login`
- codehub 未认证：请在 bot 所在主机执行 `codehub-cli auth login`（或配 CODEHUB_TOKEN）
- clone 失败：❌ 一句话原因（网络/权限/仓不存在）+ 用户做什么（最多一句）
