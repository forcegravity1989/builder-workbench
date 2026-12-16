# Monica 请求优化核心来源

供维护和更新请求转发、读图及 Windows helper 时核对来源与本地差异。产品路径和验收见[功能规格](../../../docs/05-features/codex-request-optimization/spec.md)。

## 固定来源与构建

Windows x64 制品从 [codex-request-optimizer d9fa3ad908a28727676c43525bcb9d6c9470440b](https://github.com/qzz1008-glitch/codex-request-optimizer/tree/d9fa3ad908a28727676c43525bcb9d6c9470440b) 的 Git 对象构建。该项目采用 MIT 许可，LICENSE 随 Monica 组件发布。build.py 在 Windows Python 3.12 环境中获取该提交、创建临时构建环境，使用 PyInstaller 输出 bin/monica-codex-optimizer.exe 与依赖许可证汇总 bin/THIRD_PARTY_NOTICES.txt。运行时无需 Python 或独立版安装器。

| 采用范围                  | 上游来源                                                                                                                                        | 本地差异                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP 转发与 wire 大小保护 | packet_inspector/server.py、transport.py、compression_policy.py、overflow.py、bad_request_retry.py 及其导入依赖                                 | 复用自动档、超限精简与有限 400 重试。upstream.patch 在转发前核对最终正文大小（含原生 compact 与读图请求），为 Windows 读图复用图片缩减逻辑；声明长度不符的错误响应不重试。关闭正文采集。仅在预算为 1,000,000 字节时启用社区预测提醒。普通请求在摘要前的传输大小达到 950,000 字节时，符合条件的成功响应向客户端报告至少 500,000 个输入 token，由 Codex 决定是否压缩。Monica 诊断记录上游真实用量。             |
| 共享 Codex 配置           | providers.py、configuration_layers.py、connection_plan.py、config_link.py                                                                       | 保留当前 provider ID，沿原生或原 provider 的 HTTP URL 接入。隐式 Codex 账号路由逐请求从实际 auth.json 解析登录类别，显式 provider 地址保持固定。用上游并发检查与批量写器提交，逐字段记录变更，关闭时只恢复仍由 Monica 管理的设置，按当前文档逐项清理生成的空表。                                                                                                                                              |
| 独立读图                  | image_isolation.py、image_config.py、image_tool_install.py、image_upload.py，以及此目录内原样保存的 isolated_image_tool.ps1、compress_image.ps1 | 通过上游 MCP 注册、仅文字回传与图片请求保护。关闭时按字段保留用户原值及外部修改；保留仍被自定义 MCP 引用的工具脚本。构建检查两个本地脚本与固定提交一致。                                                                                                                                                                                                                                                      |
| 启停、发布与界面          | Monica 自有 optimizer.py、optimizer_windows.py、optimizer_service.py                                                                            | Electron 调用短时 get/apply 控制命令。后台使用组件数据目录中的版本拷贝，按用户登录启动。登录启动或 Monica 读回时，发现自己的服务已退出且端口被占用就恢复仍归 Monica 管理的配置。共享 Codex 客户端的 HTTP 回环连接没有服务端身份校验；在恢复前或旧客户端仍持有旧地址时存在端口被冒用的窗口。控制入口和带随机能力路径的 provider 转发绑定回环地址，控制请求与回应签名。独立版的管理界面、托盘和更新入口不开放。 |

更新来源时同时检查构建差异断言、许可与 packaged smoke。smoke.py 在 Windows CI 使用临时配置和模拟上游验证打包文件。真实企业出口与 Codex App / CLI 交互由内网验收补充。

upstream.patch 在 network_diagnostics.py 与 server.py 处理 HTTP 代理拒绝建立 HTTPS 隧道的情况。普通请求、Codex 原生压缩和接力摘要仅在确认代理对 CONNECT 返回 407 且正文尚未发送时，由 Monica 的 proxy_retry.py 依次等待 5、10、20、40 秒，此后每隔 60 秒重连。同一次转发的摘要和原请求共用从首次拒绝起算的 300 秒窗口，剩余时间不足时等到截止即返回。签名控制入口按请求返回当前会话、回合、尝试标识、所处阶段、阶段时长和有效摘要数，无需开启诊断。使用 smoke.py --long 可额外验证三条路径的持续拒绝。客户端断开时结束等待。持续失败向客户端返回 407 和代理认证提示。正文送达后收到的 HTTP 407 不触发重发。

upstream.patch 对所有上传上限按实际编码后的字节数核对每个子请求和主请求。分段是否继续取决于安全覆盖与整包大小，见[分段摘要与等待](../../../docs/05-features/codex-request-optimization/spec.md#分段摘要与等待1124)。实测整包小于此前最小值时保存摘要映射，继续使用上游的会话隔离、前缀校验与过期策略。失败时将已覆盖项数、调用次数、最后本地实测大小与停因传给诊断。

request_activity.py 跟踪每次入站请求的实时阶段与断开信号。客户端断开时中断已登记的上游套接字，在排队、组织分段和发送前检查取消。DNS 解析、TCP 建连或 TLS 握手尚未交出连接时，可能需要等单次网络操作返回或超时。

请求诊断通过现有签名控制入口按需开关，默认关闭。构建时在上游请求转发路径接入元数据采样，保持上游正文采集关闭。服务在内存中最多保留 1,000 条记录，序列化上限 900,000 字节，先淘汰旧记录。每次入站分配随机短标识，仅保留最近 64 步与省略数。可核对缓存判断、摘要覆盖和大小变化、排队及逐步耗时、首次读取正文的耗时、发送阶段、CONNECT 拒绝与退避、上游响应、停因及真实输入用量。时间线不记录正文、凭据或原始异常。发往独立本地转发器时，界面标明这个大小来自当前转发段。

局域网共享复用锁版社区源码中的 Sharing、SharedEgress、SharedProvider 和 CredentialVault。Monica 的签发、启用及撤销操作使用回环签名控制入口。启用提供服务后，独立的局域网监听通过社区实现的 TLS 与凭据验证处理设备之间的借用流量。
