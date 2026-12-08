# Monica 请求优化核心来源

供维护和更新请求转发、读图及 Windows helper 时核对来源与本地差异。产品路径和验收见[功能规格](../../../docs/05-features/codex-request-optimization/spec.md)。

## 固定来源与构建

Windows x64 制品从 [codex-request-optimizer d9fa3ad908a28727676c43525bcb9d6c9470440b](https://github.com/qzz1008-glitch/codex-request-optimizer/tree/d9fa3ad908a28727676c43525bcb9d6c9470440b) 的 Git 对象构建。该项目采用 MIT 许可，LICENSE 随 Monica 组件发布。build.py 在 Windows Python 3.12 环境中获取该提交、创建临时构建环境，使用 PyInstaller 输出 bin/monica-codex-optimizer.exe 与依赖许可证汇总 bin/THIRD_PARTY_NOTICES.txt。运行时无需 Python 或独立版安装器。

| 采用范围                  | 上游来源                                                                                                                                        | 本地差异                                                                                                                                                                                                                                                         |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP 转发与 wire 大小保护 | packet_inspector/server.py、transport.py、compression_policy.py、overflow.py、bad_request_retry.py 及其导入依赖                                 | 复用自动档、实际传输体积保护、超限精简与上游有限 400 重试。关闭正文采集。构建时关闭通过伪增使用量触发客户端预测压缩的分支，客户端和统计保留真实 token 读数。                                                                                                     |
| 共享 Codex 配置           | providers.py、configuration_layers.py、connection_plan.py、config_link.py                                                                       | 保留当前 provider ID，沿原生或原 provider 的 HTTP URL 接入。隐式 Codex 账号路由逐请求从实际 auth.json 解析登录类别，显式 provider 地址保持固定。用上游并发检查与批量写器提交，逐字段记录变更，关闭时只恢复仍由 Monica 管理的设置，按当前文档逐项清理生成的空表。 |
| 独立读图                  | image_isolation.py、image_config.py、image_tool_install.py、image_upload.py，以及此目录内原样保存的 isolated_image_tool.ps1、compress_image.ps1 | 通过上游 MCP 注册、仅文字回传与图片请求保护。只有本实例管理的 MCP 才删除工具脚本。构建检查两个本地脚本与固定提交一致。                                                                                                                                           |
| 启停、发布与界面          | Monica 自有 optimizer.py、optimizer_windows.py、optimizer_service.py                                                                            | Electron 调用短时 get/apply 控制命令。后台使用组件数据目录中的版本拷贝，按用户登录启动。服务失联时可通过所有权日志恢复配置。只绑定本机，控制请求与回应签名，数据端仅提供带随机能力路径的 provider 转发。独立版的管理界面、共享端点、托盘和更新入口不开放。       |

更新来源时同时检查构建差异断言、许可与 packaged smoke。smoke.py 在 Windows CI 使用临时配置和模拟上游验证打包文件。真实企业出口与 Codex App / CLI 交互由内网验收补充。
