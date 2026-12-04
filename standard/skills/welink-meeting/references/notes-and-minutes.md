# 速记与纪要

> 用户要记一场会，或把速记整理成纪要草稿时完整读取。只写草稿，不代发。

当次记录在 `~/.workbench/welink-meeting/meetings/<配置ID>/<日期>/`。单场会议没有配置 ID 时，用 `meetingId` 做目录名。速记以用户粘贴的文本或该目录里的 `notes.md` 为准，两处都没有就请用户补充。转写稿由用户提供，存成同目录的 `transcript.txt`。不要为了抓转写去依赖别的技能。

用速记决定议题结构、结论和未决事项。转写只补充细节和校正错字。两边冲突时列出来请用户判断。速记没有写明发言人，就不要推断是谁说的。没有依据的共识、负责人和期限不要补。

合格的一条是「登录页在周五验收前改完，张三跟进」。不合格的一条是「讨论了登录问题，后续持续推进」——没有结论，也没有人能核对。

纪要模板是每个议题正文的小节标题，不是会议级正文。配置里的 `minutes.template` 为空时，按这次真实内容写最小结构。用户确认这次纪要正确之后，才问要不要把这些标题存成模板。某一节没有内容就省略，不留空标题。

草稿保存为该目录的 `minutes-draft.json`：

```json
{
  "main": "<p><strong>共识</strong></p><ul><li>结论</li></ul>",
  "topics": [{ "topicId": 101, "html": "<p>这一议题的内容</p>" }]
}
```

`topicId` 用这场会议实际议题的 ID。HTML 用原始标签，只用段落、强调和列表。先把可读全文和目标会议给用户看。确认后才写入。

写入用用户自己的 Chrome 或 Edge，不用产品内置浏览器。启动一个独立窗口：

```bash
"<浏览器路径>" --remote-debugging-port=<端口> --user-data-dir="<临时目录>" --no-first-run --no-default-browser-check "about:blank"
```

先 `node "<本技能目录>/scripts/minutes-cdp.mjs" <端口> version` 确认连得上。页面要求登录时，请用户在这个窗口登录，然后继续。

`enMeetingId` 用订会时保存的 32 位值，或用户给出的会议链接里的 32 位值。不要把 64 位 ID 截成 32 位。先出可读预览，这一步不打开浏览器：

```bash
node "<本技能目录>/scripts/emeeting-minutes.mjs" <端口> write "<32位enMeetingId>" "<minutes-draft.json>"
```

用户确认这版全文后，带确认码才写入。命令只保存草稿，不发送：

```bash
node "<本技能目录>/scripts/emeeting-minutes.mjs" <端口> write "<32位enMeetingId>" "<minutes-draft.json>" --confirm <确认码>
```

写完用 `read` 读回。和预览不一致就告诉用户，不要再写一次覆盖。窗口留给用户发送，不要替用户点发送，也不要关掉。

已经写过且草稿没变的请求直接跳过。草稿或目标会议变了，先说明差异，再按新预览确认。
