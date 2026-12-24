import { useEffect, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store'
import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { Repo } from '../../../shared/repository/repo-types'
import type { PlanningMaterial } from '../../../shared/workbench/version-material'
import {
  nativeProjectManifest,
  projectExecutionRepos,
  projectRepositoryKey,
  sharedProjectId,
  projectPrefix
} from '../../../shared/workbench/team-project'
import type { VersionCatalogEntry } from '../../../shared/workbench/version-catalog'
import type { Loaded } from './shared-project-data'

export function managedDisplayName(data: Loaded) {
  return data.charter?.name?.trim() || data.project.name
}

export type SharedProjectVersions = {
  id: string
  name: string
  associationKey: string
  revision: string
  validUntil: number
  repositories: readonly string[]
  plans: readonly PlanningMaterial[]
  anchorId?: string
  local?: boolean
}

// Only the locator survives restart. The current W3 subject must reauthorize
// the material on every load.
const indexKey = 'bw.project.version-addresses'
const listeners = new Set<() => void>()
let snapshot: readonly SharedProjectVersions[] = []
const deadlines = new Map<string, number>()
const pending = new Map<string, symbol>()
const renewals = new Map<string, number>()

function locators(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(indexKey) ?? '[]')
    return Array.isArray(value)
      ? value.filter(
          (id): id is string => typeof id === 'string' && !!sharedProjectId(projectPrefix + id)
        )
      : []
  } catch {
    return []
  }
}

// The registration survives removal of its team pointer, a sign-out, and a
// restart before the first successful version read. A locator alone is not proof of ownership.
export function projectRegistrations() {
  const anchors = new Map<string, string>()
  const prefix = 'bw.project.local.'
  try {
    for (const key of Object.keys(localStorage)) {
      const id = key.startsWith(prefix) && sharedProjectId(projectPrefix + key.slice(prefix.length))
      const value = id && localStorage.getItem(key)
      if (id && value) {
        anchors.set(id, value)
      }
    }
  } catch {
    // When ownership cannot be checked, keep the native folder entrance only.
    const repos = useAppStore.getState().repos.filter((repo) => repo.kind === 'folder')
    return { anchors: new Set(repos.map((repo) => repo.id)), byId: new Map<string, string>() }
  }
  return { anchors: new Set(anchors.values()), byId: anchors }
}

export function forgetRegisteredLocalVersions() {
  for (const anchor of projectRegistrations().anchors) {
    forgetSharedProjectVersions(`local:${anchor}`)
  }
}

