import { defineWorkbenchMethod } from '../../../workbench/workbench-rpc-observability'
import { workbenchRuntimeResult } from '../../../workbench/workbench-runtime-result'
import {
  AgentConfigListParamsSchema,
  AgentConfigReadParamsSchema,
  AgentConfigWriteParamsSchema
} from '../../../../shared/agent-config'
import {
  listAgentConfigFiles,
  readAgentConfigFile,
  writeAgentConfigFile
} from '../../../agent-config/files'

/**
 * Thin mount over the native account snapshot and filesystem helpers. Domain
 * outcomes (unsupported lane, validation block, external-edit conflict) travel
 * as typed values inside {ok:true}; only system-side problems are traced as
 * failures — a blocked save is the guard working, not a malfunction. The WSL
 * boundary is a documented first-phase limit, so it is NOT a failure trace;
 * an unavailable managed home (ownership failure / unreadable) is system-side.
 */
export const WORKBENCH_AGENT_CONFIG_METHODS = [
  defineWorkbenchMethod(
    {
      name: 'workbench.agent-config.list',
      permission: 'workspace',
      params: AgentConfigListParamsSchema,
      handler: (params, { runtime }) =>
        workbenchRuntimeResult(async () => {
          const { claude, codex } = await runtime.getAccountsSnapshot()
          return listAgentConfigFiles(params.agent, { claude, codex })
        })
    },
    (result) =>
      result.ok && result.value.support === 'unavailable'
        ? `agent-config-${result.value.code}`
        : undefined
  ),
  defineWorkbenchMethod(
    {
      name: 'workbench.agent-config.read',
      permission: 'workspace',
      params: AgentConfigReadParamsSchema,
      handler: (params, { runtime }) =>
        workbenchRuntimeResult(async () => {
          const { claude, codex } = await runtime.getAccountsSnapshot()
          return readAgentConfigFile(params.agent, params.fileId, { claude, codex })
        })
    },
    (result) =>
      result.ok && result.value.status === 'error' && result.value.code !== 'wsl-unsupported'
        ? `agent-config-${result.value.code}`
        : undefined
  ),
  defineWorkbenchMethod(
    {
      name: 'workbench.agent-config.write',
      permission: 'workspace',
      params: AgentConfigWriteParamsSchema,
      handler: (params, { runtime }) =>
        workbenchRuntimeResult(async () => {
          const { claude, codex } = await runtime.getAccountsSnapshot()
          return writeAgentConfigFile(params, { claude, codex })
        })
    },
    (result) =>
      result.ok && result.value.status === 'error' && result.value.code !== 'wsl-unsupported'
        ? `agent-config-${result.value.code}`
        : undefined
  )
]
