import type {
  AxodendronIdentityCheck,
  AxodendronLinkResult,
  AxodendronLoginCandidate,
  AxodendronLoginIdentity
} from './axodendron-w3-login'

export type AxodendronCandidateResult =
  | { kind: 'verified'; candidate: AxodendronLoginCandidate }
  | { kind: Exclude<AxodendronLinkResult, 'signed-in'> }

export async function installAndConfirmAxodendronCandidate(options: {
  candidate: AxodendronLoginCandidate
  expectedSubject: string
  signal: AbortSignal
  isCurrent(): boolean
  snapshotCookie(): Promise<AxodendronLoginCandidate['cookie'] | undefined>
  writeCookie(cookie: AxodendronLoginCandidate['cookie']): Promise<void>
  readIdentity(signal: AbortSignal): Promise<AxodendronIdentityCheck>
  restoreCookie(cookie: AxodendronLoginCandidate['cookie'] | undefined): Promise<void>
  flushStore(): Promise<void>
}): Promise<AxodendronLinkResult> {
  if (options.signal.aborted || !options.isCurrent()) {
    return 'cancelled'
  }
  if (options.candidate.identity.username !== options.expectedSubject) {
    return 'identity-unconfirmed'
  }
  let previous: AxodendronLoginCandidate['cookie'] | undefined
  try {
    previous = await options.snapshotCookie()
  } catch {
    return 'unavailable'
  }
  if (options.signal.aborted || !options.isCurrent()) {
    return 'cancelled'
  }
  let installed = false
  let confirmed = false
  let result: AxodendronLinkResult = 'unavailable'
  let rollbackFailed = false
  try {
    installed = true
    await options.writeCookie(options.candidate.cookie)
    if (options.signal.aborted || !options.isCurrent()) {
      result = 'cancelled'
    } else {
      const identity = await options.readIdentity(options.signal)
      if (options.signal.aborted || !options.isCurrent()) {
        result = 'cancelled'
      } else if (identity && 'proxyAuthenticationFailed' in identity) {
        result = 'proxy-auth-failed'
      } else if (
        !identity ||
        identity.id !== options.candidate.identity.id ||
        identity.username !== options.expectedSubject
      ) {
        result = 'identity-unconfirmed'
      } else {
        await options.flushStore()
        if (options.signal.aborted || !options.isCurrent()) {
          result = 'cancelled'
        } else {
          confirmed = true
          result = 'signed-in'
        }
      }
    }
  } catch {
    result = options.signal.aborted || !options.isCurrent() ? 'cancelled' : 'unavailable'
  } finally {
    if (installed && !confirmed) {
      try {
        await options.restoreCookie(previous)
        await options.flushStore()
      } catch {
        rollbackFailed = true
      }
    }
  }
  return rollbackFailed ? 'rollback-failed' : result
}
