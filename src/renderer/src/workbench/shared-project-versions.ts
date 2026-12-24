import { useEffect, useMemo, useSyncExternalStore } from 'react'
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
  virtual?: Repo
  preview?: Loaded
}

// Only preview locators survive a restart. Edits use the separate local Git copy.
const indexKey = 'bw.project.version-addresses'
const listeners = new Set<() => void>()
let snapshot: readonly SharedProjectVersions[] = []
const deadlines = new Map<string, number>()
const pending = new Map<string, symbol>()
const previews = new Map<string, Promise<void>>()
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

let addressIndex: ReadonlyMap<string, string> | undefined

export function rememberProjectAddress(id: string, anchorId: string) {
  if (addressIndex?.get(id) === anchorId) {
    return
  }
  localStorage.setItem(`bw.project.local.${id}`, anchorId)
  addressIndex = projectAddresses()
  forgetSharedProjectVersions(id)
  emit()
}

export function editableProjectId(id: string) {
  if (id.startsWith('local:')) {
    return id
  }
  const anchorId = (addressIndex ??= projectAddresses()).get(id)
  return `local:${anchorId ?? `shared:${id}`}`
}

export function useProjectAddresses() {
  return useSyncExternalStore(subscribe, () => (addressIndex ??= projectAddresses()))
}

function projectAddresses() {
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
    // Local project access is independent of browser storage.
  }
  return anchors
}

// A member can import the same set via Orca's folder picker. Fold the
// resulting empty shell only when one authorized project matches exactly.
// Even a draft-only material repository already has a real Git head.
export function emptyFolderSources(
  projects: readonly SharedProjectVersions[],
  addresses: ReadonlyMap<string, string>
) {
  const sources = new Map<string, string>()
  const owners = new Set(addresses.values())
  const shared = projects.filter(
    (row) => (!row.local || row.virtual) && row.validUntil > Date.now()
  )
  for (const folder of projects) {
    if (
      !folder.local ||
      !folder.anchorId ||
      owners.has(folder.anchorId) ||
      folder.revision !== 'empty'
    ) {
      continue
    }
    const matches = shared.filter(
      (row) =>
        row.repositories.length === folder.repositories.length &&
        row.repositories.every((key) => folder.repositories.includes(key))
    )
    if (matches.length === 1) {
      sources.set(folder.anchorId, matches[0].id)
    }
  }
  return sources
}

export function useEmptyFolderSources() {
  const projects = useSharedProjectVersions()
  const addresses = useProjectAddresses()
  return useMemo(() => emptyFolderSources(projects, addresses), [projects, addresses])
}

// Ordinary navigation and workspace binding use only one entry per project.
function navigationProjects(
  projects: readonly SharedProjectVersions[],
  addresses: ReadonlyMap<string, string>
) {
  const aliases = emptyFolderSources(projects, addresses)
  const local = new Set(projects.filter((project) => project.local).map((project) => project.id))
  return projects.filter((project) => {
    if (project.anchorId && aliases.has(project.anchorId)) {
      return false
    }
    const anchorId = addresses.get(project.id)
    return !anchorId || !local.has(`local:${anchorId}`)
  })
}

export function useNavigableProjectVersions() {
  const projects = useSharedProjectVersions()
  const addresses = useProjectAddresses()
  return useMemo(() => navigationProjects(projects, addresses), [projects, addresses])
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
  previews.delete(id)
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
        window.setTimeout(() => void restoreProjectPreview(id), remaining - 15000)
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
    previous.validUntil !== validUntil ||
    previous.associationKey !== project.associationKey ||
    previous.anchorId !== anchorId ||
    previous.name !== project.name ||
    JSON.stringify(previous.repositories) !== JSON.stringify(project.repositories)
  ) {
    emit()
  }
}

// The wall, version catalog and background renewal share one preview and one timer.
export function restoreProjectPreview(id: string, explicit = false) {
  const existing = previews.get(id)
  if (existing) {
    return existing
  }
  const request = loadPreview(id, explicit).finally(() => {
    if (previews.get(id) === request) {
      previews.delete(id)
    }
  })
  previews.set(id, request)
  return request
}

async function loadPreview(id: string, explicit: boolean) {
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
    if (!explicit && localStorage.getItem(`bw.project.subject.${id}`) !== record.associationKey) {
      forgetSharedProjectVersions(id)
      return
    }
    const data = decode(record)
    publishSharedProjectVersions({
      id,
      preview: data,
      name: managedDisplayName(data),
      revision: data.revision,
      associationKey: record.associationKey,
      validUntil: record.validUntil,
      plans: data.plans,
      repositories: data.manifest.repositories
    })
  } catch {
    if (pending.get(id) === token) {
      forgetSharedProjectVersions(id)
    }
  }
}

export function publishLocalProject(data: Loaded, anchorId: string, virtual?: Repo) {
  publishSharedProjectVersions({
    id: data.project.id,
    associationKey: data.project.associationKey,
    revision: data.revision,
    validUntil: Infinity,
    local: true,
    anchorId,
    virtual,
    name: managedDisplayName(data),
    repositories: data.manifest.repositories,
    plans: data.plans
  })
}

export function useRestoreSharedProjectVersions() {
  const repos = useAppStore((state) => state.repos)
  const addresses = useProjectAddresses()
  const { projects, setups } = useAppStore(getProjectHostSetupProjectionFromState)
  useEffect(() => {
    const anchors = new Set<string>()
    const inputs = new Map<string, ReturnType<typeof nativeProjectManifest>>()
    for (const [address, anchor] of addresses) {
      if (anchor === `shared:${address}`) {
        inputs.set(anchor, null)
      }
    }
    for (const repo of repos) {
      if (repo.kind !== 'folder' || getRepoExecutionHostId(repo) !== 'local') {
        continue
      }
      const manifest = nativeProjectManifest(repo, repos, projects, setups)
      if (!manifest) {
        continue
      }
      inputs.set(repo.id, manifest)
    }
    for (const [anchorId, manifest] of inputs) {
      const id = `local:${anchorId}`
      anchors.add(id)
      const cached = sharedProjectVersions(id)
      if (
        cached &&
        cached.revision !== 'empty' &&
        (!manifest || JSON.stringify(cached.repositories) === JSON.stringify(manifest.repositories))
      ) {
        continue
      }
      const token = Symbol()
      pending.set(id, token)
      void Promise.all([
        import('./shared-project-data'),
        import('./managed-project-copy').then(({ readManagedCopy }) =>
          readManagedCopy(anchorId, manifest ?? undefined)
        )
      ])
        .then(([{ decode }, { record, virtual }]) => {
          if (pending.get(id) !== token) {
            return
          }
          const data = decode(record)
          publishLocalProject(data, anchorId, virtual)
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
  }, [repos, projects, setups, addresses])
  useEffect(() => {
    const restoreAll = () => {
      for (const id of locators()) {
        if (
          !(addressIndex ??= projectAddresses()).has(id) &&
          !sharedProjectVersions(id) &&
          !pending.has(id)
        ) {
          void restoreProjectPreview(id)
        }
      }
    }
    const clear = () => {
      for (const id of pending.keys()) {
        if (!id.startsWith('local:')) {
          cancel(id)
        }
      }
      for (const item of snapshot) {
        if (!item.local) {
          forgetSharedProjectVersions(item.id)
        }
      }
    }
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
    navigationProjects(snapshot, projectAddresses()).filter(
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
