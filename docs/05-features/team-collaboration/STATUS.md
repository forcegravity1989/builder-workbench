# 团队多人协作状态

> 供设计评审、实现与验收者核对当前认可和证据。目标见 [意图](intent.md)，行为见 [规格](spec.md)，阶段和证据边界变化时更新。

- F24 [#908](https://github.com/forcegravity1989/monica/issues/908) · [M471427991179197324879132255954-01 · 断连时从本机移除助手，重连恢复，过期确认不生效](../../../tests/monica-e2e/cases/bots/remove-offline-paired.spec.ts)。Windows 同机双端真壳已通过。设置 `MONICA_E2E_PAIRED=1`，按[主验证评论](https://github.com/forcegravity1989/monica/pull/967#issuecomment-7401748182)中的命令运行。独立读回访客列表缓存与主机端 `bot.json`、`SOUL.md`，离线重启保持清理结果，重连恢复，确认期间重连再断开也不会误移除。物理双机未验。
- [#1385](https://github.com/forcegravity1989/monica/issues/1385) 新旧 Bot 默认个人，显式设为团队后才向只读成员公布。待用同版双机核对升级、撤回、群组、主动联系后的回复与真实附件。
- [#1243](https://github.com/forcegravity1989/monica/issues/1243) 接任务与发文件分开授权，沿用原生待办和设置。Windows 双机、单向连接回传、升级与 WeLink 私聊待实测。
- [#791 团队切换原型](prototype.html?review=791) 已认可：绑定 ID 以文本展示、显式切换、刷新当前团队提示，以及成功、失败和取消路径。真实 WeLink 双团队及重启读回待内网验收。
- 主单 [#342](https://github.com/forcegravity1989/builder-workbench/issues/342) 已记录群空间承载团队目录、跨主机项目聚合、团队项目默认只读、整机单独授权和宿主留痕方向。
- [旅程原型](prototype.html) 已按当前共识更新：项目卡和未连接状态沿用现有 BW；连接从左下角「管理远程主机」进入；授权页的原型已改为成员行内「只读 | 完全访问」切换；日志默认 14 天。
- intent/spec/design 已同步到当前设计；本轮取舍已确认，实现 plan 已在交付记录中完成。当前原型只模拟 WeLink/Orca 行为；真实 WeLink 读写、双机通信、宿主鉴权、日志落盘和重启读回未验。
- 人已确认落地边界：所有 runtime 连接默认只读；旧登记缺少访问级别字段时按只读处理；完全授权在共享访问列表的成员行切换，只对已连接成员授予，切回只读随时可用，两个方向都写回设备登记并记日志；已打开的终端立即按新级别生效；日志只记录请求元数据，保留 14 天。
- WeLink 命令核对见 [welink-cli 预研](welink-cli-spike.md)：已知群号可查成员；由登录态枚举全部分组和由群号取群空间信息仍需内网实测。
- 当前 PR 已把团队设置入口、桌面 IPC/preload、`welink-cli im query-group-member` 成员读回和 OneBox `BW/team.json` 读写接入生产代码；本机按群名称选择团队（多群组范围见规格），群 ID 与群空间 ID 由 OneBox 在已登录 W3 分区内自动获取，绑定成功后由本地界面记住，可按群打开。团队设置中的主机地址输入和生成入口只更新目录，连接和授权仍复用 Orca 原生设置。一键生成优先办公网 `10.x`，无候选时沿用 Orca 自动选择，保存由用户操作（#828）；刷新团队主机把该成员已保存的旧地址换成群空间里的新地址。真壳与双机换地址待验。
- [#854](https://github.com/forcegravity1989/builder-workbench/issues/854) 的限流修复见 [PR #926 验证](https://github.com/forcegravity1989/builder-workbench/pull/926#issuecomment-7331546898)。外网真壳已观察到节流后 27 条 CLI 命令、0 次 429；真实内网、WSL 和重试耗尽后的通知仍待真壳验证。修订版已通过受控复验，覆盖保存后重读、切换账号的在途结果和主动刷新。上述路径仍待真壳复验。
- OneBox 群列表与群 ID 解析已在真壳读回（2026-11-28，PR #823）：入口页是无 HTTP 跳转的 SPA 壳，SSO 与 `WAPCSRFTOKEN` 种植由页面 JS 完成，预热须走 W3 分区内的隐藏窗口；预热后读回 318 个群空间、选群解析出群 ID。群名称绑定原型已认可。Windows Electron 使用模拟 W3 和群数据，已验证退出后重开与切到账户 B、旧列表和旧解析迟到时的丢弃、选群失败提示与重新选择、滚轮翻找和同账号重开复用缓存。真实内网的 UI 点击流、截断路径、重启读回、双主机与群空间文件编辑权限、生成地址后的两端连接待验。远端 CI 以 PR 检查结果为准，本机不跑 CI。

- [#994](https://github.com/forcegravity1989/builder-workbench/issues/994) 的[复制并继续原型](copy-and-continue-prototype.html)已确认。双机只读导出、目标会话和 Bot 接管的实际验收见该 Issue 的交付 PR。
