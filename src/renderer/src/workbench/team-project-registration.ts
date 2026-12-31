import { sharedProjectId } from '../../../shared/workbench/team-project'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { stripCredentialsFromMessage } from '../../../shared/git/remotes/git-remote-error'
import type { Repo } from '../../../shared/repository/repo-types'
import type { TeamDirectory } from '../../../shared/team-directory'

type Project = TeamDirectory['projects'][number]

function hasSource(project: Project, memberId: string, repoId: string): boolean {
  return project.source?.member_id === memberId && project.source.local_repo_id === repoId
}

export function sameProjectSource(entry: Project, project: Project): boolean {
  return (
    entry.repo_id === project.repo_id &&
    entry.source?.member_id === project.source?.member_id &&
    entry.source?.local_repo_id === project.source?.local_repo_id
  )
}

// A shared ID is group-wide. Single checkouts can change remotes independently.
export function registrationReplaced(
  previous: Project[],
  current: Project[],
  target: Project
): boolean {
  return current.some((row) => {
    const sameTarget = sharedProjectId(target.repo_id)
      ? row.repo_id === target.repo_id
      : target.source &&
        !sharedProjectId(row.repo_id) &&
        hasSource(row, target.source.member_id, target.source.local_repo_id)
    return sameTarget && !previous.some((old) => sameProjectSource(old, row))
  })
}

export function includesProjectSources(current: Project[], targets: Project[]): boolean {
  return (
    targets.length > 0 &&
    targets.every((project) => current.some((row) => sameProjectSource(row, project)))
  )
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

export async function readRegistrationDirectory(
  directory: TeamDirectory,
  memberId: string,
  verified?: Project[]
) {
  const target = {
    groupId: directory.team_group_id,
    spaceId: directory.team_space_id,
    preview: true,
    refresh: true
  }
  const latest = await window.api.teamCollaboration.readDirectory(target)
  if (
    latest.currentMemberId !== memberId ||
    latest.directory.team_group_id !== target.groupId ||
    latest.directory.team_space_id !== target.spaceId
  ) {
    throw new Error('当前 WeLink 登录身份已变化，请重新打开团队设置。')
  }
  const current = latest.directory.projects
  if (verified && (!latest.fileId || !includesProjectSources(current, verified))) {
    throw new Error('登记来源已变化，请查看最新内容。')
  }
  return latest
}

export async function writeTeamProjectRegistrations(
  directory: TeamDirectory,
  memberId: string,
  repos: readonly Repo[],
  options: {
    prepareShared?: (latest: TeamDirectory) => Promise<Project[]>
    remove?: Project
    onTargets?: (targets: Project[]) => void
    verified?: Project[]
  }
) {
  const { prepareShared, remove, onTargets, verified } = options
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
  // Prepare against the same remote revision used for the write, not the cached dialog draft.
  const latest = await readRegistrationDirectory(directory, memberId, verified)
  const current = latest.directory.projects
  for (const project of single) {
    const matches = (row: Project) =>
      hasSource(row, memberId, project.source.local_repo_id) && !sharedProjectId(row.repo_id)
    const previous = directory.projects.filter(matches)
    const fresh = current.filter(matches)
    if (
      !fresh.some((row) => sameProjectSource(row, project)) &&
      (previous.length !== fresh.length ||
        previous.some((row) => !fresh.some((other) => sameProjectSource(row, other))))
    ) {
      throw new Error('登记来源已变化，请刷新团队目录后重试。')
    }
  }
  const projects = [...single, ...((await prepareShared?.(latest.directory)) ?? [])]
  // Completing an already confirmed batch may only activate those exact projects.
  if (verified) {
    if (!includesProjectSources(verified, projects)) {
      throw new Error('登记来源已变化，请查看最新内容。')
    }
    return latest
  }
  const missing: Project[] = []
  const requiredProjects = new Set<Project>()
  for (const project of projects) {
    const existing = current.find((row) =>
      sharedProjectId(project.repo_id)
        ? row.repo_id === project.repo_id
        : sameProjectSource(row, project)
    )
    if (existing) {
      requiredProjects.add(existing)
    } else {
      missing.push(project)
    }
  }
  if (
    remove &&
    (remove.source?.member_id !== memberId ||
      !directory.projects.some((row) => sameProjectSource(row, remove)) ||
      registrationReplaced(directory.projects, current, remove))
  ) {
    throw new Error('登记来源已变化，请刷新团队目录后重试。')
  }
  // A selection that is already present still needs protection during local follow-up.
  onTargets?.([...requiredProjects, ...missing])
  if (!missing.length && (!remove || !current.some((row) => sameProjectSource(row, remove)))) {
    return latest
  }
  const retained = current.filter(
    (entry) =>
      (!remove || !sameProjectSource(entry, remove)) &&
      !missing.some(
        (project) =>
          !sharedProjectId(project.repo_id) &&
          !sharedProjectId(entry.repo_id) &&
          project.source &&
          hasSource(entry, memberId, project.source.local_repo_id)
      )
  )
  const written = await window.api.teamCollaboration.writeDirectory(
    { ...latest.directory, projects: [...retained, ...missing] },
    latest.fileId,
    latest.directory,
    memberId,
    [...requiredProjects]
  )
  return { ...written, currentMemberId: latest.currentMemberId }
}
