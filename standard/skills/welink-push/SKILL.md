---
name: welink-push
description: 主动推送消息到其他群或用户（跨群通知、长任务完成通知）。当用户说"完成后把结果发到YY群"、"把结果推送到XX会话"或需要在任务完成后主动通知时使用。
metadata:
  version: 0.1.0
---

# 主动推送（welink-push）

## 前置检查（每次执行前）

`welink-cli auth status`——未登录 → 回复：❌ welink-cli 未登录，请在 bot 所在主机执行 `welink-cli auth login` 扫码

## 命令

```
welink-cli im send-to-group --group-id "<目标群号>" --text "<消息内容>"
welink-cli im send-to-user  --receiver "<账号>"     --text "<消息内容>"
```

- 文本支持 `\n` 换行转义；过长内容先归纳成要点再推，不整段粘贴日志
- 目标群号：用户给出的群号；不知道群号时可用 `welink-cli search group --keyword "<群名>"` 查找后与用户确认
- 当前群的群号：取消息开头的 WeLink 来源行 `groupId`
- **身份说明**：推送以 bot 所在主机的 welink-cli 登录账号发出（显示为该账号，不是助理机器人身份）；在同一会话里的正常回复不受影响，仍由网关以助理身份发出

## 典型场景

1. **跨群通知**：用户要求把结果发到另一个群——执行任务 → 组装结果文本 → 推送
2. **长任务完成通知**：任务耗时较长时，完成后主动推送结果到指定群

## 回复模板

推送成功后，当前会话回复：`✅ 已推送到群<群号>`（一行）。
失败：`❌ 推送失败：<一句话原因>` + 用户做什么（最多一句）。
