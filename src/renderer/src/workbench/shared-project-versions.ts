import { toast } from 'sonner'
import type { WorkbenchVersionBinding } from '../../../shared/workbench/version-binding'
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

export function managedDisplayName(data: Loaded, fallback?: string) {
  return data.charter?.name?.trim() || fallback || data.project.name
}

export type SharedProjectVersions = {
  id: string
  name: string
  charterName?: string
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

const listeners = new Set<() => void>()
let snapshot: readonly SharedProjectVersions[] = []
const deadlines = new Map<string, number>()
const pending = new Map<string, symbol>()
const previews = new Map<string, Promise<void>>()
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

export function localRegistration(anchorId: string) {
  if (anchorId.startsWith('shared:')) {
    return sharedProjectId(projectPrefix + anchorId.slice(7))
  }
  const matches = [...(addressIndex ??= projectAddresses())].filter(
    ([, anchor]) => anchor === anchorId
  )
  if (matches.length > 1) {
    throw new Error('本机项目有多个历史登记，请先核对团队登记。')
  }
  return matches[0]?.[0] ?? null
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
  deadlines.delete(id)
}
export function forgetSharedProjectVersions(id: string) {
  cancel(id)
  if (snapshot.some((project) => project.id === id)) {
    snapshot = snapshot.filter((project) => project.id !== id)
    emit()
  }
}

// Only checked-out materials survive loss of a discovery source.
export function pruneProjectPreviews(visible: ReadonlySet<string>) {
  for (const id of new Set([
    ...previews.keys(),
    ...snapshot.filter((p) => !p.local).map((p) => p.id)
  ])) {
    if (!visible.has(id)) {
      forgetSharedProjectVersions(id)
    }
  }
}

function publishSharedProjectVersions(project: SharedProjectVersions) {
  const { id, anchorId, local, validUntil } = project
  if (!local && (!Number.isFinite(validUntil) || validUntil <= Date.now())) {
    forgetSharedProjectVersions(id)
    return
  }
  cancel(id)
  if (!local) {
    // Keep discovered versions available to the sidebar even when a filter hides their card.
    const remaining = validUntil - Date.now()
    deadlines.set(
      id,
      window.setTimeout(
        () => {
          if (remaining > 15000) {
            void restoreProjectPreview(id)
          } else {
            forgetSharedProjectVersions(id)
          }
        },
        remaining > 15000 ? remaining - 15000 : remaining
      )
    )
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
    previous.charterName !== project.charterName ||
    JSON.stringify(previous.repositories) !== JSON.stringify(project.repositories)
  ) {
    emit()
  }
}

export function restoreProjectPreview(id: string) {
  const existing = previews.get(id)
  if (existing) {
    return existing
  }
  const request = loadPreview(id).finally(() => {
    if (previews.get(id) === request) {
      previews.delete(id)
    }
  })
  previews.set(id, request)
  return request
}

async function loadPreview(id: string, options?: { preserveOnError?: boolean }) {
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
    const data = decode(record)
    publishSharedProjectVersions({
      id,
      preview: data,
      name: managedDisplayName(data),
      charterName: data.charter?.name?.trim(),
      revision: data.revision,
      associationKey: record.associationKey,
      validUntil: record.validUntil,
      plans: data.plans,
      repositories: data.manifest.repositories
    })
  } catch (error) {
    if (options?.preserveOnError) {
      throw error
    }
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
    charterName: data.charter?.name?.trim(),
    repositories: data.manifest.repositories,
    plans: data.plans
  })
}

export async function refreshWorkspaceVersionTargets(
  ids: readonly string[],
  options?: { throwOnError?: boolean; isActive?: () => boolean }
): Promise<{ errors: string[] }> {
  const addresses = (addressIndex ??= projectAddresses())
  const anchors = new Set<string>()
  const previewIds: string[] = []
  for (const id of ids) {
    const anchor = id.startsWith('local:') ? id.slice(6) : addresses.get(id)
    if (anchor) {
      anchors.add(anchor)
    } else {
      previewIds.push(id)
    }
  }
  const errors: string[] = []
  const isActive = options?.isActive ?? (() => true)
  const previewTasks = previewIds.map(async (id) => {
    try {
      await (options?.throwOnError
        ? loadPreview(id, { preserveOnError: true })
        : restoreProjectPreview(id))
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error))
    }
  })
  const anchorTask = anchors.size
    ? import('./managed-project-copy').then(
        async ({ refreshPublishedVersions, readManagedCopy }) => {
          await Promise.all(
            [...anchors].map(async (anchor) => {
              if (!isActive()) {
                return
              }
              try {
                const synced = await refreshPublishedVersions(anchor, {
                  throwOnError: options?.throwOnError
                })
                if (!isActive()) {
                  return
                }
                if (!options?.throwOnError && !synced) {
                  return
                }
                const state = useAppStore.getState()
                const folder = state.repos.find(
                  (repo) => repo.id === anchor && getRepoExecutionHostId(repo) === 'local'
                )
                const projection = getProjectHostSetupProjectionFromState(state)
                const manifest =
                  folder &&
                  nativeProjectManifest(folder, state.repos, projection.projects, projection.setups)
                const { record, virtual } = await readManagedCopy(anchor, manifest ?? undefined)
                const { decode } = await import('./shared-project-data')
                if (isActive()) {
                  publishLocalProject(decode(record), anchor, virtual)
                }
              } catch (error) {
                if (options?.throwOnError) {
                  errors.push(error instanceof Error ? error.message : String(error))
                }
                // Preserve the last usable catalog if the local copy became unavailable.
              }
            })
          )
        }
      )
    : Promise.resolve()
  await Promise.all([...previewTasks, anchorTask])
  return { errors: [...new Set(errors.filter(Boolean))] }
}

export function useRefreshWorkspaceVersions(workspace?: string) {
  const addresses = useProjectAddresses()
  useEffect(() => {
    if (!workspace) {
      return
    }
    const ids: string[] = JSON.parse(workspace)
    let active = true
    void refreshWorkspaceVersionTargets(ids, { isActive: () => active })
    return () => {
      active = false
    }
  }, [workspace, addresses])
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

export function bindingProject(
  repoId: string,
  binding: { version: string; goalId?: string; projectCycleId?: string },
  repos: readonly Repo[] = useAppStore.getState().repos
) {
  const matches = navigationProjects(snapshot, projectAddresses()).filter(
    (project) =>
      project.validUntil > Date.now() &&
      project.plans.some(
        (plan) =>
          plan.cycleId === binding.projectCycleId &&
          plan.version === binding.version &&
          (!binding.goalId || plan.goals.some((goal) => goal.goalId === binding.goalId))
      ) &&
      projectExecutionRepos(project, repos).some((repo) => repo.id === repoId)
  )
  return matches.length === 1 ? matches[0] : undefined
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

export async function prepareProjectBinding(
  project: SharedProjectVersions | undefined,
  repoId: string,
  binding: WorkbenchVersionBinding,
  goalId = binding.goalId
) {
  if (!project?.preview || !binding.projectCycleId) {
    return
  }
  const { prepareBindingCopy } = await import('./managed-project-copy')
  const publish = await prepareBindingCopy(
    project,
    repoId,
    binding.version,
    binding.projectCycleId,
    goalId
  )
  return () => {
    try {
      publish()
    } catch {
      toast.warning('已绑定，但未能在本机记住项目。重启后请从项目墙重新打开。')
    }
  }
}
