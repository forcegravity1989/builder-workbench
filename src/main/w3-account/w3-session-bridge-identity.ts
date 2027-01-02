import type { W3AccountConfig } from './w3-account-config'
import type { W3AccountServiceDeps } from './w3-account-deps'
import { checkW3AccountIdentity, type W3AccountPollResult } from './w3-account-identity'

type BridgeOutcome =
  | {
      state: 'confirmed'
      identity: Extract<W3AccountPollResult, { state: 'authenticated' }>['identity']
    }
  | { state: 'failed' | 'cancelled'; reason?: 'proxy-auth-failed' }

export async function confirmW3SessionBridge(options: {
  deps: W3AccountServiceDeps
  config: W3AccountConfig
  partition: string
  timeoutMs: number
  abort: AbortSignal
  linked?: AbortSignal
  isCurrent(): boolean
}): Promise<BridgeOutcome> {
  const { deps, config, partition, timeoutMs, abort, linked, isCurrent } = options
  const signal = linked ? AbortSignal.any([abort, linked]) : abort
  let result: Awaited<ReturnType<W3AccountServiceDeps['syncSession']>>
  try {
    result = await deps.syncSession(partition, signal, !!linked)
  } catch {
    result = { ok: false, reason: 'cookie-read-failed' }
  }
  const identity =
    result.ok && !signal.aborted && isCurrent()
      ? await checkW3AccountIdentity(deps.fetch, config, partition, timeoutMs, signal)
      : null
  if (!signal.aborted && isCurrent() && identity?.state === 'authenticated') {
    return { state: 'confirmed', identity: identity.identity }
  }
  if (linked && result.rollback) {
    try {
      await result.rollback()
    } catch {
      return { state: 'failed' }
    }
  }
  if (!result.ok && !signal.aborted && isCurrent()) {
    console.warn(`[w3-account] session bridge failed: ${result.reason}`)
  }
  const proxyAuthFailed =
    (!result.ok && result.reason === 'proxy-auth-failed') ||
    identity?.state === 'proxy-auth-failed'
  return {
    state: signal.aborted ? 'cancelled' : 'failed',
    ...(proxyAuthFailed ? { reason: 'proxy-auth-failed' } : {})
  }
}
