# design — 智能体配置文件编辑

> **状态：待评审（小特性豁免：与规格、原型、实现合并评审）。** 本篇维护实现落点与复用边界。用户结果见 [intent.md](intent.md)，行为与验收见 [spec.md](spec.md)，证据边界见 [STATUS.md](STATUS.md)。
>
> **维护约定**：实现落点或复用方式变化时更新，不写变更流水；历史由 Git 追溯。

## 归因与复用

归因为新需求（Orca v1.4.285 无对应能力，见 [intent.md](intent.md)）。全部关键机制复用 Orca 原生实现，BW 只加薄挂载：

| 机制                | 复用的原生实现                                                                                                                                                                                                                                       |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude 系统配置目录 | `src/main/claude/claude-config-dir-pin.ts` `defaultClaudeConfigDir`（`CLAUDE_CONFIG_DIR` → `~/.claude`）                                                                                                                                             |
| Claude 生效目录判定 | `src/main/claude-accounts/runtime-auth/runtime-auth-preparation.ts` `getPreparation` + `runtime-paths.ts` `ClaudeRuntimePathResolver`：host 恒为系统目录（`CLAUDE_CONFIG_DIR` → `~/.claude`），托管账号只改变原生同步进该目录的凭据，不另设配置 lane |
| Codex 系统目录      | `src/main/codex/codex-home-paths.ts` `getSystemCodexHomePath`                                                                                                                                                                                        |
| Codex 托管 home     | `getOrcaUserDataPath` + `src/main/codex-accounts/host-codex-managed-home-ownership.ts` `resolveHostCodexManagedHomeVerdict`（非抛出裁决：owned / untrusted / indeterminate）                                                                         |
| DSH home            | `src/main/dsh/hook-settings.ts` `getDshHome`（`DSH_HOME` → `~/.dsh`）                                                                                                                                                                                |
| 账号选择读数        | RPC 公开面 `runtime.getAccountsSnapshot()`；`activeAccountId` 即 host 选择（null = 系统默认），账号摘要带 `managedAuthRuntime` / `managedHomeRuntime`                                                                                                |
| 本地默认运行时策略  | `src/shared/local-account-runtime.ts` `resolveLocalAccountRuntimeTarget`（渲染层从真实设置推导 WSL 策略门，与账号面板同一实现）                                                                                                                      |
| 原子写与并发守卫    | `src/main/codex-accounts/fs-utils.ts` `writeFileAtomicallyIfUnchanged`（基线一致才写；`null` 基线 = 仅创建不覆盖；Windows ACL 重试）                                                                                                                 |
| 格式校验            | 现有依赖 `JSON.parse`、`smol-toml`、`yaml`，零新增依赖                                                                                                                                                                                               |
| RPC 挂载            | `defineWorkbenchMethod` + `workbenchRuntimeResult`（与 workbench.skills/metrics 同模式）                                                                                                                                                             |
| UI 挂载             | `AgentCatalogRow` 可选 prop 模式（与 `environmentEditor` 相同）                                                                                                                                                                                      |

## 落点

