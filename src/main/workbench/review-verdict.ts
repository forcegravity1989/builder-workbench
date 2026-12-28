import type { GitHubRepositoryIdentity as OwnerRepo } from '../../shared/github/repositories/repository-identity'
import type { ReviewVerdictEvent } from '../../shared/workbench/cycle-pr-review'
import {
  resolveGitHubRepoExecution,
  resolveIssueGitHubApiRepositorySource
} from '../github/repositories/github-api-repository'
import { acquire, release } from '../github/execution/github-operation-slots'
import { classifyGhError } from '../github/api/gh-error-classification'
import { ghExecFileAsync } from '../git/command-runner/hosted-cli/gh-exec-file'
import {
  classifiedFailure,
  codeHostFailure
} from '../../shared/source-control/code-host-failure-copy'

export type SubmitReviewVerdictResult =
  | { ok: true; state: string; htmlUrl?: string }
  | { ok: false; error: string }

export async function submitGitHubPrReviewVerdict(args: {
  repoPath: string
  prNumber: number
  event: ReviewVerdictEvent
  body?: string
  connectionId?: string | null
  ownerRepoOverride?: OwnerRepo | null
}): Promise<SubmitReviewVerdictResult> {
  const { ownerRepo, ghOptions } = await resolveGitHubRepoExecution(
    args.repoPath,
    args.ownerRepoOverride ??
      (async () =>
        (await resolveIssueGitHubApiRepositorySource(args.repoPath, undefined, args.connectionId))
          .source),
    args.connectionId
  )
  if (!ownerRepo) {
    const failed = codeHostFailure('github.repoUnresolved')
    return { ok: false, error: failed.error }
  }
  const trimmedBody = args.body?.trim() ?? ''
  if (args.event === 'REQUEST_CHANGES' && !trimmedBody) {
    return { ok: false, error: '请求修改需要填写评审意见' }
  }
  await acquire()
  try {
    const payload: { event: ReviewVerdictEvent; body?: string } = {
      event: args.event,
      ...(trimmedBody ? { body: trimmedBody } : {})
    }
    const { stdout } = await ghExecFileAsync(
      [
        'api',
        '-X',
        'POST',
        `repos/${ownerRepo.owner}/${ownerRepo.repo}/pulls/${args.prNumber}/reviews`,
        '--input',
        '-'
      ],
      { ...ghOptions, stdin: JSON.stringify(payload) }
    )
    const parsed: { state?: string; html_url?: string } = JSON.parse(stdout)
    return {
      ok: true,
      state: parsed.state ?? args.event,
      htmlUrl: parsed.html_url
    }
  } catch (err) {
    const stderr = err instanceof Error ? err.message : String(err)
    const failed = classifiedFailure(classifyGhError(stderr))
    return { ok: false, error: failed.error }
  } finally {
    release()
  }
}
