import { getRepoDialableSshTargetId } from '../../shared/execution-host/execution-host'
import { parseWslPath } from '../wsl/filesystem/unc-path-access'
import { acquire, release } from '../github/execution/github-operation-slots'
import {
  ghRepoExecOptions,
  githubRepoContext
} from '../github/repositories/github-repository-identity'
import { resolveGitHubApiRepositoryCandidates } from '../github/repositories/github-api-repository'
import { githubHostExecOptions } from '../github/repositories/github-repository-host'
import { isCodeHubGitRemote, parseCodeHubRemote } from '../../shared/codehub'
import { githubRepositoryMatches } from './archive-pr-status'
import { createWorkbenchRepoResolver, nativeWorkbenchWorkspaceHost } from './workspace-resolver'
import type { WorkflowCommentsRequest } from '../../shared/workbench/workflow-comments'

export async function withOverviewReadPermit<T>(read: () => Promise<T>): Promise<T> {
  await acquire()
  try {
    return await read()
  } finally {
    release()
  }
}

export function overviewProviderContext(
  runtime: Parameters<typeof nativeWorkbenchWorkspaceHost>[0],
  params: WorkflowCommentsRequest
) {
  const { repo } = createWorkbenchRepoResolver(nativeWorkbenchWorkspaceHost(runtime)).resolveRepo(
    params
  )
  const connectionId = getRepoDialableSshTargetId(repo)
  const gitOptions =
    !connectionId && parseWslPath(repo.path)?.distro
      ? { wslDistro: parseWslPath(repo.path)!.distro }
      : {}
  return {
    repo,
    connectionId,
    gitOptions,
    local: connectionId ? {} : { cwd: repo.path, ...gitOptions },
    remote: isCodeHubGitRemote(repo.gitRemoteIdentity)
      ? (parseCodeHubRemote(repo.gitRemoteIdentity?.remoteUrl) ??
        parseCodeHubRemote(repo.gitRemoteIdentity?.canonicalKey))
      : null
  }
}

export async function overviewGitHubContext(
  context: ReturnType<typeof overviewProviderContext>,
  params: WorkflowCommentsRequest
) {
  const { repo, connectionId, gitOptions, remote } = context
  if (params.pr.provider !== 'github' || remote) {
    throw new Error('此来源尚不可通过 GitHub 读取')
  }
  const { candidates } = await resolveGitHubApiRepositoryCandidates(
    repo.path,
    connectionId,
    gitOptions
  )
  const owner = candidates.find((candidate) =>
    githubRepositoryMatches(params.pr.repository, candidate)
  )
  if (!owner || !githubRepositoryMatches(params.pr.repository, owner)) {
    throw new Error('PR 与项目 GitHub 来源不一致')
  }
  return {
    owner,
    options: {
      ...ghRepoExecOptions(githubRepoContext(repo.path, connectionId, gitOptions)),
      ...githubHostExecOptions(owner)
    }
  }
}
