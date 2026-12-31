import type { ReviewRepoIdentity } from '../../shared/workbench/pr-review-request'
import { resolveGitHubRepoExecution } from '../github/repositories/github-api-repository'
import { acquire, release } from '../github/execution/github-operation-slots'
import { classifyGhError } from '../github/api/gh-error-classification'
import { ghExecFileAsync } from '../git/command-runner/hosted-cli/gh-exec-file'

export type ResolveGitHubReviewRepoResult = {
  canonical: ReviewRepoIdentity | null
}

function parseCanonicalRepoResponse(
  stdout: string,
  fallbackHost: string
): ReviewRepoIdentity | null {
  const parsed: unknown = JSON.parse(stdout)
  if (!parsed || typeof parsed !== 'object') {
    return null
  }
  const fullName =
    'full_name' in parsed && typeof parsed.full_name === 'string' ? parsed.full_name.trim() : ''
  if (!fullName || !/^[^/\s]+\/[^/\s]+$/.test(fullName)) {
    return null
  }
  let host = fallbackHost
  if ('html_url' in parsed && typeof parsed.html_url === 'string') {
    try {
      const url = new URL(parsed.html_url)
      if (url.host) {
        host = url.host
      }
    } catch {
      // Keep fallbackHost when html_url is absent or non-standard.
    }
  }
  return { host, path: fullName }
}

/**
 * Resolves a GitHub repository's current canonical `owner/repo` via REST API,
 * which follows HTTP 301 redirects when a repository has been renamed or transferred.
 */
export async function resolveCanonicalGitHubReviewRepo(args: {
  repoPath: string
  owner: string
  repo: string
  host?: string
  connectionId?: string | null
}): Promise<ResolveGitHubReviewRepoResult> {
  const fallbackHost = args.host?.trim().toLowerCase() || 'github.com'
  const { ghOptions } = await resolveGitHubRepoExecution(
    args.repoPath,
    { host: fallbackHost, owner: args.owner, repo: args.repo },
    args.connectionId
  )
  await acquire()
  try {
    const { stdout } = await ghExecFileAsync(
      ['api', `repos/${encodeURIComponent(args.owner)}/${encodeURIComponent(args.repo)}`],
      ghOptions
    )
    return { canonical: parseCanonicalRepoResponse(stdout, fallbackHost) }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (classifyGhError(message).type === 'not_found') {
      return { canonical: null }
    }
    throw err
  } finally {
    release()
  }
}