function emit() {
  for (const notify of listeners) {
    notify()
  }
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export function useSharedProjectVersions() {
  return useSyncExternalStore(subscribe, () => snapshot)
}
export function sharedProjectVersions(id: string) {
  return snapshot.find((project) => project.id === id && project.validUntil > Date.now())
}
function cancel(id: string) {
  pending.delete(id)
  window.clearTimeout(deadlines.get(id))
  window.clearTimeout(renewals.get(id))
  deadlines.delete(id)
  renewals.delete(id)
}
export function forgetSharedProjectVersions(id: string) {
  cancel(id)
  if (snapshot.some((project) => project.id === id)) {
    snapshot = snapshot.filter((project) => project.id !== id)
    emit()
  }
}

export function publishSharedProjectVersions(project: SharedProjectVersions) {
  const { id, anchorId, local, validUntil } = project
  if (!local && (!Number.isFinite(validUntil) || validUntil <= Date.now())) {
    forgetSharedProjectVersions(id)
    return
  }
  if (anchorId) {
    if (local && projectRegistrations().anchors.has(anchorId)) {
      forgetSharedProjectVersions(id)
      return
    }
    if (local && snapshot.some((row) => !row.local && row.anchorId === anchorId)) {
      return
    }
    if (!local) {
      forgetSharedProjectVersions(`local:${anchorId}`)
    }
  }
  cancel(id)
  if (!local) {
    const ids = locators()
    try {
      localStorage.setItem(`bw.project.subject.${id}`, project.associationKey)
    } catch {
      /* Reauthorization will be required from the team wall. */
    }
    if (!ids.includes(id)) {
      try {
        localStorage.setItem(indexKey, JSON.stringify([...ids, id]))
      } catch {
        /* Disabled storage only limits restoration, never the current read. */
      }
    }
    const remaining = validUntil - Date.now()
    deadlines.set(
      id,
      window.setTimeout(() => forgetSharedProjectVersions(id), remaining)
    )
    if (remaining > 15000) {
      renewals.set(
        id,
        window.setTimeout(() => void restore(id), remaining - 15000)
      )
    }
  }
  const previous = snapshot.find((row) => row.id === id)
  snapshot = [...snapshot.filter((row) => row.id !== id), project].sort((a, b) =>
    a.id.localeCompare(b.id)
  )
  if (
    !previous ||
    previous.revision !== project.revision ||
    previous.associationKey !== project.associationKey ||
    previous.anchorId !== anchorId ||
    previous.name !== project.name ||
    JSON.stringify(previous.repositories) !== JSON.stringify(project.repositories)
  ) {
    emit()
  }
}

async function restore(id: string) {
  const token = Symbol()
  pending.set(id, token)
  try {
    const { decode } = await import('./shared-project-data')
    if (pending.get(id) !== token) {
      return
    }
    const record = await window.api.teamCollaboration.project({ action: 'read', id })
    if (pending.get(id) !== token || record.id !== id) {
      return
    }
    if (localStorage.getItem(`bw.project.subject.${id}`) !== record.associationKey) {
      forgetSharedProjectVersions(id)
      return
    }
    const data = decode(record)
    const anchorId = record.canWrite
      ? (localStorage.getItem(`bw.project.local.${id}`) ?? undefined)
      : undefined
    publishSharedProjectVersions({
      id,
      name: managedDisplayName(data),
      revision: data.revision,
      associationKey: record.associationKey,
      validUntil: record.validUntil,
      plans: data.plans,
      repositories: data.manifest.repositories,
      anchorId
    })
  } catch {
    if (pending.get(id) === token) {
      forgetSharedProjectVersions(id)
    }
  }
}

export function useRestoreSharedProjectVersions() {
  const repos = useAppStore((state) => state.repos)
  const { projects, setups } = useAppStore(getProjectHostSetupProjectionFromState)
  useEffect(() => {
    const anchors = new Set<string>()
    const registered = projectRegistrations().anchors
    for (const repo of repos) {
      if (repo.kind !== 'folder' || getRepoExecutionHostId(repo) !== 'local') {
        continue
      }
      const manifest = nativeProjectManifest(repo, repos, projects, setups)
      if (!manifest) {
        continue
      }
      const id = `local:${repo.id}`
      if (registered.has(repo.id)) {
        forgetSharedProjectVersions(id)
        continue
      }
      anchors.add(id)
      const cached = sharedProjectVersions(id)
      if (cached && JSON.stringify(cached.repositories) === JSON.stringify(manifest.repositories)) {
        continue
      }
      const token = Symbol()
      pending.set(id, token)
      void Promise.all([
        import('./shared-project-data'),
        window.api.teamCollaboration.projectMaterial({ anchorId: repo.id, action: 'peek' })
      ])
        .then(([{ decode, localRecord }, material]) => {
          if (!material || pending.get(id) !== token) {
            return
          }
          const data = decode(localRecord(repo.id, manifest, material))
          publishSharedProjectVersions({
            id,
            associationKey: id,
            revision: data.revision,
            validUntil: Infinity,
            local: true,
            anchorId: repo.id,
            name: managedDisplayName(data),
            repositories: manifest.repositories,
            plans: data.plans
          })
        })
        .catch(() => {
          if (pending.get(id) === token) {
            forgetSharedProjectVersions(id)
          }
        })
    }
    for (const item of snapshot) {
      if (item.local && !anchors.has(item.id)) {
        forgetSharedProjectVersions(item.id)
      }
    }
    return () => {
      for (const id of anchors) {
        pending.delete(id)
      }
    }
  }, [repos, projects, setups])
  useEffect(() => {
    const restoreAll = () => {
      for (const id of locators()) {
        if (!sharedProjectVersions(id) && !pending.has(id)) {
          void restore(id)
        }
      }
    }
    const clear = () => {
      forgetRegisteredLocalVersions()
      for (const id of pending.keys()) {
        if (!id.startsWith('local:')) {
          pending.delete(id)
        }
      }
      for (const item of snapshot) {
        if (!item.local) {
          forgetSharedProjectVersions(item.id)
        }
      }
    }
    const unsubscribe = window.api.w3Account?.onStatusChanged((status) => {
      clear()
      if (status.state === 'signed-in') {
        restoreAll()
      }
    })
    const resume = () => {
      if (document.visibilityState === 'visible') {
        for (const item of snapshot) {
          if (!item.local && item.validUntil <= Date.now()) {
            forgetSharedProjectVersions(item.id)
          }
        }
        restoreAll()
      }
    }
    document.addEventListener('visibilitychange', resume)
    restoreAll()
    return () => {
      unsubscribe?.()
      document.removeEventListener('visibilitychange', resume)
      clear()
    }
  }, [])
}

export { projectExecutionRepos }

export function projectRepoKey(project: SharedProjectVersions | undefined, repos: readonly Repo[]) {
  return (
    project &&
    JSON.stringify(
      projectExecutionRepos(project, repos).map((repo) => [repo.id, projectRepositoryKey(repo)])
    )
  )
}

export function sharedBindingIsCurrent(
  repoId: string,
  binding: { version: string; goalId?: string; projectCycleId?: string }
) {
  return (
    snapshot.filter(
      (project) =>
        project.validUntil > Date.now() &&
        project.plans.some(
          (plan) =>
            plan.cycleId === binding.projectCycleId &&
            plan.version === binding.version &&
            (!binding.goalId || plan.goals.some((goal) => goal.goalId === binding.goalId))
        ) &&
        projectExecutionRepos(project, useAppStore.getState().repos).some(
          (repo) => repo.id === repoId
        )
    ).length === 1
  )
}

export function projectPlanEntry(plan: PlanningMaterial): VersionCatalogEntry {
  return {
    version: plan.version,
    mergeStatus: 'unknown',
    material: {},
    problems: [],
    goals: plan.goals,
    workspaces: [],
    state: 'working'
  }
}
