import type { AppState } from '@/store/types'
import type { StoreApi } from 'zustand'
import { teamHostLabels } from '../../../shared/team-host-refresh'
import type { TeamHostSyncResult } from '../../../shared/team-directory'
import { createSnapshotCache } from './snapshot-cache'

type Members = NonNullable<TeamHostSyncResult['hostMembers']>
const members = createSnapshotCache<Members>(() => [])('hosts')
const names = createSnapshotCache(() => new Map<string, string>())('names')

export function publishTeamMemberNames(
  entries: readonly { member_id: string; name?: string }[],
  reset = false
): void {
  const next = reset ? new Map<string, string>() : new Map(names.read())
  let changed = reset
  for (const { member_id, name } of entries) {
    const key = member_id.toLowerCase()
    if (!name?.trim() || name.toLowerCase() === key || next.get(key) === name) {
      continue
    }
    next.set(key, name)
    changed = true
  }
  if (changed) {
    names.publish(next)
  }
}

export function publishTeamHostMembers(next: Members, retained = new Set<string>()): void {
  const previousNames = names.read()
  members.publish(next)
  publishTeamMemberNames(
    next.map(({ memberId, name }) => ({
      member_id: memberId,
      name: retained.has(memberId) ? (previousNames.get(memberId.toLowerCase()) ?? name) : name
    })),
    true
  )
  for (const { memberId } of next) {
    if (!names.read().has(memberId.toLowerCase()) && /^[a-z]+\d+$/i.test(memberId)) {
      void window.api.teamCollaboration
        .resolveMemberName(memberId)
        .then((resolved) => {
          if (resolved && members.read() === next && !names.read().has(memberId.toLowerCase())) {
            publishTeamMemberNames([{ member_id: memberId, name: resolved }])
          }
        })
        .catch(() => undefined)
    }
  }
}

export function hasSavedTeamHosts(
  environments: readonly { id: string; accessMode?: 'full' | 'team-read' }[]
): boolean {
  const identifiedIds = new Set(members.read().map(({ environmentId }) => environmentId))
  return environments.some(
    ({ id, accessMode }) => accessMode === 'team-read' || identifiedIds.has(id)
  )
}

type Catalog = AppState['runtimeEnvironments']

// Always resolve collisions against the complete saved catalog, before any UI filters.
export function withTeamHostLabels(environments: Catalog): Catalog {
  const labels = teamHostLabels(environments, members.read(), names.read())
  let result: Catalog[number][] | undefined
  environments.forEach((environment, index) => {
    const row: typeof environment & { teamHostLabel?: string } = environment
    const label = labels.get(row.id)
    if (label === row.teamHostLabel) {
      return
    }
    if (!result) {
      result = environments.slice()
    }
    const next = { ...row }
    if (label) {
      next.teamHostLabel = label
    } else {
      delete next.teamHostLabel
    }
    result[index] = next
  })
  return result ?? environments
}

// Member replacement also publishes names, including an empty map on revocation.
export function bindTeamHostLabels(store: Pick<StoreApi<AppState>, 'setState'>): () => void {
  return names.subscribe(() => {
    store.setState((state) => {
      const runtimeEnvironments = withTeamHostLabels(state.runtimeEnvironments)
      return runtimeEnvironments === state.runtimeEnvironments ? state : { runtimeEnvironments }
    })
  })
}
