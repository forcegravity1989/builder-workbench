import { useMemo } from 'react'
import { openManagedIssueDetail } from './shared-project-issue-return'
import { useProjectIssueSource } from './shared-project-issues'
import { issueKey } from './version-acceptance/acceptance-issue-annotations'
import type { TaskPort } from './version-cycle/ports'

export type ManagedTaskPort = TaskPort & { source?: ReturnType<typeof useProjectIssueSource> }

// Membership and row details must reflect the same provider read.
export function useManagedTaskPort(
  id: string,
  version: string | null,
  fallback: TaskPort
): ManagedTaskPort {
  const source = useProjectIssueSource(id, version)
  return useMemo<ManagedTaskPort>(() => {
    if (!source) {
      return fallback
    }
    const read: TaskPort['listVersion'] = async (_scope, refs) => {
      await source.entry.pending
      source.current()
      const list = source.entry.read()
      if (!list || list.failures.length) {
        throw new Error(list?.failures.join('、') || '请刷新任务。')
      }
      const batch = new Map(list.issues.map((task) => [issueKey(task.reference), task]))
      return refs.map((reference) => {
        const task = batch.get(issueKey(reference))
        if (!task) {
          throw new Error(`无法核对 ${reference.repository} #${reference.number}，请刷新任务。`)
        }
        return { kind: 'ready' as const, reference, task: { ...task, reference } }
      })
    }
    return {
      source,
      cacheKey: () => JSON.stringify([source.key, source.entry.read()?.issues[0]?.readAt]),
      listVersion: read,
      refresh: read,
      openDetail: (task) => openManagedIssueDetail(task, source.current)
    }
  }, [source, fallback])
}
