import { useTranslate } from '@/i18n/use-translate'
import type { WorkItemLoadFailure } from '@/store/github/github-slice-contract'
import { githubFailureKind } from '../../../../../../shared/github/api/github-request-failure'

export function ProjectLoadFailures({
  repos,
  failures,
  unavailable
}: {
  repos: readonly { id: string; displayName: string }[]
  failures: WorkItemLoadFailure[]
  unavailable: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!failures.length) {
    return null
  }
  const reasons = {
    identity: t(
      'auto.components.TaskPage.loadFailureIdentity',
      'No GitHub repository was found. Check the project and task source.'
    ),
    network: t(
      'auto.components.TaskPage.loadFailureNetwork',
      'Cannot reach GitHub. Check your network and proxy.'
    ),
    server_error: t(
      'auto.components.TaskPage.loadFailureServer_error',
      'GitHub is unavailable. Try again later.'
    ),
    rate_limited: t(
      'auto.components.TaskPage.loadFailureRate_limited',
      'GitHub rate limit reached. Wait for the limit to reset.'
    ),
    auth: t(
      'auto.components.TaskPage.loadFailureAuth',
      'GitHub authentication failed. Run gh auth login to sign in again.'
    ),
    access: t(
      'auto.components.TaskPage.loadFailureAccess',
      'Cannot access the GitHub repository. Check its address and account permissions.'
    ),
    missing: t(
      'auto.components.TaskPage.loadFailureMissing',
      'GitHub CLI (gh) was not found. Check its installation and PATH.'
    ),
    unknown: t(
      'auto.components.TaskPage.loadFailureUnknown',
      'GitHub request failed. Check the error details.'
    )
  }
  const failed = failures.filter((f) => !f.cached).length
  return (
    <div
      role="alert"
      className={
        unavailable
          ? 'max-h-48 overflow-y-auto scrollbar-sleek shrink-0 border-b border-border/50 bg-destructive/10 px-4 py-3 text-sm text-destructive'
          : 'max-h-48 overflow-y-auto scrollbar-sleek shrink-0 border-b border-border/50 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-200'
      }
    >
      {failed > 0 &&
        t(
          'auto.components.TaskPage.projectsFailedToLoad',
          '{{failed}} of {{count}} projects failed to load',
          {
            failed,
            count: repos.length,
            defaultValue_one: '{{failed}} of {{count}} project failed to load'
          }
        )}
      {repos.map((repo) => {
        const failure = failures.find((f) => f.repoId === repo.id)
        if (!failure) {
          return null
        }
        const kind = githubFailureKind(failure.detail)
        return (
          <div key={repo.id} className="my-1 break-words">
            <strong>{repo.displayName}</strong> — {reasons[kind]}
            {failure.cached && (
              <span>
                {' '}
                · {t('auto.components.TaskPage.loadFailureCached', 'Showing cached data')}
              </span>
            )}
            {failure.detail && (
              <details>
                <summary className="cursor-pointer text-xs">
                  {t('auto.components.TaskPage.loadFailureDetails', 'Error details')}
                </summary>
                <pre className="mt-1 whitespace-pre-wrap break-all text-xs">{failure.detail}</pre>
              </details>
            )}
          </div>
        )
      })}
    </div>
  )
}
