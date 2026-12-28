# design — 项目级常用链接

> **状态：设计建议草案，待人 gate。** 本篇记录现有能力复用、代码落点和持久化边界。用户结果见 [intent.md](intent.md)，当前行为见 [spec.md](spec.md)，证据边界见 [STATUS.md](STATUS.md)。
>
> **维护约定**：实现落点或复用边界变化时更新，不记录讨论过程和逐次施工日志。

## 能力复用

| 能力               | 复用落点                                                    | 约束                                          |
| ------------------ | ----------------------------------------------------------- | --------------------------------------------- |
| 状态栏入口和可见性 | `StatusBarSurface`、状态栏控制器、`StatusBarVisibilityMenu` | 仅增加 BW 自有入口并登记可见项                |
| 面板和行结构       | `PortsStatusSegment` 及其 popover 行组件                    | 沿用入口、popover、计数和行内动作范式         |
| 浏览器打开         | `createBrowserTab` 和端口打开链                             | 普通点击走内置浏览器，修饰键走系统浏览器      |
| 持久化             | 主进程用户数据目录的小 JSON（`orca-quick-links.json`）      | 按项目键控；不按仓库工作树落盘，不引入 sqlite |

端口扫描和服务状态不接入常用链接。链接不是服务，不能由端口探测推导健康信号。

## 当前落点

- BW 自有组件位于 `src/renderer/src/workbench/quick-links/`，包括状态栏段、popover 和 RPC 包装。
- 主进程存储在 `src/main/workbench/quick-links-store.ts`，IPC 契约在 `src/main/workbench/quick-links-ipc.ts` 与 `src/preload/api/quick-links-bridge.ts`。
- 现有状态栏挂载点只增加常用链接入口，`StatusBarItem`、RPC 参数和可见性菜单增加对应枚举项。
- 纯函数校验位于 `src/shared/workbench/quick-links.ts`，负责 schema、URL 归一化和重复检查；项目键和读写结果类型也在本篇共享契约中。
- 真实代码当前已有实现，但仍需 gate 和真壳证据确认是否作为产品能力交付。

## 数据与持久化

链接保存在 Orca 用户数据目录的 `orca-quick-links.json`，结构保持最小化：

```json
{
  "schemaVersion": 1,
  "projects": {
    "[\"local\",\"c:/work/app\"]": {
      "schemaVersion": 1,
      "links": [{ "id": "ql_xxx", "name": "内部设计规范", "url": "https://design.internal/docs" }]
    }
  }
}
```

项目身份由仓库根路径和 `connectionId` 组成：本机同一项目的不同工作区共用一份，同一路径的 SSH/远端项目与本地项目互不串联。Windows 本机路径按大小写不敏感归一化；远端路径保留大小写。工作树清理、项目更新、重置分支和换工作区都不再改动这份数据。

首次读取时，如果应用数据里还没有这个项目、而项目根仍有旧 `.bw/quick-links.json`，主进程会按原 schema 校验并导入一次；旧文件保留原样，不删除、不覆盖。应用数据或旧文件损坏时返回可读原因并保留原文件，写入失败向界面抛出可读错误。直接 SSH 项目的工作树不在本进程可读范围，首次读取不会导入其旧文件；新链接仍按 `connectionId` 存在应用数据。

## 约束与待决

- 不新增端口扫描、服务识别、状态灯、分类树、标签、导入导出或跨项目聚合。
- 已确认存放位置为应用数据并按「仓库路径 + `connectionId`」键控；不再写仓库工作树。
- gate 后再决定是否登记单条验收点 E2E 和单条用户旅程 E2E。当前不添加业务 E2E。

## 原型关系

[prototype.html](prototype.html) 是纯前端演示假体，数据在内存中，刷新后重置。「打开」只显示提示。它用于确认布局和交互，不替代真实实现或验收证据。
