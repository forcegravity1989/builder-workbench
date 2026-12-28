# Codex 请求优化的用户意图

> 供产品与开发核对用户结果。范围为 Monica 设置里的 Codex 请求优化。用户目标或主要路径变化时更新。

用户在限制单次请求大小的 Windows 环境中使用 Monica 执行长任务，希望一次开启即可持续使用 Codex，粘贴截图也能得到回答。请求优化随 Monica 提供，用户在 Monica 的代理设置中开启一次，之后继续从 Monica、Codex App 或 PowerShell 使用共用本机配置的 Codex。

在同一台设备继续长会话时，用户希望升级 Monica、重启服务或切换账号和模型后仍能沿用已有摘要。若整理历史耗时较长，用户希望了解进度和已知的重建原因，并能带着这次问题转到新会话继续。[需求 #1124](https://github.com/forcegravity1989/builder-workbench/issues/1124)

[规格与原型](spec.md) · [需求 #989](https://github.com/forcegravity1989/builder-workbench/issues/989)

同一用户在多台 Windows 设备上使用 Codex 时，可以借用另一台设备的额度、网络出口或两者。额度和出口各自可查看、切换和撤销；全借时，借用端无需登录 Codex。[需求 #1046](https://github.com/forcegravity1989/builder-workbench/issues/1046)
