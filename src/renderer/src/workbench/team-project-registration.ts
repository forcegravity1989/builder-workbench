import { sharedProjectId } from '../../../shared/workbench/team-project'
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
  repos: readonly Repo[],
  shared: Project[] = [],
  remove?: Project
) {
  const target = {
    groupId: directory.team_group_id,
    spaceId: directory.team_space_id,
    preview: true,
    refresh: true
  }
  const single = repos.flatMap((repo) => {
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
  const read = async (skipMembersRefresh = false) => {
    const result = await window.api.teamCollaboration.readDirectory({
      ...target,
      ...(skipMembersRefresh ? { skipMembersRefresh: true } : {})
    })
    if (result.currentMemberId !== memberId) {
      throw new Error('当前 WeLink 登录身份已变化，请重新打开团队设置。')
    }
    return result
  }
  const same = (entry: Project, project: Project) =>
    entry.repo_id === project.repo_id &&
    entry.source?.member_id === project.source?.member_id &&
    entry.source?.local_repo_id === project.source?.local_repo_id
  const projects = [...single, ...shared]
  const attemptWrite = async (attempt: number): Promise<Awaited<ReturnType<typeof read>>> => {
    const latest = await read(attempt > 0)
    const current = latest.directory.projects
    const missing = projects.filter(
      (project) =>
        !current.some((row) =>
          sharedProjectId(project.repo_id) ? row.repo_id === project.repo_id : same(row, project)
        )
    )
    if (
      remove &&
      (!sharedProjectId(remove.repo_id) ||
        remove.source?.member_id !== memberId ||
        current.some((row) => row.repo_id === remove.repo_id && !same(row, remove)))
    ) {
      throw new Error('登记来源已变化，请刷新团队目录后重试。')
    }
    if (!missing.length && !current.some((row) => row.repo_id === remove?.repo_id)) {
      return latest
    }
    const retained = current.filter(
      (entry) =>
        entry.repo_id !== remove?.repo_id &&
        !missing.some(
          (project) =>
            !sharedProjectId(project.repo_id) &&
            project.source &&
            hasSource(entry, memberId, project.source.local_repo_id)
        )
    )
    const next = [...retained, ...missing]
    try {
      await window.api.teamCollaboration.writeDirectory(
        { ...latest.directory, projects: next },
        latest.fileId
      )
    } catch (error) {
      // Automatically retry once on optimistic-concurrency conflict by re-reading and re-merging.
      const message = error instanceof Error ? error.message : String(error ?? '')
      if (attempt === 0 && message.includes('团队目录刚被其他成员更新')) {
        return attemptWrite(1)
      }
      throw error
    }
    const confirmed = await read(true)
    const saved = confirmed.directory.projects
    if (
      saved.some((row) => row.repo_id === remove?.repo_id) ||
      !next.every((project) => saved.some((row) => same(row, project)))
    ) {
      throw new Error('群空间未读回项目变更，请刷新团队目录后重试。')
    }
    return confirmed
  }
  return attemptWrite(0)
}
