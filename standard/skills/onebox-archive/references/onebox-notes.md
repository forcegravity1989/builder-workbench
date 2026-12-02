# onebox 使用备注

- 上传流程：`welink-cli onebox node-search` 找子目录 → 不存在则 `folder-new` 创建（记下返回的目录 ID）→ `file-upload --space-id <ID> --parent <目录ID> <文件路径>` 上传
- `file-upload` 的文件是**位置参数**（最后一个参数），父目录旗标是 `--parent`（默认 0 = 根目录）；写成 `--file` 或 `--parent-id` 会直接报参数错误
- 429 限流：按 3s/6s/9s 指数退避重试最多 3 次；仍失败按 SKILL.md 失败模板回复
- `welink-cli` 输出为多行 pretty JSON，取完整 JSON 文档解析，不要按行截取
- space id 获取方式（引导用户时说明）：WeLink 群设置 → 群空间 → 分享链接中的 spaceId，或由群主在云空间管理页查看
- 上传后需要给同事可打开的链接时：`welink-cli onebox file-share-link-get` 获取或创建分享链接
