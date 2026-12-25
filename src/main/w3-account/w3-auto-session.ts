import type { W3AccountStatus, W3Identity } from '../../shared/w3-account'
import type { W3AccountConfig } from './w3-account-config'
import type { W3AccountServiceDeps, W3Scheduler } from './w3-account-deps'
import { checkW3AccountIdentity, type W3AccountPollResult } from './w3-account-identity'

// Hardcoded for #915. The actual server-side expiry is unverified.
export const W3_REFRESH_INTERVAL_MS = 25 * 60_000

/** The confirmed session the keeper renews and the service caches. */
export type W3SignedInSession = {
  orcaProfileId: string
  sessionProfileId: string
  partition: string
  identity: W3Identity | null
}

export type W3AutoSessionHost = {
  /** A user-driven login or bridge owns the session right now. */
  isUserFlowActive: () => boolean
  /** Bumped by every user-driven action; a change voids an in-flight renewal. */
  generation: () => number
  /** Run the user-visible bridge. Also what the startup auto-bridge uses. */
  startBridge: () => Promise<W3AccountStatus>
  onRenewed: (session: W3SignedInSession) => void
  onLost: () => void
  fetchTimeoutMs: number
  scheduler: W3Scheduler
}

export class W3AutoSessionKeeper {
  private readonly deps: W3AccountServiceDeps
  private readonly host: W3AutoSessionHost
  private readonly intervalMs: number
  private recovery: { session: W3SignedInSession; until: number; timer?: unknown } | null = null
  private timer: unknown = null
  private timerProfileId: string | null = null
  private inflight: { abort: AbortController; done: Promise<void> } | null = null
  private announced: { profileId: string; status: W3AccountStatus } | null = null
  private rendererSawSignedOut: string | null = null
  /** Guards the startup bridge for the whole process, surviving renderer reloads. */
  private startupBridgeAttempted = false

  constructor(deps: W3AccountServiceDeps, host: W3AutoSessionHost) {
    this.deps = deps
    this.host = host
    this.intervalMs = deps.refreshIntervalMs ?? W3_REFRESH_INTERVAL_MS
  }

  /**
   * The one automatic bridge this process may run when startup finds the user
   * signed out. Distinct from a user-driven bridge because it must respect a
   * persisted explicit sign-out and must not repeat when the renderer reloads —
   * which the previous renderer-owned guard did, re-launching headless Chrome
   * on every reload.
   */
  async autoBridgeOnce(shouldBridge: boolean): Promise<W3AccountStatus | null> {
    if (this.startupBridgeAttempted) {
      // null, not a status: nothing was attempted, and inventing "signed-out"
      // here would contradict a session that may well be signed in.
      return null
    }
    this.startupBridgeAttempted = true
    if (!shouldBridge) {
      return null
    }
    if (!this.deps.getConfig().configured) {
      return { state: 'unconfigured' }
    }
    // The user signed out on purpose and has not signed back in since. Bridging
    // now would silently undo that decision, which is exactly what a sign-out
    // has to survive.
    if (this.deps.isAutoBridgeSuppressed(this.deps.getActiveProfileId())) {
      return { state: 'signed-out' }
    }
    return this.host.startBridge()
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  attributionName(confirmed: W3SignedInSession | null): string | undefined {
    const session = confirmed ?? this.recoveringSession()
    if (!session || session.orcaProfileId !== this.deps.getAttributionProfileId()) {
      return undefined
    }
    return session.identity?.displayName || undefined
  }

  private recoveringSession(): W3SignedInSession | undefined {
    if (this.recovery && this.now() < this.recovery.until) {
      return this.recovery.session
    }
    return undefined
  }

  clearRecovery(): void {
    if (this.recovery?.timer !== undefined) {
      this.host.scheduler.clearTimer(this.recovery.timer)
    }
    this.recovery = null
  }

  private recoverAfterOutage(session: W3SignedInSession): void {
    this.clearRecovery()
    const recovery: NonNullable<W3AutoSessionKeeper['recovery']> = {
      session,
      until: this.now() + 60_000
    }
    this.recovery = recovery
    const current = () =>
      this.recovery === recovery &&
      this.now() < recovery.until &&
      this.deps.getActiveProfileId() === session.orcaProfileId
    const retry = async (): Promise<void> => {
      if (!current()) {
        if (this.recovery === recovery) {
          this.clearRecovery()
        }
        return
      }
      const config = this.deps.getConfig()
      if (!config.configured || this.deps.isAutoBridgeSuppressed(session.orcaProfileId)) {
        this.clearRecovery()
        return
      }
      const result = await checkW3AccountIdentity(
        this.deps.fetch,
        config,
        session.partition,
        this.host.fetchTimeoutMs
      )
      if (!current()) {
        if (this.recovery === recovery) {
          this.clearRecovery()
        }
        return
      }
      if (result.state === 'unavailable') {
        schedule()
        return
      }
      if (result.state === 'proxy-auth-failed') {
        this.announce(session.orcaProfileId, {
          state: 'failed',
          reason: 'proxy-auth-failed'
        })
        schedule()
        return
      }
      this.clearRecovery()
      if (result.state === 'authenticated') {
        const renewed = { ...session, identity: result.identity }
        this.host.onRenewed(renewed)
        this.announce(session.orcaProfileId, signedInStatus(renewed))
      } else if (result.state === 'unauthenticated') {
        this.host.onLost()
        this.announce(session.orcaProfileId, { state: 'signed-out' })
      }
    }
    const schedule = () => {
      recovery.timer = this.host.scheduler.setTimer(() => {
        void retry().catch(() => {
          if (this.recovery === recovery) {
            this.clearRecovery()
          }
        })
      }, 5000)
    }
    schedule()
  }

  confirm(session: W3SignedInSession, published = false): void {
    this.clearRecovery()
    const profileId = session.orcaProfileId
    if (published) {
      this.rendererSawSignedOut = null
    }
    if (published || this.announced?.profileId !== profileId) {
      this.announced = { profileId, status: signedInStatus(session) }
    }
    this.arm(profileId)
  }

  failedStatus(
    state: Exclude<W3AccountPollResult['state'], 'authenticated'>,
    confirmed: W3SignedInSession | null,
    profileId: string,
    handle: { profileId: string; partition: string },
    forRenderer: boolean | 'settings'
  ): W3AccountStatus {
    if (state === 'proxy-auth-failed') {
      this.clearRecovery()
      return { state: 'failed', reason: 'proxy-auth-failed' }
    }
    const previous = confirmed ?? this.recoveringSession()
    if (
      state === 'unavailable' &&
      previous?.identity?.displayName &&
      previous.orcaProfileId === profileId &&
      previous.partition === handle.partition &&
      previous.sessionProfileId === handle.profileId
    ) {
      if (confirmed) {
        this.recoverAfterOutage(confirmed)
      }
    } else {
      this.clearRecovery()
      if (state === 'unauthenticated') {
        this.host.onLost()
      }
    }
    if (forRenderer) {
      this.rendererSawSignedOut = profileId
    }
    return {
      state:
        forRenderer === 'settings' && state !== 'unauthenticated' ? 'unavailable' : 'signed-out'
    }
  }

  private arm(profileId: string): void {
    if (this.timer !== null && this.timerProfileId === profileId) {
      return
    }
    this.stopTimer()
    if (this.deps.isAutoBridgeSuppressed(profileId)) {
      return
    }
    this.timerProfileId = profileId
    this.timer = this.host.scheduler.setTimer(() => {
      this.timer = null
      try {
        this.tick(profileId)
      } catch {
        // A profile index read can fail before the renewal starts.
      }
    }, this.intervalMs)
  }

  interrupt(): Promise<void> | undefined {
    this.clearRecovery()
    this.inflight?.abort.abort()
    return this.inflight?.done
  }

  cancel(): Promise<void> | undefined {
    this.stopTimer()
    this.announced = null
    this.rendererSawSignedOut = null
    return this.interrupt()
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      this.host.scheduler.clearTimer(this.timer)
      this.timer = null
    }
    this.timerProfileId = null
  }

