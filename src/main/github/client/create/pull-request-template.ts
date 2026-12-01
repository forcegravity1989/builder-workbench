import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ghExecFileAsync } from '../../../git/command-runner/hosted-cli/gh-exec-file'
import { ghRepoExecOptions, githubRepoContext } from '../../repositories/github-repository-identity'
import {
  getHostedReviewLocalGitOptions,
  type HostedReviewExecutionOptions
} from '../../../source-control/hosted-review-git-options'
import { githubHostExecOptions } from '../../repositories/github-repository-host'
import type { GitHubRepositoryIdentity as GitHubApiRepository } from '../../../../shared/github/repositories/repository-identity'
type BranchReviewQuery = {
  repoPath: string
  repo: GitHubApiRepository
  head: string
  base: string
  connectionId?: string | null
  options?: HostedReviewExecutionOptions
}

export async function readForkPullRequest(
  args: BranchReviewQuery & { sourceRepo: GitHubApiRepository; currentHeadOid?: string | null }
) {
  const { sourceRepo, repo, base, head } = args
  const context = githubRepoContext(
    args.repoPath,
    args.connectionId,
    getHostedReviewLocalGitOptions(args.options)
  )
  const state = args.currentHeadOid ? 'all' : 'open'
  const { stdout } = await ghExecFileAsync(
    [
      'api',
      '--method',
      'GET',
      '--paginate',
      '--slurp',
      `repos/${repo.owner}/${repo.repo}/pulls`,
      '-f',
      `state=${state}`,
      '-f',
      `head=${sourceRepo.owner}:${head}`,
      '-f',
      `base=${base}`
    ],
    { ...ghRepoExecOptions(context), ...githubHostExecOptions(repo) }
  )
  const expected = `${sourceRepo.owner}/${sourceRepo.repo}`.toLowerCase()
  const pages = JSON.parse(stdout) as {
    number?: number
    html_url?: string
    state?: 'open' | 'closed'
    merged_at?: string | null
    head?: { ref?: string; sha?: string; repo?: { full_name?: string } }
    base?: { ref?: string }
  }[][]
  const matches = pages
    .flat()
    .filter(
      (item) =>
        item.head?.repo?.full_name?.toLowerCase() === expected &&
        item.head?.ref === head &&
        item.base?.ref === base
    )
  const open = matches.filter((item) => item.state === 'open')
  if (open.length > 1) {
    throw new Error('找到多个匹配来源仓和目标分支的开放 PR。')
  }
  const item =
    open[0] ??
    matches.find((candidate) => args.currentHeadOid && candidate.head?.sha === args.currentHeadOid)
  if (!item?.number || !item.html_url) {
    return null
  }
  return {
    number: item.number,
    url: item.html_url,
    state: item.merged_at
      ? ('merged' as const)
      : item.state === 'open'
        ? ('open' as const)
        : ('closed' as const),
    headSha: item.head?.sha,
    baseRefName: base,
    confirmedContainedHeadOid: undefined
  }
}

export async function findOpenPRByHeadBase(
  args: BranchReviewQuery & {
    sourceRepo?: GitHubApiRepository
  }
): Promise<{ number: number; url: string } | null> {
  if (args.sourceRepo) {
    const match = await readForkPullRequest({ ...args, sourceRepo: args.sourceRepo })
    return match ? { number: match.number, url: match.url } : null
  }
  const context = githubRepoContext(
    args.repoPath,
    args.connectionId,
    getHostedReviewLocalGitOptions(args.options)
  )
  const { stdout } = await ghExecFileAsync(
    [
      'pr',
      'list',
      '--repo',
      `${args.repo.owner}/${args.repo.repo}`,
      '--head',
      args.head,
      '--base',
      args.base,
      '--state',
      'open',
      '--limit',
      '2',
      '--json',
      'number,url'
    ],
    {
      ...ghRepoExecOptions(context),
      ...githubHostExecOptions(args.repo)
    }
  )
  const list = JSON.parse(stdout) as { number?: number; url?: string }[]
  if (list.length !== 1 || !list[0]?.number || !list[0]?.url) {
    return null
  }
  return { number: list[0].number, url: list[0].url }
}

export async function readPullRequestTemplate(
  repoPath: string,
  connectionId?: string | null
): Promise<string> {
  const relativeCandidates = [
    '.github/pull_request_template.md',
    '.github/PULL_REQUEST_TEMPLATE.md',
    'pull_request_template.md',
    'PULL_REQUEST_TEMPLATE.md',
    'docs/pull_request_template.md',
    'docs/PULL_REQUEST_TEMPLATE.md'
  ]
  if (connectionId) {
    return ''
  }
  for (const relativeCandidate of relativeCandidates) {
    try {
      return await readFile(join(repoPath, relativeCandidate), 'utf8')
    } catch {
      // Try the next conventional PR template path.
    }
  }
  return ''
}
