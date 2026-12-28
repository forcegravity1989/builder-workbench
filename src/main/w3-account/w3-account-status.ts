import type { W3AccountStatus, W3FailureReason } from '../../shared/w3-account'

export function failedW3Status(reason: W3FailureReason): W3AccountStatus {
  return { state: 'failed', reason }
}
