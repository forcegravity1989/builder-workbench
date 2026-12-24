import { useEffect, useState } from 'react'
import { useAppStore } from '@/store'
import { projectRepositoryKey } from '../../../shared/workbench/team-project'
import { parseCodeHubRemote } from '../../../shared/codehub'
import { resolveMemberGoalId } from '../../../shared/workbench/version-membership'
import {
  VersionTaskSnapshotSchema,
  type VersionTaskSnapshot
} from '../../../shared/workbench/version-material'
import type { CycleTaskSnapshot } from './version-cycle/ports'
import {
  projectExecutionRepos,
  projectRepoKey,
  sharedProjectVersions,
  useSharedProjectVersions
} from './shared-project-versions'

export type ProjectIssueList = { issues: CycleTaskSnapshot[]; failures: string[] }

export function useSharedProjectIssues(
  projectId: string,
  version: string | undefined,
  refresh = 0
) {
  const project = useSharedProjectVersions().find((row) => row.id === projectId)
  const plan = project?.plans.find((row) => row.version === version)
  const sources = useAppStore((state) => projectRepoKey(project, state.repos))
  const [read, setRead] = useState<{ key: string; list: ProjectIssueList }>()
  const key =
    plan &&
    JSON.stringify([
      projectId,
      project?.associationKey,
      project?.revision,
      sources,
      plan.cycleId,
      version,
      refresh
    ])
  useEffect(() => {
    if (!key || !version) {
      return
    }
    let active = true
    void readProjectIssues(projectId, version).then(
      (list) => {
        if (active) {
          setRead({ key, list })
        }
      },
      (cause) => {
        if (active) {
          setRead({
            key,
            list: {
              issues: [],
              failures: [cause instanceof Error ? cause.message : '读取任务失败']
            }
          })
        }
      }
    )
    return () => {
      active = false
    }
  }, [projectId, version, key])
  return key && read?.key === key ? read.list : undefined
}

const pending = new Map<string, Promise<ProjectIssueList>>()
export function readProjectIssues(projectId: string, version: string) {
  const project = sharedProjectVersions(projectId)
  const key = JSON.stringify([
    projectId,
    version,
    project?.associationKey,
    project?.revision,
    projectRepoKey(project, useAppStore.getState().repos)
  ])
  const prior = pending.get(key)
  if (prior) {
    return prior
  }
  const result = queryIssues(projectId, version).finally(() => pending.delete(key))
  pending.set(key, result)
  return result
}
export async function queryIssues(
  projectId: string,
  version: string,
  target?: { repository: string; repoId: string },
  draft?: { cycleId?: string; goals: readonly { goalId: string }[] }
): Promise<ProjectIssueList> {
  const project = sharedProjectVersions(projectId)
  const plan = draft ?? project?.plans.find((row) => row.version === version)
  if (!project || !plan) {
    throw new Error('项目版本不可用，请刷新项目。')
  }
  const goalIds = new Set(plan.goals.map((item) => item.goalId))
  const issues: CycleTaskSnapshot[] = []
  const failures: string[] = []
  const state = useAppStore.getState()
  const linked = projectExecutionRepos(project, state.repos)
  if (
    target &&
    !linked.some(
      (repo) => repo.id === target.repoId && projectRepositoryKey(repo) === target.repository
    )
  ) {
    throw new Error('添加的代码仓与任务来源不一致，请核对仓库地址。')
  }
  const conflicts = new Set(
    state.allWorktrees().flatMap((tree) => {
      const binding = tree.workbenchVersionBinding
      if (
        tree.isArchived ||
        tree.runtimeOwnerEnvironmentId ||
        (tree.hostId ?? 'local') !== 'local' ||
        binding?.version !== version ||
        binding.projectCycleId === plan.cycleId
      ) {
        return []
      }
      const repo = linked.find((row) => row.id === tree.repoId)
      return repo ? [projectRepositoryKey(repo)] : []
    })
  )
  const remaining = [...new Set(project.repositories)].filter(
    (key) => !target || key === target.repository
  )
  const current = () => {
    const latest = sharedProjectVersions(projectId)
    return latest?.associationKey === project.associationKey && latest.revision === project.revision
  }
  // Bound parallelism for teams with many repositories. Each remote has its
  // own identity; issue numbers are only unique within that remote.
  const read = async () => {
    while (remaining.length && current()) {
      const repository = remaining.shift()
      if (!repository) {
        return
      }
      if (conflicts.has(repository)) {
        failures.push(`${repository} · 已有同名版本的独立工作区，无法区分任务归属。`)
        continue
      }
      const provider = parseCodeHubRemote(repository) ? 'codehub' : 'github'
      try {
        const rows = await window.api.teamCollaboration.projectIssues({
          id: projectId,
          repository,
          version
        })
        const readAt = new Date().toISOString()
        for (const { number, title, state, url, labels, assignee } of rows) {
          const sourceVersion =
            provider === 'github'
              ? labels
                  .find((name) => name.toLowerCase() === `bw:plan:${version}`.toLowerCase())
                  ?.slice('bw:plan:'.length)
              : undefined
          const goalId =
            resolveMemberGoalId(title, version, goalIds) ??
            (sourceVersion ? resolveMemberGoalId(title, sourceVersion, goalIds) : undefined)
          issues.push({
            reference: { provider, repository, number, ...(goalId ? { goalId } : {}) },
            source: { kind: 'task-source', hostId: 'local', provider, projectId: repository },
            iid: number,
            title,
            state,
            url,
            labels,
            ...(assignee ? { assignee } : {}),
            readAt
          })
        }
      } catch (error) {
        const reason =
          error instanceof Error
            ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
            : '读取失败'
        failures.push(`${repository} · ${reason}`)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, remaining.length) }, read))
  if (!current()) {
    throw new Error('项目资料已变化，请重新读取。')
  }
  issues.sort(
    (a, b) => a.reference.repository.localeCompare(b.reference.repository) || a.iid - b.iid
  )
  return { issues, failures }
}

export async function loadSharedProjectIssues(
  projectId: string,
  version: string
): Promise<VersionTaskSnapshot[]> {
  const { issues, failures } = await readProjectIssues(projectId, version)
  if (failures.length) {
    throw new Error(`无法获取全部代码仓的任务，验收快照未写入。${failures.join('、')}`)
  }
  return issues.map((item) => VersionTaskSnapshotSchema.parse({ ...item, kind: 'ready' }))
}
