import { toast } from 'sonner'
import { rememberProjectAddress, localRegistration } from './shared-project-versions'
import type { Repo } from '../../../shared/repository/repo-types'
import type { TeamDirectory } from '../../../shared/team-directory'
import {
  projectPrefix,
  sharedProjectId,
  type ProjectManifest
} from '../../../shared/workbench/team-project'

export { localRegistration }
export async function prepareRegistration(
  directory: TeamDirectory,
  memberId: string,
  repo: Repo,
  manifest: ProjectManifest
) {
  const source = { member_id: memberId, local_repo_id: repo.id }
  const sourceId = localRegistration(repo.id)
  if (repo.id.startsWith('shared:') && sourceId) {
    const published = await window.api.teamCollaboration.project({ action: 'read', id: sourceId })
    if (!published.revision) {
      throw new Error('团队项目尚未就绪，请刷新后重试。')
    }
    return {
      entry: { repo_id: projectPrefix + sourceId, name: repo.displayName, source },
      activate: undefined
    }
  }
  const existingIds = new Set(
    directory.projects.flatMap((item) => {
      const id = sharedProjectId(item.repo_id)
      return id && item.source?.member_id === memberId && item.source.local_repo_id === repo.id
        ? [id]
        : []
    })
  )
  if (existingIds.size > 1) {
    throw new Error('此项目已有多个团队登记，请核对群空间目录后重试。')
  }
  const { id, activate } = await prepareTeamProject(
    repo,
    manifest,
    existingIds.values().next().value ?? sourceId
  )
  let attempted = false
  return {
    entry: { repo_id: projectPrefix + id, name: repo.displayName, source },
    activate: async () => {
      // The first publish may have succeeded without returning a receipt.
      // Re-read this exact project before attempting another initial publish.
      if (attempted) {
        return ensureTeamProject(repo, manifest, id)
      }
      attempted = true
      await activate()
    }
  }
}

export async function ensureTeamProject(
  repo: Repo,
  manifest: ProjectManifest,
  original: string | null
) {
  const prepared = await prepareTeamProject(repo, manifest, original)
  await prepared.activate()
}

// Group registration confirms all selected entries before activating new projects.
async function prepareTeamProject(repo: Repo, manifest: ProjectManifest, original: string | null) {
  const input = { anchorId: repo.id, manifest }
  const { id, name, revision, files } = await window.api.teamCollaboration.project({
    ...input,
    id: original || crypto.randomUUID(),
    action: 'prepare'
  })
  if (original && original !== id) {
    throw new Error('团队登记与当前项目不一致，请核对后重试。')
  }
  let differs = false
  if (revision) {
    const formal: ProjectManifest | null = JSON.parse(files?.['.bw/repositories.json'] ?? 'null')
    if (!formal?.repositories.length) {
      throw new Error('无法读取团队清单，请刷新后重试。')
    }
    differs =
      manifest.repositories.length !== formal.repositories.length ||
      formal.repositories.some((key) => !manifest.repositories.includes(key))
  }
  return {
    id,
    activate: async () => {
      if (!revision) {
        const result = await window.api.teamCollaboration.project({
          ...input,
          id,
          action: 'activate',
          base: null
        })
        if (!result.revision) {
          throw new Error('团队项目尚未就绪，请重试。')
        }
      }
      rememberProjectAddress(id, repo.id)
      if (differs) {
        toast.info(`「${name}」与团队仓库清单有差异，可在项目墙核对。`)
      }
    }
  }
}
