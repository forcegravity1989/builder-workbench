# 例会配置

> 用户要保存、修改固定例会的周期、与会人、议题或通知群时完整读取。

例会配置放在执行机 `~/.workbench/welink-meeting/profiles/<配置ID>.json`。不放进技能目录，也不放进项目仓库。

请用户按 [配置草稿](../assets/profile-intake.md) 提供能填的事实。缺什么只问缺的那一项。姓名和工号即可，由搜索补 `w3account`，不要让用户自己查内部 ID。

搜索与会人和通知群：

```bash
welink-cli search person --text "<姓名或工号>"
welink-cli search group --text "<群名>"
```

人必须唯一匹配。群必须唯一匹配到用户指定的那个群。写进配置的与会人标识是 `w3account`。搜不到 `w3account` 的人可以留在草稿里，但 `status` 保持 `draft`，不能用来订会。

议题类别只用 `汇报类` 或 `讨论类`。负责人用与会人的 `w3account`。

纪要模板先留空。不要在第一次配置时编一套模板。等一场真实纪要被用户确认正确后，再问要不要把那次的小节标题存进 `minutes.template`。

把整理好的 JSON 交给预览命令：

```bash
node "<本技能目录>/scripts/profile-command.mjs" <profile.json>
```

预览要写出将加入的人数、被拦住的人、周期、议题和通知群。讲给用户时用姓名和人数；被拦住的人说出姓名和缺什么。不要把 JSON 念出来。用户确认后：

```bash
node "<本技能目录>/scripts/profile-command.mjs" <profile.json> --save --confirm <确认码>
```

可以订会的配置是 `status: "active"`。草稿不能交给订会命令。

自定义群通知模板需保留 {date}、{startTime}、{endTime}、{topics} 和 {url}，便于与会人核对时间、议题和入会地址。
