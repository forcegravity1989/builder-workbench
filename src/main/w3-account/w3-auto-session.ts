// Why: keeping a confirmed W3 session alive is a different job from signing in.
// W3AccountService answers "are we signed in?" and runs the user-driven login
// and bridge flows; this keeper owns the two ways BW signs the user in without
// being asked — the single automatic bridge at startup, and the periodic
// renewal that re-runs ahead of the session's expiry so an established session
// never lapses between two ticks (#915).
//
// Both are suppressed once the user explicitly signs out, and that suppression
// outlives the process, so a restart cannot resurrect a sign-out.
import type { W3AccountStatus, W3Identity } from '../../shared/w3-account'
import { checkW3AccountIdentity } from './w3-account-identity'
import type { W3AccountServiceDeps, W3Scheduler } from './w3-account-service'

/**
 * Periodic renewal cadence. The W3/SPES session is treated as living about 30
 * minutes, so renewing at 25 minutes stays strictly ahead of expiry: an
 * established session never lapses between two ticks. Hardcoded by product
 * decision (#915) — the real TTL is not yet evidenced, and a wrong interval
 * costs a background headless-Chrome launch, never a wrong identity, because
 * the account API still decides.
 */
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
  private timer: unknown = null
  private timerProfileId: string | null = null
  private inflight: { generation: number; abort: AbortController } | null = null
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
  async autoBridgeOnce(): Promise<W3AccountStatus | null> {
    if (this.startupBridgeAttempted) {
      // null, not a status: nothing was attempted, and inventing "signed-out"
      // here would contradict a session that may well be signed in.
      return null
    }
    this.startupBridgeAttempted = true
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

  /**
   * Start (or keep) the renewal countdown for this profile.
   *
   * Idempotent by design: `getStatus()` is called often — every OneBox group
   * listing resolves the W3 partition through it — and each call confirms
   * signed-in. Re-arming on every confirmation would push the deadline out
   * forever and the renewal would never fire, so a countdown already running
   * for the same profile is left alone.
   */
  arm(orcaProfileId: string): void {
    // Cheap check first: this runs on every authenticated getStatus(), which
    // every OneBox group listing triggers, so the common "already counting down"
    // case must not cost a synchronous read of the persisted state. A suppressed
    // profile always has a null timer (sign-out cancels it), so this cannot skip
    // a suppression that matters.
    if (this.timer !== null && this.timerProfileId === orcaProfileId) {
      return
    }
    if (this.deps.isAutoBridgeSuppressed(orcaProfileId)) {
      this.cancel()
      return
    }
    this.stopTimer()
    this.timerProfileId = orcaProfileId
    this.timer = this.host.scheduler.setTimer(() => {
      this.timer = null
      void this.renew(orcaProfileId)
    }, this.intervalMs)
  }

  /** Stop the countdown and abort a renewal in flight. */
  cancel(): void {
    this.stopTimer()
    if (this.inflight) {
      this.inflight.abort.abort()
      this.inflight = null
    }
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      this.host.scheduler.clearTimer(this.timer)
      this.timer = null
    }
    this.timerProfileId = null
  }

  /**
   * One renewal: re-run the passwordless bridge, then verify with the same
   * trusted account API. Defers instead of competing when the user is driving a
   * login or a bridge.
   *
   * A failed bridge is NOT reported as a failure: the session it was renewing
   * may still be perfectly valid, and a toast every 25 minutes would be noise.
   * Only the verification decides what the user is told, and the only thing
   * worth announcing is that the session is verifiably gone.
   */
  private async renew(orcaProfileId: string): Promise<void> {
    if (
      this.deps.getActiveProfileId() !== orcaProfileId ||
      this.deps.isAutoBridgeSuppressed(orcaProfileId)
    ) {
      return
    }
    const config = this.deps.getConfig()
    if (!config.configured) {
      return
    }
    if (this.host.isUserFlowActive()) {
      this.arm(orcaProfileId)
      return
    }
    const generation = this.host.generation()
    const inflight = { generation, abort: new AbortController() }
    this.inflight = inflight
    const stale = (): boolean => generation !== this.host.generation() || this.inflight !== inflight

    let handle: { profileId: string; partition: string }
    try {
      handle = await this.deps.ensureSessionProfile(orcaProfileId)
    } catch {
      this.finish(inflight)
      this.arm(orcaProfileId)
      return
    }
    if (stale()) {
      return
    }
    try {
      await this.deps.syncSession(handle.partition, inflight.abort.signal)
    } catch {
      // Best-effort: the verification below is the only authority on the session.
    }
    if (stale()) {
      return
    }
    const identity = await checkW3AccountIdentity(
      this.deps.fetch,
      config,
      handle.partition,
      this.host.fetchTimeoutMs
    )
    if (stale()) {
      return
    }
    this.finish(inflight)
    this.arm(orcaProfileId)
    if (identity.state === 'authenticated') {
      this.host.onRenewed({
        orcaProfileId,
        sessionProfileId: handle.profileId,
        partition: handle.partition,
        identity: identity.identity
      })
      // No broadcast: the visible state was already signed-in and still is.
      // Broadcasting would also drop the team group-list cache every 25 minutes.
      return
    }
    // Renewal could not confirm the session, so it is genuinely gone. Report the
    // honest state — signed-out, not a failure — so the pane shows its welcome
    // card and normal recovery entry instead of an error.
    this.host.onLost()
    this.deps.broadcast({ state: 'signed-out' })
  }

  private finish(inflight: { generation: number; abort: AbortController }): void {
    if (this.inflight === inflight) {
      this.inflight = null
    }
  }
}
