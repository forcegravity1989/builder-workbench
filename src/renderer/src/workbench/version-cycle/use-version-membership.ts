import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useManagedProject } from '../ManagedProjectContext'
import type { ManagedTaskPort } from '../managed-task-port'
import type { CycleTaskReference } from './ports'
import { useAppStore } from '@/store'
import { useSnapshotCache } from '../snapshot-cache'
import type { TaskReadHome } from '../task-reference-repo'
import {
  emptyMembershipRead,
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
  const projectMembership = useProjectMembership(
    scope && plan ? managed?.taskPort : undefined,
    plan?.version,
    plan?.cycleId,
    plan?.goals
  )
  const version = plan?.version
  const entry = repo && version ? membershipEntry(repo, version) : noMembership
  const { issues, error, busy } = useSnapshotCache(entry)
  useEffect(() => {
    if (repo && version) {
      void refreshVersionIssues(repo, version)
    }
  }, [repo, version, entry])
  const refresh = useCallback(
    () => (repo && version ? refreshVersionIssues(repo, version, true) : Promise.resolve()),
    [repo, version]
  )
  const goals = plan?.goals
  const references = useMemo(
    () => (issues && version && goals ? versionIssueReferences(issues, version, goals) : null),
    [issues, version, goals]
  )
  return managed
    ? projectMembership
    : {
        references,
        error: error ?? (scope && version && !repo ? '未找到本版所属仓库' : null),
        busy,
        refresh
      }
}

function useProjectMembership(
  port: ManagedTaskPort | undefined,
  version: string | undefined,
  cycleId: string | undefined,
  goals: readonly { goalId: string }[] | undefined
) {
  const key = JSON.stringify(goals?.map((goal) => goal.goalId) ?? [])
  const request = useMemo(
    () =>
      port && version
        ? {
            port,
            version,
            cycleId,
            goals: parseGoalIds(key)
          }
        : null,
    [port, version, cycleId, key]
  )
  const [result, setResult] = useState<{
    request: typeof request
    references: CycleTaskReference[] | null
    error: string | null
    busy: boolean
  }>()
  const generation = useRef(0)
  const refresh = useCallback(async () => {
    if (!request) {
      return
    }
    const token = ++generation.current
    setResult({ request, references: null, error: null, busy: true })
    try {
      const references = await request.port.membership(
        request.version,
        request.cycleId,
        request.goals
      )
      if (token === generation.current) {
        setResult({ request, references, error: null, busy: false })
      }
    } catch (reason) {
      if (token === generation.current) {
        setResult({
          request,
          references: null,
          error: reason instanceof Error ? reason.message : '无法读取项目任务。',
          busy: false
        })
      }
    }
  }, [request])
  useEffect(() => {
    void refresh()
    return () => {
      generation.current++
    }
  }, [refresh])
  const state = request && result?.request === request ? result : null
  return {
    references: state?.references ?? null,
    error: state?.error ?? null,
    busy: state?.busy ?? !!request,
    refresh
  }
}

function parseGoalIds(key: string) {
  const ids: string[] = JSON.parse(key)
  return ids.map((goalId) => ({ goalId }))
}