- `src/shared/agent-config.ts`：智能体与文件允许列表（claude → settings.json；codex → config.toml、auth.json；dsh → cordis.patch.yml、.credentials.yaml）、格式标注、启动环境冲突键、zod 参数与结果类型。
- `src/main/agent-config/resolve.ts`：由账号快照解析生效目录，全程 Node-safe（不 import electron，满足 runtime-electron-ratchet）。Claude host 恒为系统目录（与原生 `ClaudeRuntimePathResolver` 一致，托管凭据由原生同步进该目录，故无独立托管 lane）；Codex 托管 home 用 `getOrcaUserDataPath`（壳启动时 `configure-process` 已将其canonicalize 为 `app.getPath('userData')`）+ `resolveHostCodexManagedHomeVerdict` 所有权校验，失败返回不可用、不回退系统目录；选中 WSL 托管账号返回不支持。RPC 公开面没有设置读取能力，「本地默认运行时为 WSL」的策略门由渲染层用共享 `resolveLocalAccountRuntimeTarget` 从真实设置推导（两层各自把守，主进程不信任渲染层传路径）。
- `src/main/agent-config/files.ts`：整文件读取；存在性用 `statSync` + `isDefinitiveAbsence` 三态推导（true / false / null=不可判定——EPERM/EBUSY 等折成 null 而非 false，遵守「没数据就是 Unknown」）；按格式校验返回类型化 code（`invalid-json` / `invalid-toml` / `invalid-yaml`）+ 英文兜底消息与行列号，不引用文件内容（避免密钥进日志/trace）。主进程在 runtime-electron 可达图内、不能 import 带 electron 的 `translateMain`，故只回 code，由渲染层 `translate()` 本地化；YAML 用 `parseAllDocuments` 接受合法多文档流（`---` 分隔不报错）；DSH 托管区用原生 `findManagedDshPatchRegion` 判定 `managedRegion`（不复制标记 token）；`writeFileAtomicallyIfUnchanged` 写入（保留原权限，新建 `0600`，父目录缺失即创建）；写后读回返回。
- `src/main/runtime/rpc/methods/workbench-agent-config.ts`：`workbench.agent-config.list / read / write` 三个方法，注册进 `methods/index.ts`；参数目录用 `pnpm run generate:rpc-params-catalog` 再生成。域内结果（不支持/校验拦截/冲突）作为类型化值随 `{ok:true}` 返回；WSL 边界是文档化的第一期限制，不记失败 trace；托管 home 不可用（所有权失败 / 不可读）属系统侧，记入失败 trace（`agent-config-<code>`）。
- 渲染层：`src/renderer/src/components/settings/AgentConfigFileEditor.tsx`（文件列表 + 文本编辑区 + 保存/重试/重新加载 + 切换文件与重新加载的草稿确认；`localizeMainMessage` 把主进程 code 映射为 `translate()` 文案，存在性 null 显示「未知」；`readSeq` 序号守卫忽略切换文件后迟到的保存响应，且不覆盖保存期间用户新键入的草稿）；`AgentCatalogRow` 增加可选 `configFileEditor` prop 与 `configFileDirty` 守卫（收起展开区前确认丢弃草稿）；`AgentsPane.getRowProps` 仅对本机三个已安装智能体传入，脏状态提升到 AgentsPane。远程主机目录（`HostAgentLaunchSettings`）不挂载。
- 文案走 `translate()`，提交前跑 `sync:localization-catalog` 等同步脚本。

## 测试与门禁

- TDD 仅覆盖数据协议：目录解析（托管/系统/WSL/所有权失败）与文件协议（格式校验含合法多文档 YAML、类型化 code 与密钥安全、缺失创建/存在性/DSH 托管区、基线冲突），合计 5 例（`files.test.ts` 3 + `resolve.test.ts` 2），放 `src/main/agent-config/*.test.ts`（在 workbench 套件 ratchet 目录之外，不触碰冻结例数）。
- UI 组件渲染与交互序列不新增单测（开发规范负面清单）；保存竞态、草稿保护等交互行为由真壳验证（AC08 等）与代码检视看护。保存竞态守卫（`readSeq`）在开发期经 mutation 验证：禁用守卫即复现「迟到保存覆盖已切换文件」，恢复后不复现。
- 门禁：受影响 Vitest、`pnpm run lint`、`pnpm run typecheck`、husky lint-staged；新文件满足 max-lines 预算（.ts 500 / .tsx 600，不含空行注释）。

## 明确不做

- 不新增秘密存储、不写 BW 数据库；密钥只留在工具自己的文件。
- 不改 Orca 启动协议、Codex 镜像同步、账号选择与卸载清理。
- 不做任意文件读写通道；路径只能由主进程从允许列表解析。
