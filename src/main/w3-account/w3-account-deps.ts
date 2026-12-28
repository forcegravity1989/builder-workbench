import type { W3AccountStatus } from '../../shared/w3-account'
import type { W3AccountConfig, W3AccountConfigResult } from './w3-account-config'
import type { W3FetchInit, W3FetchResponse } from './w3-account-identity'
import type { W3SessionBridgeResult } from './w3-session-bridge'

/** Minimal surface of the W3 login BrowserWindow the service needs. */
export type W3LoginWindowHandle = {
  isWindowClosed: () => boolean
  closeWindow: () => void
}

export type W3Scheduler = {
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (handle: unknown) => void
}

export type W3AccountServiceDeps = {
  getConfig: () => W3AccountConfigResult
  getAttributionProfileId: () => string | undefined
  getActiveProfileId: () => string
  ensureSessionProfile: (orcaProfileId: string) => Promise<{ profileId: string; partition: string }>
  /** Same-session fetch (cookies included) against the account API. */
  fetch: (partition: string, url: string, init: W3FetchInit) => Promise<W3FetchResponse>
  clearDedicatedStorage: (partition: string) => Promise<void>
  openLoginWindow: (config: W3AccountConfig, sessionProfileId: string) => W3LoginWindowHandle
  /** Harvest a passwordless SSO session from the controlled system Chrome and transplant it. */
  syncSession: (
    partition: string,
    signal: AbortSignal,
    trackAttempt?: boolean
  ) => Promise<W3SessionBridgeResult & { rollback?: () => Promise<void> }>
  broadcast: (status: W3AccountStatus) => void
  /** Whether this Orca profile's user explicitly signed out (suppresses auto bridges). */
  isAutoBridgeSuppressed: (orcaProfileId: string) => boolean
  /** Record or lift that explicit sign-out. */
  setAutoBridgeSuppressed: (orcaProfileId: string, suppressed: boolean) => void
  now?: () => number
  scheduler?: W3Scheduler
  /** Account-API poll cadence. */
  intervalMs?: number
  /** Per-request account-API timeout. */
  fetchTimeoutMs?: number
  /** Periodic re-bridge cadence. */
  refreshIntervalMs?: number
}

/** The target to open in the signed-in W3 session, or the reason it was refused. */
export type W3OpenWebTarget =
  | { ok: true; partition: string; url: string }
  | { ok: false; reason: 'not-signed-in' | 'invalid-url' }

export type W3LoginPoller = {
  running: boolean
  generation: number
  orcaProfileId: string
  sessionProfileId: string
  partition: string
  startedAt: number
  timeoutMs: number
  timer: unknown
  window: W3LoginWindowHandle
}
