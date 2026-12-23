import { toast } from 'sonner'
import { forgetSharedProjectVersions } from './shared-project-versions'
import type { Repo } from '../../../shared/repository/repo-types'
import type { TeamDirectory, TeamDirectoryProject } from '../../../shared/team-directory'
import {
  projectPrefix,
  sharedProjectId,
  type ProjectManifest
} from '../../../shared/workbench/team-project'

export async function changeProjectRegistration(
  directory: TeamDirectory,
  memberId: string,
  entry: TeamDirectoryProject,
  remove: boolean
) {
  const id = sharedProjectId(entry.repo_id)
  if (!id) {
    throw new Error('无法确认项目身份。')
  }
  const target = {
    groupId: directory.team_group_id,
    spaceId: directory.team_space_id,
    preview: true,
    refresh: true
  }
  const read = async () => {
    const result = await window.api.teamCollaboration.readDirectory(target)
    if (result.currentMemberId !== memberId) {
      throw new Error('WeLink 账号已改变，请重新打开团队设置。')
    }
    return result
  }
  const latest = await read()
  const current = latest.directory.projects
  const match = (item: TeamDirectoryProject) => item.repo_id === entry.repo_id
  const owner = await window.api.teamCollaboration.project({ action: 'read', id })
  if (!owner.canWrite) {
    throw new Error('只有创建人可以修改登记。')
  }
  const old = current.find(match)
  if (remove && !old) {
    return latest
  }
  if (
    !remove &&
    old &&
    old.source?.member_id === entry.source?.member_id &&
    old.source?.local_repo_id === entry.source?.local_repo_id
  ) {
    return latest
  }
  const retained = current.filter((item) => !match(item))
  const projects = remove ? retained : [...retained, entry]
  await window.api.teamCollaboration.writeDirectory(
    { ...latest.directory, projects },
    latest.fileId
  )
  const result = await read()
  if (
    result.directory.projects.some(match) === remove ||
    !projects.every((item) =>
      result.directory.projects.some(
        (row) =>
          row.repo_id === item.repo_id &&
          row.source?.member_id === item.source?.member_id &&
          row.source?.local_repo_id === item.source?.local_repo_id
      )
    )
  ) {
    throw new Error('团队目录已变化，请刷新后重试。')
  }
  return result
}

// Keep the address when the team pointer was removed and the local project has since gained a repo.
// Only the service can confirm the current W3 account owns the remembered project.
function localRegistration(anchorId: string) {
  const prefix = 'bw.project.local.'
  const keys = Object.keys(localStorage).filter(
    (key) => key.startsWith(prefix) && localStorage.getItem(key) === anchorId
  )
  const ids = keys
    .map((key) => sharedProjectId(projectPrefix + key.slice(prefix.length)))
    .filter(Boolean)
  if (ids.length > 1) {
    throw new Error('本机项目有多个历史登记，请先核对原项目地址。')
  }
  return ids[0] ?? null
}

export async function shareNativeProject(
  directory: TeamDirectory,
  memberId: string,
  repo: Repo,
  manifest: ProjectManifest,
  confirmedHead: string | null
) {
  const existing = directory.projects.find(
    (item) =>
      sharedProjectId(item.repo_id) &&
      item.source?.member_id === memberId &&
      item.source.local_repo_id === repo.id
  )
  const original = existing ? sharedProjectId(existing.repo_id) : localRegistration(repo.id)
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
  const pendingKey = `bw.project.activating.${id}`
  const pendingHead = localStorage.getItem(pendingKey)
  // Never push a fresh local history over an already shared project on re-registration.
  if (!revision && pendingHead && !confirmedHead) {
    throw new Error('之前的归档尚未共享完成，请在原项目中重试。')
  }
  const head = revision ? null : confirmedHead
  if (head) {
    const current = await window.api.teamCollaboration.projectMaterial({
      action: 'peek',
      anchorId: repo.id
    })
    if (current?.head !== head) {
      throw new Error('本机归档已变化，请重新勾选项目后再共享。')
    }
  }
  const entry = {
    repo_id: projectPrefix + id,
    name,
    source: { member_id: memberId, local_repo_id: repo.id }
  }
  await changeProjectRegistration(directory, memberId, entry, false)
  // Once registered, a lost activation response must not expose a second local plan.
  localStorage.setItem(`bw.project.local.${id}`, repo.id)
  forgetSharedProjectVersions(`local:${repo.id}`)
  if (head) {
    localStorage.setItem(pendingKey, head)
  }
  const result = await window.api.teamCollaboration.project({
    ...input,
    id,
    action: 'activate',
    base: revision,
    ...(head ? { head } : {})
  })
  if (!result.revision) {
    throw new Error('项目还未共享，请重试。')
  }
  if (revision || (head && localStorage.getItem(pendingKey) === head)) {
    localStorage.removeItem(pendingKey)
  }
  const confirmed = await window.api.teamCollaboration.readDirectory({
    groupId: directory.team_group_id,
    spaceId: directory.team_space_id,
    preview: true,
    refresh: true
  })
  if (
    confirmed.currentMemberId !== memberId ||
    !confirmed.directory.projects.some((item) => item.repo_id === entry.repo_id)
  ) {
    throw new Error('请刷新后核对团队登记。')
  }
  if (additions > 0) {
    toast.info(`已恢复「${name}」的原地址。请在项目墙确认新增的 ${additions} 个仓库。`)
  }
  return confirmed
}