  private tick(profileId: string): void {
    const config = this.deps.getConfig()
    if (
      !config.configured ||
      this.deps.getActiveProfileId() !== profileId ||
      this.deps.isAutoBridgeSuppressed(profileId)
    ) {
      return
    }
    this.arm(profileId)
    if (this.inflight || this.host.isUserFlowActive()) {
      return
    }
    const abort = new AbortController()
    const generation = this.host.generation()
    const isCurrent = (): boolean =>
      !abort.signal.aborted &&
      generation === this.host.generation() &&
      this.deps.getActiveProfileId() === profileId

    const done = this.renew(profileId, config, abort.signal, isCurrent)
      .catch(() => {
        // Keep the next tick scheduled if a dependency fails unexpectedly.
      })
      .finally(() => {
        this.inflight = null
      })
    this.inflight = { abort, done }
  }

  private async renew(
    profileId: string,
    config: W3AccountConfig,
    signal: AbortSignal,
    isCurrent: () => boolean
  ): Promise<void> {
    const handle = await this.deps.ensureSessionProfile(profileId)
    if (!isCurrent()) {
      return
    }
    try {
      await this.deps.syncSession(handle.partition, signal)
    } catch {
      // The account API still determines whether the existing session survived.
    }
    if (!isCurrent()) {
      return
    }
    const identity = await checkW3AccountIdentity(
      this.deps.fetch,
      config,
      handle.partition,
      this.host.fetchTimeoutMs
    )
    if (!isCurrent()) {
      return
    }
    if (identity.state === 'authenticated') {
      const session = {
        orcaProfileId: profileId,
        sessionProfileId: handle.profileId,
        partition: handle.partition,
        identity: identity.identity
      }
      this.clearRecovery()
      this.host.onRenewed(session)
      this.announce(profileId, signedInStatus(session))
    } else if (identity.state === 'unauthenticated') {
      this.clearRecovery()
      this.host.onLost()
      this.announce(profileId, { state: 'signed-out' })
    }
  }

  private announce(profileId: string, status: W3AccountStatus): void {
    const previous = this.announced?.profileId === profileId ? this.announced.status : null
    if (previous?.state === 'signed-out' && status.state === 'signed-out') {
      return
    }
    if (
      this.rendererSawSignedOut !== profileId &&
      previous?.state === 'signed-in' &&
      status.state === 'signed-in' &&
      previous.sessionProfileId === status.sessionProfileId &&
      previous.sessionPartition === status.sessionPartition &&
      previous.identity?.employeeNo === status.identity?.employeeNo &&
      previous.identity?.displayName === status.identity?.displayName
    ) {
      return
    }
    this.announced = { profileId, status }
    this.rendererSawSignedOut = null
    this.deps.broadcast(status)
  }
}

export function signedInStatus(session: W3SignedInSession): W3AccountStatus {
  return {
    state: 'signed-in',
    sessionProfileId: session.sessionProfileId,
    sessionPartition: session.partition,
    identity: session.identity
  }
}
