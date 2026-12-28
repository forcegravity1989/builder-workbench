import { githubProjectKey, projectRepositoryKey } from '../../../shared/workbench/team-project'
import { githubRepoIdentityKey } from '../../../shared/github/repositories/repository-identity-key'
import { githubTaskLinkIdentities } from '../../../shared/task-item-link'
import { getRepoTaskSourceContext } from './task-source-context'
import { parseCodeHubRemote } from '../../../shared/codehub'
import { normalizeGitRemoteUrl } from '../../../shared/git/remotes/git-remote-identity'
import {
  getRepoExecutionHostId,
  getRepoSshConnectionId,
  parseExecutionHostId,
  toRuntimeExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { parseGitHubRemoteUrl } from '../../../shared/project/host-setup/project-host-setup-projection'
import type { GitHubRepositoryIdentity as GitHubOwnerRepo } from '../../../shared/github/repositories/repository-identity'
import type { Repo } from '../../../shared/repository/repo-types'
import type { CodeHubTaskDetail } from '../../../shared/codehub-tasks'
import type { TaskSourceContext } from '../../../shared/work-items/task-source-context'
import type { TaskPortDeps } from './task-port'
import type { CycleScope, CycleTaskReference } from './version-cycle/ports'

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}

export type TaskReadHome = Pick<CycleScope, 'repoId' | 'hostId' | 'runtimeOwnerEnvironmentId'> & {
  projectRepoIds?: readonly string[]
}

export function repoOnTaskHost(
  repo: Repo,
  home: Pick<TaskReadHome, 'hostId' | 'runtimeOwnerEnvironmentId'>
): boolean {
  const host = getRepoExecutionHostId(repo)
  if (!home.runtimeOwnerEnvironmentId) {
    return host === home.hostId
  }
  if (host !== toRuntimeExecutionHostId(home.runtimeOwnerEnvironmentId)) {
    return false
  }
  const logicalHost = parseExecutionHostId(home.hostId)
  return logicalHost?.kind !== 'ssh' || getRepoSshConnectionId(repo) === logicalHost.targetId
}

const githubIssueSources = new WeakMap<Repo, { repository: string; source: GitHubOwnerRepo }>()

export function rememberGitHubIssueSource(
  repo: Repo,
  repository: string,
  source: GitHubOwnerRepo
): void {
  githubIssueSources.set(repo, { repository, source })
}

export function knownGitHubIssueSource(
  repo: Repo | undefined,
  repository: string
): GitHubOwnerRepo | undefined {
  const known = repo && githubIssueSources.get(repo)
  return known?.repository === repository ? known.source : undefined
}

/** Bare owner/repo is gh's native record form; default it to github.com like the archive status probe does. */
function gitHubReferenceKey(repository: string): string {
  // Preserve explicit HTTP ports when the reference pins a GitHub API endpoint.
  if (/^https?:\/\//i.test(repository) && parseGitHubRemoteUrl(repository, true)) {
    return repository
  }
  const normalized = normalizeGitRemoteUrl(repository)
  if (normalized) {
    return normalized
  }
  const bare = repository.trim().replace(/\.git$/i, '')
  return /^[^/\\:\s]+\/[^/\\:\s]+$/.test(bare) ? `github.com/${bare}` : repository
}

function registeredGitHubEndpoint(repo: Repo, url: string): GitHubOwnerRepo | undefined {
  const target = parseGitHubRemoteUrl(url, true)
  if (!target) {
    return undefined
  }
  const key = githubRepoIdentityKey(target)
  return githubTaskLinkIdentities(repo).find((identity) => githubRepoIdentityKey(identity) === key)
}

function exactIdentityMatch(repo: Repo, repository: string): boolean {
  const identity = repo.gitRemoteIdentity
  const candidates = [
    identity?.canonicalKey,
    identity?.originUrl ? normalizeGitRemoteUrl(identity.originUrl) : null,
    identity?.remoteUrl ? (normalizeGitRemoteUrl(identity.remoteUrl) ?? identity.remoteUrl) : null,
    repo.id,
    repo.path,
    repo.upstream &&
      `${repo.upstream.host ?? 'github.com'}/${repo.upstream.owner}/${repo.upstream.repo}`
  ]
  return candidates.some((candidate) => candidate === repository)
}

function codeHubMatchKey(value: string): string {
  return value
    .trim()
    .replace(/\.git$/i, '')
    .replace(/^\/+/, '')
    .toLowerCase()
}

/** CodeHub prefers its own project path, falling back to identity-key equality. */
function codeHubIdentityMatches(repo: Repo, repository: string): boolean {
  const remote =
    parseCodeHubRemote(repo.gitRemoteIdentity?.remoteUrl) ??
    parseCodeHubRemote(repo.gitRemoteIdentity?.canonicalKey)
  if (!remote) {
    return false
  }
  const wanted = codeHubMatchKey(repository)
  const project = codeHubMatchKey(remote.project)
  return wanted === project || wanted === codeHubMatchKey(`${remote.host}/${remote.project}`)
}

