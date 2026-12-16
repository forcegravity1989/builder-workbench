import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { stripCredentialsFromMessage } from '../../../shared/git/remotes/git-remote-error'
import type { Repo } from '../../../shared/repository/repo-types'
import type { TeamDirectory } from '../../../shared/team-directory'

type Project = TeamDirectory['projects'][number]

function hasSource(project: Project, memberId: string, repoId: string): boolean {
  return project.source?.member_id === memberId && project.source.local_repo_id === repoId
}

export function availableTeamProjects(
  directory: TeamDirectory,
  memberId: string,
  repos: readonly Repo[]
): Repo[] {
  return repos.filter(
    (repo) =>
      getRepoExecutionHostId(repo) === 'local' &&
      Boolean(repo.gitRemoteIdentity?.canonicalKey) &&
      (repo.projectVisibility !== 'team' ||
        !directory.projects.some(
          (project) =>
            hasSource(project, memberId, repo.id) &&
            project.repo_id === repo.gitRemoteIdentity?.canonicalKey
        ))
  )
}

export async function writeTeamProjectRegistrations(
  directory: TeamDirectory,
  memberId: string,
  repos: readonly Repo[]
) {
  const target = {
    groupId: directory.team_group_id,
    spaceId: directory.team_space_id,
    preview: true,
    refresh: true
  }
  const projects = repos.flatMap((repo) => {
    const identity = repo.gitRemoteIdentity
    return identity
      ? [
          {
            repo_id: identity.canonicalKey,
            name: repo.displayName,
            repository: stripCredentialsFromMessage(identity.remoteUrl),
            source: { member_id: memberId, local_repo_id: repo.id }
          }
        ]
      : []
  })
  const read = async () => {
    const result = await window.api.teamCollaboration.readDirectory(target)
    if (result.currentMemberId !== memberId) {
      throw new Error('当前 WeLink 登录身份已变化，请重新打开团队设置。')
    }
    return result
  }
  const contains = (list: Project[], project: (typeof projects)[number]) =>
    list.some(
      (entry) =>
        hasSource(entry, memberId, project.source.local_repo_id) &&
        entry.repo_id === project.repo_id
    )
  const latest = await read()
  const missing = projects.filter((project) => !contains(latest.directory.projects, project))
  if (!missing.length) {
    return latest
  }
  const retained = latest.directory.projects.filter(
    (entry) => !missing.some((project) => hasSource(entry, memberId, project.source.local_repo_id))
  )
  await window.api.teamCollaboration.writeDirectory(
    {
      ...latest.directory,
      projects: [...retained, ...missing]
    },
    latest.fileId
  )
  const confirmed = await read()
  if (!projects.every((project) => contains(confirmed.directory.projects, project))) {
    throw new Error('群空间未读回所有选中的项目，请重试。')
  }
  return confirmed
}
