import { useAppStore } from '@/store'
import type { Repo } from '../../../shared/repository/repo-types'
import {
  projectMaterialRepoId,
  type ProjectMaterialSnapshot
} from '../../../shared/workbench/project-material'
import {
  projectExecutionRepos,
  normalizeProjectRepositories,
  projectPrefix,
  sharedProjectId,
  type ProjectManifest
} from '../../../shared/workbench/team-project'
import {
  localRegistration,
  publishLocalProject,
  rememberProjectAddress,
  sharedProjectVersions,
  type SharedProjectVersions
} from './shared-project-versions'
import { decode, localRecord } from './shared-project-data'

export function virtualAddress(anchorId: string | undefined) {
  return anchorId?.startsWith('shared:') ? sharedProjectId(projectPrefix + anchorId.slice(7)) : null
}

// Folder-shaped inputs are only used by the existing settings and creation
// pickers. Orca workspaces always use the actual registered materials repo.
function materialAnchor(
  anchorId: string,
  snapshot: ProjectMaterialSnapshot,
  manifest: ProjectManifest
): Repo {
  return { ...snapshot.repo, kind: 'folder', id: anchorId, displayName: manifest.name }
}

function manifestOf(files?: Record<string, string>): ProjectManifest {
  const value = JSON.parse(files?.['.bw/repositories.json'] ?? 'null')
  if (!value?.name || !Array.isArray(value.repositories) || !value.repositories.length) {
    throw new Error('项目缺少仓库清单，请核对团队登记。')
  }
  return { ...value, repositories: normalizeProjectRepositories(value.repositories) }
}

const preparing = new Map<string, Promise<void>>()
async function initialize(anchorId: string, id: string) {
  const { syncProjectMaterials } = await import('./sync-project-materials')
  await syncProjectMaterials(anchorId, id)
  const state = useAppStore.getState()
  if (!state.repos.some((repo) => repo.id === projectMaterialRepoId(anchorId))) {
    await state.fetchRepos({ runtimeEnvironmentId: null, throwOnError: true })
  }
}

const refreshing = new Map<string, Promise<boolean | null>>()

// Keep the last local reading available offline. Only an explicit update
// can reconcile drafts or change the repository list.
export async function refreshPublishedVersions(
  anchorId: string,
  options?: { throwOnError?: boolean }
) {
  try {
    const projectId = localRegistration(anchorId)
    if (!projectId) {
      return null
    }
    let request = refreshing.get(anchorId)
    if (!request) {
      request = window.api.teamCollaboration
        .projectMaterial({ action: 'sync', versionsOnly: true, anchorId, projectId })
        .then((snapshot) => (snapshot ? true : null))
        .finally(() => refreshing.delete(anchorId))
      refreshing.set(anchorId, request)
    }
    return await request
  } catch (error) {
    if (options?.throwOnError) {
      throw error
    }
    return false
  }
}

export async function readManagedCopy(
  anchorId: string,
  native?: ProjectManifest,
  initializeMissing = false
) {
  const id = virtualAddress(anchorId)
  const peek = () => window.api.teamCollaboration.projectMaterial({ action: 'peek', anchorId })
  if (!id && !native) {
    throw new Error('请核对本机多仓项目。')
  }
  let material = await peek()
  if (!id && native) {
    const synced = material?.files['.bw/repositories.json'] && manifestOf(material.files)
    const visible = synced
      ? { ...native, repositories: [...new Set([...native.repositories, ...synced.repositories])] }
      : native
    return { record: localRecord(anchorId, visible, material), virtual: undefined }
  }
  if (id && initializeMissing && !material?.files['.bw/repositories.json']) {
    if (!preparing.has(id)) {
      preparing.set(
        id,
        initialize(anchorId, id).finally(() => preparing.delete(id))
      )
    }
    await preparing.get(id)
    material = await peek()
  }
  if (!material || material.repo.id !== projectMaterialRepoId(anchorId)) {
    throw new Error('本机项目资料尚未就绪，请重试。')
  }
  const manifest = manifestOf(material.files)
  return {
    record: localRecord(anchorId, manifest, material),
    virtual: materialAnchor(anchorId, material, manifest)
  }
}

export async function prepareSharedCopy(anchorId: string) {
  const address = virtualAddress(anchorId)
  if (!address) {
    throw new Error('无法识别团队项目。')
  }
  const { record, virtual } = await readManagedCopy(anchorId, undefined, true)
  const data = decode(record)
  return {
    data,
    publish: () => {
      rememberProjectAddress(address, anchorId)
      publishLocalProject(data, anchorId, virtual)
    }
  }
}

export async function prepareBindingCopy(
  project: SharedProjectVersions,
  repoId: string,
  version: string,
  cycleId: string,
  goalId?: string
) {
  const copy = await prepareSharedCopy(`shared:${project.id}`)
  const plan = copy.data.plans.find((row) => row.version === version && row.cycleId === cycleId)
  if (
    !plan ||
    (goalId && !plan.goals.some((goal) => goal.goalId === goalId)) ||
    sharedProjectVersions(project.id)?.associationKey !== project.associationKey ||
    !projectExecutionRepos(copy.data.manifest, useAppStore.getState().repos).some(
      (repo) => repo.id === repoId
    )
  ) {
    throw new Error('团队计划或本机代码仓已变化，请重新核对后绑定。')
  }
  return copy.publish
}
