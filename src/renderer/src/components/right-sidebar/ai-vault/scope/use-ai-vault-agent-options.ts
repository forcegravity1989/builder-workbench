import { useEffect, useMemo, useState } from 'react'
import {
  useDetectedAgents,
  type AgentDetectionTarget
} from '@/lib/agent-session/launch/inventory/useDetectedAgents'
import {
  AI_VAULT_AGENTS,
  aiVaultHistoryAgents,
  isAiVaultAgent,
  type AiVaultAgent,
  type AiVaultSession
} from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import {
  ALL_EXECUTION_HOSTS_SCOPE,
  LOCAL_EXECUTION_HOST_ID,
  parseRoutableExecutionHostId,
  type ExecutionHostScope
} from '../../../../../../shared/execution-host/execution-host'

export function useAiVaultAgentOptions(
  scope: ExecutionHostScope,
  history: readonly AiVaultSession[],
  results: readonly AiVaultSession[]
): readonly AiVaultAgent[] {
  const host = parseRoutableExecutionHostId(scope)
  const allHosts = scope === ALL_EXECUTION_HOSTS_SCOPE
  let target: AgentDetectionTarget | undefined
  if (host?.kind === 'ssh') {
    target = { kind: 'ssh', connectionId: host.targetId }
  } else if (host?.kind === 'runtime') {
    target = { kind: 'runtime', environmentId: host.environmentId }
  } else if (allHosts || host?.kind === 'local') {
    target = { kind: 'local' }
  }
  // All hosts uses the local inventory and loaded history without probing every remote host.
  const { detectedIds } = useDetectedAgents(target, 'all')

  const resultAgents = useMemo(
    () =>
      new Set(
        results
          .filter(
            (session) => allHosts || (session.executionHostId ?? LOCAL_EXECUTION_HOST_ID) === scope
          )
          .map((session) => session.agent)
      ),
    [allHosts, results, scope]
  )
  const [seenSearchAgents, setSeenSearchAgents] = useState<
    ReadonlyMap<ExecutionHostScope, ReadonlySet<AiVaultAgent>>
  >(() => new Map())
  useEffect(() => {
    if (resultAgents.size === 0) {
      return
    }
    // Keep a search-only agent selectable after excluding its hits with the filter.
    setSeenSearchAgents((current) => {
      const previous = current.get(scope)
      if (previous && [...resultAgents].every((agent) => previous.has(agent))) {
        return current
      }
      return new Map(current).set(scope, new Set([...(previous ?? []), ...resultAgents]))
    })
  }, [resultAgents, scope])

  return useMemo(() => {
    const available = new Set(detectedIds?.filter(isAiVaultAgent).flatMap(aiVaultHistoryAgents))
    for (const session of history) {
      if (allHosts || (session.executionHostId ?? LOCAL_EXECUTION_HOST_ID) === scope) {
        available.add(session.agent)
      }
    }
    for (const agent of seenSearchAgents.get(scope) ?? []) {
      available.add(agent)
    }
    for (const agent of resultAgents) {
      available.add(agent)
    }
    return AI_VAULT_AGENTS.filter((agent) => available.has(agent))
  }, [allHosts, detectedIds, history, resultAgents, scope, seenSearchAgents])
}
