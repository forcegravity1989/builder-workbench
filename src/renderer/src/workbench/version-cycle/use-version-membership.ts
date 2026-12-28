import { useCallback, useEffect, useMemo } from 'react'
import { useManagedProject } from '../ManagedProjectContext'
import { emptyProjectIssues, type ProjectIssueList } from '../shared-project-issues'
import type { CycleTaskReference } from './ports'
import { useAppStore } from '@/store'
import { useSnapshotCache } from '../snapshot-cache'
import type { TaskReadHome } from '../task-reference-repo'
import {
  emptyMembershipRead,
  issueGoal,
  membershipEntry,
  membershipRepo,
  refreshVersionIssues,
  versionIssueReferences
} from './version-membership'

const noMembership = {
  read: () => emptyMembershipRead,
  subscribe: () => () => {}
}

export type VersionMembership = ReturnType<typeof useVersionMembership>

export function useVersionMembership(
  scope: TaskReadHome | null,
  plan:
    | { version: string; cycleId?: string; goals: readonly { goalId: string }[] }
    | null
    | undefined
) {
  const managed = useManagedProject()
  const repo = useAppStore((state) => (managed ? null : membershipRepo(state.repos, scope)))
  const version = plan?.version
  const cycleId = plan?.cycleId
  const source = scope && version ? managed?.taskPort?.source : undefined
  const project = useSnapshotCache<ProjectIssueList | undefined>(
    source?.entry ?? emptyProjectIssues
  )
  const entry = repo && version ? membershipEntry(repo, version) : noMembership
  const { issues, error, busy } = useSnapshotCache(entry)
  const mismatch = source && source.version !== version
  const load = useCallback(
    (force: boolean) => {
      if (source && !mismatch) {
        return source.refresh(force, cycleId)
      }
      return repo && version ? refreshVersionIssues(repo, version, force) : Promise.resolve()
    },
    [repo, version, source, mismatch, cycleId]
  )
  useEffect(() => {
    void load(false)
  }, [load])
  const refresh = useCallback(() => load(true), [load])
  const goals = plan?.goals
  const references = useMemo<CycleTaskReference[] | null>(() => {
    if (!version || !goals || mismatch) {
      return null
    }
    if (!project) {
      return issues ? versionIssueReferences(issues, version, goals) : null
    }
    if (project.failures.length) {
      return null
    }
    const goalIds = new Set(goals.map((goal) => goal.goalId))
    return project.issues.map(({ title, reference: { provider, repository, number }, labels }) => {
      const goalId = issueGoal(title, version, goalIds, provider === 'github' ? labels : undefined)
      return { provider, repository, number, ...(goalId ? { goalId } : {}) }
    })
  }, [issues, project, mismatch, version, goals])
  return {
    references,
    error: mismatch
      ? '工作稿版本与当前工作区不一致，请重新核对。'
      : project?.failures.join('、') ||
        error ||
        (scope && version && !repo && !managed ? '未找到本版所属仓库' : null),
    busy: source ? !mismatch && !project : busy,
    refresh
  }
}
