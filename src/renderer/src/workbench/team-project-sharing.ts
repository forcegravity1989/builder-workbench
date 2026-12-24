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
  const existing = directory.projects.find(
    (item) =>
      sharedProjectId(item.repo_id) &&
      item.source?.member_id === memberId &&
      item.source.local_repo_id === repo.id
  )
  const { id, activate } = await prepareTeamProject(
    repo,
    manifest,
    existing ? sharedProjectId(existing.repo_id) : sourceId
  )
  return { entry: { repo_id: projectPrefix + id, name: repo.displayName, source }, activate }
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
  let additions = 0
  if (revision) {
    const formal: ProjectManifest | null = JSON.parse(files?.['.bw/repositories.json'] ?? 'null')
    if (!formal?.repositories.every((key) => manifest.repositories.includes(key))) {
      throw new Error('当前项目缺少已登记的仓库，请先核对原项目。')
    }
    additions = manifest.repositories.length - formal.repositories.length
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
      if (additions > 0) {
        toast.info(`请在项目墙确认「${name}」新增的 ${additions} 个仓库。`)
      }
    }
  }
}
