import type {
  AxodendronLinkResult,
  AxodendronLoginCandidate,
  AxodendronLoginIdentity
} from './axodendron-w3-login'

export type AxodendronLinkStage = 'chrome' | 'builtin' | 'manual'
export type AxodendronCandidateResult =
  | { kind: 'verified'; candidate: AxodendronLoginCandidate }
  | { kind: Exclude<AxodendronLinkResult, 'signed-in'> }

export async function runAxodendronLoginFlow(options: {
  signal: AbortSignal
  expectedSubject: string
  runChrome(signal: AbortSignal): Promise<AxodendronCandidateResult>
  runBuiltIn(signal: AbortSignal): Promise<AxodendronCandidateResult>
  installAndConfirm(
    candidate: AxodendronLoginCandidate,
    expectedSubject: string,
    signal: AbortSignal
  ): Promise<AxodendronLinkResult>
  runManual(expectedSubject: string, signal: AbortSignal): Promise<AxodendronLinkResult>
  onStage(stage: AxodendronLinkStage): void
}): Promise<AxodendronLinkResult> {
  for (const [stage, run] of [
    ['chrome', options.runChrome],
    ['builtin', options.runBuiltIn]
  ] as const) {
    if (options.signal.aborted) {
      return 'cancelled'
    }
    options.onStage(stage)
    const result = await run(options.signal)
    if (options.signal.aborted || result.kind === 'cancelled') {
      return 'cancelled'
    }
    if (result.kind === 'verified') {
      const installed = await options.installAndConfirm(
        result.candidate,
        options.expectedSubject,
        options.signal
      )
      if (
        installed === 'signed-in' ||
        installed === 'cancelled' ||
        installed === 'rollback-failed'
      ) {
        return installed
      }
    }
  }
  if (options.signal.aborted) {
    return 'cancelled'
  }
  options.onStage('manual')
  return options.runManual(options.expectedSubject, options.signal)
}

export async function installAndConfirmAxodendronCandidate(options: {
  candidate: AxodendronLoginCandidate
  expectedSubject: string
  signal: AbortSignal
  isCurrent(): boolean
  snapshotCookie(): Promise<AxodendronLoginCandidate['cookie'] | undefined>
  writeCookie(cookie: AxodendronLoginCandidate['cookie']): Promise<void>
  readIdentity(signal: AbortSignal): Promise<AxodendronLoginIdentity | undefined>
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
