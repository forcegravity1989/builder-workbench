import { useMemo } from 'react'
import { teamHostLabels } from '../../../shared/team-host-refresh'
import type { TeamHostSyncResult } from '../../../shared/team-directory'
import { createSnapshotCache, useSnapshotCache } from './snapshot-cache'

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

export function publishTeamHostMembers(
  next: Members,
  options?: { preserveOthers?: boolean }
): void {
  if (options?.preserveOthers) {
    const updated = new Set(next.map(({ environmentId }) => environmentId))
    next = [...members.read().filter(({ environmentId }) => !updated.has(environmentId)), ...next]
  }
  members.publish(next)
  publishTeamMemberNames(
    next.map(({ memberId, name }) => ({ member_id: memberId, name })),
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

export function useTeamHostLabels(
  environments: readonly { id: string; name: string }[]
): Map<string, string> {
  const hosts = useSnapshotCache(members)
  const labels = useSnapshotCache(names)
  return useMemo(() => teamHostLabels(environments, hosts, labels), [environments, hosts, labels])
}
