# codehub-cli issue 命令参考

> 参数形态已对照 `codehub-cli issue <子命令> --help` 校准（v28MB 单文件版）。

## 通用参数（所有子命令可用）

| 参数                              | 说明                                                                                                                                                |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-p, --project <路径>`            | 项目 ID / 完整路径 / clone URL / 页面 URL（覆盖 CODEHUB_PROJECT 与 git remote）——绑定文件「CodeHub 仓库」字段传这里                                 |
| `-H, --host <域名或别名>`         | API host 或别名（green / open / yellow）；优先级 --host > CODEHUB_HOST > target URL > git remote > 默认 profile——绑定文件「CodeHub 域名」字段传这里 |
| `-t, --token <token>`             | 覆盖 CODEHUB_TOKEN 环境变量                                                                                                                         |
| `-f, --format <格式>`             | 输出格式：text / json / yaml / tsv / quiet——结构化消费用 `-f json`                                                                                  |
| `--jq <表达式>` / `--json <字段>` | 过滤 JSON 输出                                                                                                                                      |
| `--no-cache`                      | 跳过 HTTP 缓存强制新请求                                                                                                                            |

## 子命令

| 任务           | 命令                                                                                                |
| -------------- | --------------------------------------------------------------------------------------------------- |
| 列单（防重复） | `codehub-cli issue list --project <repo> --host <domain> --state opened --limit 20 -f json`         |
| 查看单         | `codehub-cli issue view <iid> --project <repo> --host <domain>`（参数也接受单据页面 URL）           |
| 创建           | `codehub-cli issue create --project <repo> --host <domain> --title "<标题>" --description "<正文>"` |
| 评论           | `codehub-cli issue comment create <iid> --project <repo> --host <domain> --body "<内容>"`           |
| 关闭           | `codehub-cli issue close <iid> --project <repo> --host <domain>`                                    |
| 重开           | `codehub-cli issue reopen <iid> --project <repo> --host <domain>`                                   |

## list 过滤参数

- `--state opened/closed`（只有这两个值，无 `all`；全量盘点需分别查两次再合并）、`--labels <逗号分隔>`、`--scope created_by_me/assigned_to_me/all`
- `--limit <N>`（默认 10）、`--offset <N>`（翻页，需配合 --limit）
- `--sort asc/desc`、`--order-by created_at/updated_at`

## create 可选参数

- `--severity <级别>`、`--labels <逗号分隔>`、`--assignee <ID或用户名>`、`--issue-type <类型>`
- `-b, --body`（与 --description 同义，推荐 --description）、`-F, --body-file <文件>`（`-` 读 stdin）
- `--attachment <文件>` / `--image <图片>`（可多次）

## 错误处理

- 401 → token 失效/缺失：走 SKILL.md 的 token 引导
- 404 → 检查 `--project` 路径层级是否完整、`--host` 是否与仓库同源
- `--project` 与 `--group`/`--personal` 互斥（list 场景）；本 skill 固定用 `--project`
