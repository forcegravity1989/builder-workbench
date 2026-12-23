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

export async function shareNativeProject(
  directory: TeamDirectory,
  memberId: string,
  repo: Repo,
  manifest: ProjectManifest
) {
  const existing = directory.projects.find(
    (item) =>
      sharedProjectId(item.repo_id) &&
      item.source?.member_id === memberId &&
      item.source.local_repo_id === repo.id
  )
  const original = existing && sharedProjectId(existing.repo_id)
  const input = { anchorId: repo.id, manifest }
  const { id, name } = await window.api.teamCollaboration.project({
    ...input,
    id: original || crypto.randomUUID(),
    action: 'prepare'
  })
  if (original && original !== id) {
    throw new Error('团队登记与当前项目不一致，请核对后重试。')
  }
  const entry = {
    repo_id: projectPrefix + id,
    name,
    source: { member_id: memberId, local_repo_id: repo.id }
  }
  await changeProjectRegistration(directory, memberId, entry, false)
  const result = await window.api.teamCollaboration.project({ ...input, id, action: 'activate' })
  if (!result.revision) {
    throw new Error('项目还未共享，请重试。')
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
  localStorage.setItem(`bw.project.local.${id}`, repo.id)
  return confirmed
}
