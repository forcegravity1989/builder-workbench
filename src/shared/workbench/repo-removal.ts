import { z } from 'zod'
import { getRepoExecutionHostId, normalizeExecutionHostId } from '../execution-host/execution-host'
import type { Repo } from '../repository/repo-types'
import type { ProjectGroup } from '../project/groups/project-group-types'
import { getProjectGroupSubtreeIds } from '../project/groups/project-groups'
import { requiredString } from '../rpc-contract/rpc-param-primitives'

export const WorkbenchRepoRemoval = z.object({
  repoId: requiredString('Missing repository ID'),
  hostId: z.string().transform((value, ctx) => {
    const hostId = normalizeExecutionHostId(value)
    if (!hostId) {
      ctx.addIssue({ code: 'custom', message: 'Invalid host ID' })
      return z.NEVER
    }
    return hostId
  }),
  path: z.string().min(1),
  addedAt: z.number(),
  // Why: cascade-delete the abandoned automations only when a human-confirmed removal
  // opts in; automatic purge/rollback callers omit it so they never delete automations (#754).
  cascadeAutomations: z.boolean().optional()
})

export type ConfirmedRepoRegistration = z.output<typeof WorkbenchRepoRemoval>
export const WorkbenchGuardedRepoRemoval = WorkbenchRepoRemoval.omit({ hostId: true })
export const RepoRegistrationSnapshotSchema = WorkbenchGuardedRepoRemoval.omit({ repoId: true })
export type RepoRegistrationSnapshot = z.output<typeof RepoRegistrationSnapshotSchema>

export const WorkbenchGroupRemoval = z.object({
  groupId: requiredString('Missing project group ID'),
  members: z.array(WorkbenchRepoRemoval)
})

export function hasConfirmedGroupMembership(
  groups: readonly ProjectGroup[],
  repos: readonly Repo[],
  groupId: string,
  expected: readonly ConfirmedRepoRegistration[]
): boolean {
  const deletedGroupIds = getProjectGroupSubtreeIds(groups, groupId)
  const members = repos.filter(
    (repo) => repo.projectGroupId && deletedGroupIds.has(repo.projectGroupId)
  )
  const confirmed = new Set(
    expected.map((member) => findConfirmedRepoRegistration(members, member))
  )
  return (
    groups.some((group) => group.id === groupId) &&
    members.length === expected.length &&
    confirmed.size === members.length &&
    !confirmed.has(null)
  )
}

export function findConfirmedRepoRegistration(
  repos: readonly Repo[],
  expected: ConfirmedRepoRegistration
): Repo | null {
  const matches = repos.filter(
    (repo) => repo.id === expected.repoId && getRepoExecutionHostId(repo) === expected.hostId
  )
  const repo = matches[0]
  return matches.length === 1 && repo.path === expected.path && repo.addedAt === expected.addedAt
    ? repo
    : null
}
