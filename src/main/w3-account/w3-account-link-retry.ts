import type { W3AccountStatus } from '../../shared/w3-account'

/**
 * Why: a failed bridge can leave the settings page on a retryable failure while
 * the next status check answers unavailable. An explicit one-click may retry
 * both; sign-out and configuration failures keep their own recovery actions.
 */
export function canRetryLink(status: W3AccountStatus): boolean {
  return (
    status.state === 'signed-out' ||
    status.state === 'unavailable' ||
    (status.state === 'failed' &&
      status.reason !== 'sign-out-failed' &&
      status.reason !== 'not-configured')
  )
}

/** Wait for a sync, but stop waiting for an unrelated one as soon as the link is cancelled. */
export function waitForSyncOrAbort(
  completion: Promise<void> | undefined,
  signal: AbortSignal,
  owned = false
): Promise<boolean> {
  if (!completion) {
    return Promise.resolve(!signal.aborted)
  }
  if (owned) {
    return completion.then(
      () => true,
      () => false
    )
  }
  if (signal.aborted) {
    return Promise.resolve(false)
  }
  return new Promise((resolve) => {
    const finish = (completed: boolean) => {
      signal.removeEventListener('abort', onAbort)
      resolve(completed)
    }
    const onAbort = () => finish(false)
    signal.addEventListener('abort', onAbort, { once: true })
    void completion.finally(() => finish(true))
  })
}
