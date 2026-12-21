import type { W3AccountStatus } from '../../shared/w3-account'

/**
 * Why: a failed bridge can leave the settings page on a retryable failure while
 * the next status check answers unavailable. An explicit one-click may retry
 * both; sign-out and configuration failures keep their own recovery actions.
 */
export function canRetryAccountLink(status: W3AccountStatus): boolean {
  return (
    status.state === 'signed-out' ||
    status.state === 'unavailable' ||
    (status.state === 'failed' &&
      status.reason !== 'sign-out-failed' &&
      status.reason !== 'not-configured')
  )
}
