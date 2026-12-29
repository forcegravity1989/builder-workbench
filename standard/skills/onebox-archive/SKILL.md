---
name: onebox-archive
description: 将报告、导出文件等会话产物归档到绑定项目的群空间并回报位置。仅发送消息或附件用 welink-push。
metadata:
  version: 0.1.5
---

# 项目群空间归档

1. 按 project-bot-conduct 完整读取绑定项目的 `AGENTS.md` 或 `CLAUDE.md`，采用项目约定的归档目录和命名。核实目标群与项目的关系，不跨群沿用绑定。
2. 同时要求发群时，先完整读取助手主目录的 `skills/welink-push/SKILL.md`，按其核实目标并优先复用可用附件。仅存时不分享、不推送。
3. 查空间或上传前完整读取并执行[群空间查询与上传](../../references/welink-group-space.md)。若需反查，先读上述 welink-push 的实例核验步骤。缺技能时停在依赖该技能的步骤，说明已完成和未完成的操作，请主人恢复技能。
4. 仅当完整查询确认项目约定的子目录不存在且获准创建时，执行 `welink-cli onebox folder-new --space-id <已核实空间号> --name "<子目录名>"`，核对返回的目录 ID 后继续查重。创建结果不明时先核实，勿重试写入。
5. 回帖简述已归档的目录、文件名及是否发群，失败说明原因和下一步。需要发群时用 welink-push 继续原任务，不重复上传。
