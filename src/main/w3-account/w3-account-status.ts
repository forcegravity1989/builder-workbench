import type { W3AccountStatus, W3FailureReason } from '../../shared/w3-account'
import type { W3AccountPollResult } from './w3-account-identity'

const W3_IDENTITY_FAILURE_REASONS: Partial<
  Record<W3AccountPollResult['state'], W3FailureReason>
> = {
  'login-failed': 'login-failed',
  'parse-failed': 'account-parse-failed',
  'proxy-auth-failed': 'proxy-auth-failed'
}

export function failedW3Status(reason: W3FailureReason): W3AccountStatus {
  return { state: 'failed', reason }
}

export function failedW3BridgeStatus(
  state: 'cancelled' | 'failed',
  reason?: 'proxy-auth-failed'
): W3AccountStatus {
  return failedW3Status(state === 'cancelled' ? 'cancelled' : (reason ?? 'sync-failed'))
}

export function failedW3IdentityStatus(
  state: W3AccountPollResult['state']
): W3AccountStatus | undefined {
  const reason = W3_IDENTITY_FAILURE_REASONS[state]
  return reason ? failedW3Status(reason) : undefined
}
