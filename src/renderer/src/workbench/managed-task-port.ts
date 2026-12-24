import { useAppStore } from '@/store'
import { useMemo } from 'react'
import { openManagedIssueDetail } from './shared-project-issue-return'
import { queryIssues } from './shared-project-issues'
import {
  projectRepoKey,
  sharedProjectVersions,
  useSharedProjectVersions
} from './shared-project-versions'
import type { TaskPort, CycleTaskReference, CycleTaskSnapshot } from './version-cycle/ports'

export type ManagedTaskPort = TaskPort & {
  membership(
    planVersion: string,
    cycleId: string | undefined,
    goals: readonly { goalId: string }[]
  ): Promise<CycleTaskReference[]>
}

const keyOf = (ref: CycleTaskReference) =>
  JSON.stringify([ref.provider, ref.repository, ref.number])

// The board asks for membership first, then reads the individual rows. Keep
// both views on the same CLI response for this mount and project revision only.
export function useManagedTaskPort(
  id: string,
  version: string | null,
  fallback: TaskPort
): ManagedTaskPort {
  const record = useSharedProjectVersions().find((row) => row.id === id)
  const revision = record?.revision
  const association = record?.associationKey
  const sources = useAppStore((state) => projectRepoKey(record, state.repos))
  return useMemo<ManagedTaskPort>(() => {
    const current = () => {
      const live = sharedProjectVersions(id)
      if (
        !live ||
        live.associationKey !== association ||
        live.revision !== revision ||
        projectRepoKey(live, useAppStore.getState().repos) !== sources
      ) {
        throw new Error('项目资料或任务来源已变化，请刷新后重试。')
      }
      return live
    }
    let batch = new Map<string, CycleTaskSnapshot>()
    let pending: Promise<CycleTaskReference[]> | undefined
    let stamp = ''
    const membership: ManagedTaskPort['membership'] = async (planVersion, cycleId, goals) => {
      if (!version || version !== planVersion) {
        throw new Error('工作稿版本与当前工作区不一致，请重新核对。')
      }
      current()
      const request: Promise<CycleTaskReference[]> = queryIssues(id, version, undefined, {
        cycleId,
        goals
      }).then(({ issues, failures }) => {
        current()
        if (pending !== request) {
          throw new Error('已切换工作稿。')
        }
        if (failures.length) {
          throw new Error(failures.join('、'))
        }
        batch = new Map(issues.map((task) => [keyOf(task.reference), task]))
        stamp = issues[0]?.readAt ?? ''
        return issues.map((task) => task.reference)
      })
      pending = request
      try {
        return await request
      } finally {
        if (pending === request) {
          pending = undefined
        }
      }
    }
    const read: TaskPort['listVersion'] = async (_scope, refs) => {
      await pending
      current()
      return refs.map((reference) => {
        const task = batch.get(keyOf(reference))
        if (!task) {
          throw new Error(`无法核对 ${reference.repository} #${reference.number}，请刷新任务。`)
        }
        return { kind: 'ready' as const, reference, task }
      })
    }
    return {
      membership,
      cacheKey: () => JSON.stringify([id, version, association, revision, stamp]),
      listVersion: read,
      refresh: read,
      openDetail: async (task, origin) => {
        if (!id) {
          return fallback.openDetail(task, origin)
        }
        return openManagedIssueDetail(task, current)
      }
    }
  }, [id, version, fallback, association, revision, sources])
}
