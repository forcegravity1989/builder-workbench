# gh issue 命令参考

前置：`gh auth status` 已登录。

| 任务           | 命令                                                                     |
| -------------- | ------------------------------------------------------------------------ |
| 列单（防重复） | `gh issue list -R <repo> --state all --limit 30 --json number,title,url` |
| 查看单         | `gh issue view <N> -R <repo>`                                            |
| 创建           | `gh issue create -R <repo> --title "<标题>" --body "<正文>"`             |
| 评论           | `gh issue comment <N> -R <repo> --body "<内容>"`                         |
| 关闭           | `gh issue close <N> -R <repo>`                                           |
| 重开           | `gh issue reopen <N> -R <repo>`                                          |

- `--json` 可选字段：`number,title,url,state,createdAt,author`
- `-R` 接受 `owner/repo` 或完整 URL；绑定文件「GitHub 仓库」字段直接作为 `-R` 参数
- 网络错误/超时 → 重试一次；仍失败按失败模板回复
