import type { RuntimeAccessMode } from '../remote-runtime/session-graph/runtime-session-contracts'

// A grant can change while connected. Pairing metadata is only a fallback.
export function isReadOnlyHost(saved?: RuntimeAccessMode, current?: RuntimeAccessMode): boolean {
  return (current ?? saved) === 'team-read'
}
