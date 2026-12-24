import { useSyncExternalStore } from 'react'
import type { ModelConnectionMappings } from '../../../../shared/workbench/agent-model-connection'

export type AgentConnectionDraft = {
  providerId: string
  option: string
  mappings: ModelConnectionMappings
  models?: string[]
  detailsOpen: boolean
}
const drafts = new Map<string, AgentConnectionDraft>()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useAgentConnectionDraft(key: string) {
  const draft = useSyncExternalStore(subscribe, () => drafts.get(key) ?? null)
  const update = (value: AgentConnectionDraft | null) => {
    if (value) {
      drafts.set(key, value)
    } else {
      drafts.delete(key)
    }
    listeners.forEach((listener) => listener())
  }
  return { draft, update }
}
