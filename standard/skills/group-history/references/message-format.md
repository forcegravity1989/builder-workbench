# query-history-message 返回结构

> 字段已按真实命令输出采样校准。

## 顶层结构

```
{
  "respData": {
    "chatInfo": [ ...消息数组... ],
    "maxMsgId": <本页最大消息ID>,
    "minMsgId": <本页最小消息ID>,
    "msgTotalCount": <本页条数>
  },
  "resultCode": "0",        // "0" = 成功
  "resultContext": "Operate Success"
}
```

## 每条消息（chatInfo 元素）字段

| 字段                   | 说明                                                           |
| ---------------------- | -------------------------------------------------------------- |
| `content`              | 消息文本                                                       |
| `contentType`          | `TEXT_MSG` 文本 / `MARKDOWN_MSG` markdown（含系统/机器人通知） |
| `sender`               | 发送者账号（如 `a30030291`；`dig_` 前缀为机器人/数字员工）     |
| `serverSendTime`       | 毫秒时间戳                                                     |
| `msgId`                | 消息 ID（翻页参数用）                                          |
| `groupId`              | 群号（数字）                                                   |
| `at` / `atAccountList` | 是否 @ / @ 了谁                                                |

## 解析要点

- 返回为**倒序**（新→旧）：`serverSendTime` 大的在前；总结前按时间正序重排
- 翻页：`welink-cli im query-history-message --group-id <群ID> --query-count 20 --message-id <minMsgId> --query-direction 0` 向更早翻（`0` = older，`1` = newer；按 CLI `--help` 实测校准）
- 提取"谁在什么时间说了什么"：`sender` + `serverSendTime`（转可读时间）+ `content`
- `MARKDOWN_MSG` 多为系统/机器人通知（如"任务下发失败"），总结时通常可忽略
- 文件/图片消息的 `content` 为 `/:um_begin{...}/:um_end` 云盘标记格式，非纯文本
