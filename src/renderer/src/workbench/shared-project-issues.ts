import { useEffect, useMemo } from 'react'
import { useAppStore } from '@/store'
import { projectRepositoryKey } from '../../../shared/workbench/team-project'
import { parseCodeHubRemote } from '../../../shared/codehub'
import { loadMembership, issueGoal } from './version-cycle/version-membership'
import { createSnapshotCache, useSnapshotCache } from './snapshot-cache'
import {
  VersionTaskSnapshotSchema,
  type VersionTaskSnapshot
} from '../../../shared/workbench/version-material'
import type { CycleTaskSnapshot } from './version-cycle/ports'
import {
  localRegistration,
  projectExecutionRepos,
  projectRepoKey,
  sharedProjectVersions,
  useSharedProjectVersions
} from './shared-project-versions'

export type ProjectIssueList = { issues: CycleTaskSnapshot[]; failures: string[] }

const cache = createSnapshotCache<ProjectIssueList | undefined>(() => undefined)
function issueSource(
  id: string,
  version: string,
  sources: string | undefined,
  association: string | undefined,
  revision: string | null | undefined
) {
  const key = JSON.stringify([id, version, association, revision, sources])
  const entry = cache(key)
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
  const refresh = (force = false, cycleId?: string) =>
    loadMembership(
      entry,
      force,
      async () => {
        current()
        const result = await queryIssues(id, version, undefined, cycleId)
        current()
        return result
      },
      () => undefined,
      (reason) => ({
        issues: [],
        failures: [reason instanceof Error ? reason.message : '读取任务失败']
      })
    )
  return { key, version, entry, refresh, current }
}

export function useProjectIssueSource(id: string, version: string | null | undefined) {
  const project = useSharedProjectVersions().find((row) => row.id === id)
  const sources = useAppStore((state) => projectRepoKey(project, state.repos))
  const association = project?.associationKey
  const revision = project?.revision
  return useMemo(
    () =>
      version && association ? issueSource(id, version, sources, association, revision) : undefined,
    [id, version, sources, association, revision]
  )
}
export function useSharedProjectIssues(
  projectId: string,
  version: string | undefined,
  refresh = 0
) {
  const source = useProjectIssueSource(projectId, version)
  const list = useSnapshotCache<ProjectIssueList | undefined>(source?.entry ?? emptyProjectIssues)
  useEffect(() => {
    void source?.refresh()
  }, [source, refresh])
  return list
}
export const emptyProjectIssues = { read: () => undefined, subscribe: () => () => {} }

export async function readProjectIssues(projectId: string, version: string) {
  const project = sharedProjectVersions(projectId)
  const source = issueSource(
    projectId,
    version,
    projectRepoKey(project, useAppStore.getState().repos),
    project?.associationKey,
    project?.revision
  )
  await source.refresh()
  source.current()
  const list = source.entry.read()
  if (!list) {
    throw new Error('请刷新项目任务。')
  }
  return list
}
export async function queryIssues(
  projectId: string,
  version: string,
  target?: { repository: string; repoId: string },
  cycleId?: string
): Promise<ProjectIssueList> {
  const project = sharedProjectVersions(projectId)
  const plan = project?.plans.find((row) => row.version === version)
  if (!project || (!plan && !cycleId)) {
    throw new Error('项目版本不可用，请刷新项目。')
  }
  const goalIds = new Set(plan?.goals.map((item) => item.goalId))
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
        binding.projectCycleId === (cycleId ?? plan?.cycleId)
      ) {
        return []
      }
      const repo = linked.find((row) => row.id === tree.repoId)
      return repo ? [projectRepositoryKey(repo)] : []
    })
  )
  // A registered folder may have pending additions or lack published checkouts.
  // Ask the main process for the full inventory from the same read it validates.
  const published = project.anchorId ? localRegistration(project.anchorId) : project.id
  const include = (repository: string) => {
    if (!conflicts.has(repository)) {
      return true
    }
    failures.push(`${repository} · 已有同名版本的独立工作区，无法区分任务归属。`)
    return false
  }
  const repositories =
    published && !target
      ? 'all'
      : [...new Set(project.repositories)].filter(
          (key) => (!target || key === target.repository) && include(key)
        )
  const results = repositories.length
    ? await window.api.teamCollaboration.projectIssues({
        id: published ?? projectId,
        repositories,
        version
      })
    : []
  for (const result of results) {
    const { repository } = result
    if (repositories === 'all' && !include(repository)) {
      continue
    }
    if ('error' in result) {
      failures.push(`${repository} · ${result.error}`)
      continue
    }
    const provider = parseCodeHubRemote(repository) ? 'codehub' : 'github'
    for (const { number, title, state, url, labels, assignee } of result.issues) {
      const goalId = issueGoal(title, version, goalIds, provider === 'github' ? labels : undefined)
      issues.push({
        reference: { provider, repository, number, ...(goalId ? { goalId } : {}) },
        source: { kind: 'task-source', hostId: 'local', provider, projectId: repository },
        iid: number,
        title,
        state,
        url,
        labels,
        ...(assignee ? { assignee } : {}),
        readAt: result.readAt
      })
    }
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