function repoMatchesReference(repo: Repo, reference: CycleTaskReference): boolean {
  if (reference.provider === 'codehub') {
    return (
      codeHubIdentityMatches(repo, reference.repository) ||
      exactIdentityMatch(repo, reference.repository)
    )
  }
  if (reference.provider === 'github') {
    if (
      parseCodeHubRemote(repo.gitRemoteIdentity?.remoteUrl) ||
      parseCodeHubRemote(repo.gitRemoteIdentity?.canonicalKey)
    ) {
      return false
    }
    if (/^https?:\/\//i.test(reference.repository)) {
      return Boolean(registeredGitHubEndpoint(repo, reference.repository))
    }
    return (
      Boolean(gitHubIdentityForTaskReference(repo, reference.repository)) ||
      exactIdentityMatch(repo, reference.repository)
    )
  }
  return exactIdentityMatch(repo, reference.repository)
}

/** Resolve the registered repo a material reference points at; scope's own repo/host wins on ties. */
export function resolveReferenceRepo(
  deps: Pick<TaskPortDeps, 'repos'>,
  scope: TaskReadHome,
  reference: CycleTaskReference
): Repo | null {
  const wanted =
    reference.provider === 'github'
      ? gitHubReferenceKey(reference.repository)
      : (normalizeGitRemoteUrl(reference.repository) ?? reference.repository)
  // A managed scope already selected one local checkout per origin. Do not
  // let registration order swap in a second clone or a fork's upstream.
  const matches = deps
    .repos()
    .filter(
      (repo) =>
        !scope.projectRepoIds ||
        (repoOnTaskHost(repo, scope) &&
          scope.projectRepoIds.includes(repo.id) &&
          projectRepositoryKey(repo) === githubProjectKey(reference.repository))
    )
    .filter((repo) => repo.path && repoMatchesReference(repo, { ...reference, repository: wanted }))
  if (matches.length === 0) {
    return null
  }
  return (
    matches.find((repo) => repo.id === scope.repoId && repoOnTaskHost(repo, scope)) ??
    matches.find((repo) => repoOnTaskHost(repo, scope)) ??
    (scope.runtimeOwnerEnvironmentId ? null : matches[0]!)
  )
}

export function gitHubIdentityForTaskReference(
  repo: Repo,
  repository: string
): GitHubOwnerRepo | undefined {
  const key = gitHubReferenceKey(repository)
  if (/^https?:\/\//i.test(key)) {
    return registeredGitHubEndpoint(repo, key)
  }
  const known = knownGitHubIssueSource(repo, repository) ?? knownGitHubIssueSource(repo, key)
  if (known) {
    return known
  }
  const matches = (candidate: string | null | undefined) =>
    !!candidate && githubProjectKey(candidate) === githubProjectKey(key)
  const remote = repo.gitRemoteIdentity
  if (remote?.originUrl && matches(normalizeGitRemoteUrl(remote.originUrl))) {
    return parseGitHubRemoteUrl(remote.originUrl, true) ?? undefined
  }
  if (
    remote &&
    (matches(remote.canonicalKey) || matches(normalizeGitRemoteUrl(remote.remoteUrl)))
  ) {
    return parseGitHubRemoteUrl(remote.remoteUrl, true) ?? undefined
  }
  const upstream = repo.upstream
  return upstream &&
    matches([upstream.host ?? 'github.com', upstream.owner, upstream.repo].join('/'))
    ? upstream
    : undefined
}

export function requireSourceContext(
  repo: Repo,
  provider: 'github' | 'codehub'
): TaskSourceContext {
  const sourceContext = getRepoTaskSourceContext(repo, provider)
  if (!sourceContext) {
    throw new Error(`无法解析 ${provider} 任务来源上下文`)
  }
  return sourceContext
}

/** Legacy references without a kind can point to either CodeHub object. */
export async function viewCodeHubTaskByIid(
  deps: Pick<TaskPortDeps, 'viewCodeHubTask'>,
  repo: Repo,
  reference: Pick<CycleTaskReference, 'number' | 'kind'>,
  beforeFallback?: () => void
): Promise<{ kind: 'issue' | 'mr'; detail: CodeHubTaskDetail }> {
  const args = {
    repoPath: repo.path,
    repoId: repo.id,
    iid: reference.number,
    sourceContext: requireSourceContext(repo, 'codehub')
  }
  try {
    return { kind: 'issue', detail: await deps.viewCodeHubTask({ ...args, kind: 'issue' }) }
  } catch (issueError) {
    if (reference.kind === 'issue') {
      throw issueError
    }
    beforeFallback?.()
    try {
      return { kind: 'mr', detail: await deps.viewCodeHubTask({ ...args, kind: 'mr' }) }
    } catch (mrError) {
      throw new Error(
        `Issue 读取失败：${errorMessage(issueError)}；MR 读取失败：${errorMessage(mrError)}`
      )
    }
  }
}
