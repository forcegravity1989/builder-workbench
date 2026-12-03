// Why: orchestrates the W3 Account login lifecycle (restore / start / cancel /
// sign out). Login is the W3 portal page in a dedicated persistent browser
// session; identity comes ONLY from polling the W3 account API in that same
// session (HTTP 200 + parseable employeeNumber/uid). 421 = not logged in yet.
// Dependencies are injected so the state machine can be unit-tested without
// electron.
//
// Every async operation is bound to a "generation" + the Orca profile id it
// was started for. After any await we re-check the binding, so a superseded
// request (cancel / retry / sign-out / profile switch / dispose) can never
// resurrect a signed-in identity or hijack a newer poller.
import type { W3AccountStatus, W3FailureReason, W3StartLoginResult } from '../../shared/w3-account'
import { isAllowedW3ShortcutUrl, type W3AccountConfig } from './w3-account-config'
import type {
  W3AccountServiceDeps,
  W3LoginWindowHandle,
  W3LoginPoller as Poller,
  W3OpenWebTarget,
  W3Scheduler
} from './w3-account-deps'
import { checkW3AccountIdentity } from './w3-account-identity'
import { signedInStatus, W3AutoSessionKeeper, type W3SignedInSession } from './w3-auto-session'
import type { W3SessionBridgeResult } from './w3-session-bridge'

type Sync = {
  generation: number
  orcaProfileId: string
  sessionProfileId: string
  partition: string
  abort: AbortController
}

const DEFAULT_INTERVAL_MS = 2000
const DEFAULT_FETCH_TIMEOUT_MS = 8000

function failure(reason: W3FailureReason): W3AccountStatus {
  return { state: 'failed', reason }
}

export class W3AccountService {
  private readonly deps: W3AccountServiceDeps
  private readonly now: () => number
  private readonly scheduler: W3Scheduler
  private readonly intervalMs: number
  private readonly fetchTimeoutMs: number
  private readonly autoSession: W3AutoSessionKeeper
  private poller: Poller | null = null
  private sync: Sync | null = null
  private syncCompletion: Promise<void> | undefined
  private signingOut: Promise<W3AccountStatus> | undefined
  private generation = 0
  private preparingGeneration: number | undefined
  /** Last confirmed signed-in identity, so start() can short-circuit (no 2nd window). */
  private signedIn: W3SignedInSession | null = null

  constructor(deps: W3AccountServiceDeps) {
    this.deps = deps
    this.now = deps.now ?? (() => Date.now())
    this.scheduler = deps.scheduler ?? {
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)
    }
    this.intervalMs = deps.intervalMs ?? DEFAULT_INTERVAL_MS
    this.fetchTimeoutMs = deps.fetchTimeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS
    this.autoSession = new W3AutoSessionKeeper(deps, {
      isUserFlowActive: () =>
        this.poller !== null ||
        this.sync !== null ||
        this.signingOut !== undefined ||
        this.preparingGeneration === this.generation,
      generation: () => this.generation,
      startBridge: () => this.startSystemBridge(false),
      onRenewed: (session) => {
        this.signedIn = session
      },
      onLost: () => {
        this.signedIn = null
      },
      fetchTimeoutMs: this.fetchTimeoutMs,
      scheduler: this.scheduler
    })
  }

  /** Snapshot for product usage attribution. Reading it must never start a login or renewal. */
  getSignedInDisplayName(): string | undefined {
    if (this.signingOut || this.poller || this.sync) {
      return undefined
    }
    return this.signedIn?.identity?.displayName || undefined
  }

  /** Logical status from in-memory state only — never resurrects a stale identity. */
  private statusNow(orcaProfileId: string): W3AccountStatus {
    if (this.poller?.running && this.poller.orcaProfileId === orcaProfileId) {
      return { state: 'login-pending', sessionProfileId: this.poller.sessionProfileId }
    }
    if (this.sync && this.sync.orcaProfileId === orcaProfileId) {
      return { state: 'sync-pending', sessionProfileId: this.sync.sessionProfileId }
    }
    return { state: 'signed-out' }
  }

  /**
   * The one automatic bridge this process may run when startup finds the user
   * signed out. Delegated to the keeper, which also owns the periodic renewal
   * and the persisted explicit-sign-out suppression.
   */
  async autoBridgeOnStartup(shouldBridge = true): Promise<W3AccountStatus | null> {
    return this.signingOut ? { state: 'signed-out' } : this.autoSession.autoBridgeOnce(shouldBridge)
  }

  /**
   * Restore/validate the current state: a single trusted account-API check in
   * the dedicated session. 200 + parseable identity = signed-in; 421 or any
   * other answer = signed-out. Never infers identity from a page or cookie.
   */
  async getStatus(forRenderer = false): Promise<W3AccountStatus> {
    if (this.signingOut) {
      return { state: 'signed-out' }
    }
    const config = this.deps.getConfig()
    if (!config.configured) {
      this.signedIn = null
      return { state: 'unconfigured' }
    }
    const orcaProfileId = this.deps.getActiveProfileId()
    if (this.signedIn && this.signedIn.orcaProfileId !== orcaProfileId) {
      this.signedIn = null
    }
    if (this.deps.isAutoBridgeSuppressed(orcaProfileId)) {
      this.signedIn = null
      return { state: 'signed-out' }
    }
    if (this.poller && this.poller.orcaProfileId !== orcaProfileId) {
      // Why: a poller left over from a different Orca profile must never be
      // reported as this profile's login-pending.
      this.cancelPoller()
      this.generation += 1
    }
    if (this.sync && this.sync.orcaProfileId !== orcaProfileId) {
      this.cancelSync()
      this.generation += 1
    }
    if (this.poller?.running && this.poller.orcaProfileId === orcaProfileId) {
      // In-flight login is not a confirmed sign-in; drop any stale cache.
      this.signedIn = null
      return { state: 'login-pending', sessionProfileId: this.poller.sessionProfileId }
    }
    if (this.sync && this.sync.orcaProfileId === orcaProfileId) {
      this.signedIn = null
      return { state: 'sync-pending', sessionProfileId: this.sync.sessionProfileId }
    }
    const generation = this.generation
    let handle: { profileId: string; partition: string }
    try {
      handle = await this.deps.ensureSessionProfile(orcaProfileId)
    } catch {
      if (this.isCurrent(generation, orcaProfileId)) {
        this.signedIn = null
      }
      return this.statusNow(this.deps.getActiveProfileId())
    }
    if (!this.isCurrent(generation, orcaProfileId)) {
      return this.statusNow(this.deps.getActiveProfileId())
    }
    const result = await checkW3AccountIdentity(
      this.deps.fetch,
      config,
      handle.partition,
      this.fetchTimeoutMs
    )
    if (!this.isCurrent(generation, orcaProfileId)) {
      return this.statusNow(this.deps.getActiveProfileId())
    }
    if (result.state === 'authenticated') {
      this.signedIn = {
        orcaProfileId,
        sessionProfileId: handle.profileId,
        partition: handle.partition,
        identity: result.identity
      }
      this.autoSession.confirm(this.signedIn)
      return signedInStatus(this.signedIn)
    }
    // 421 / other answers / network: no trusted identity right now.
    this.signedIn = null
    if (forRenderer) {
      this.autoSession.noteRendererSignedOut(orcaProfileId)
    }
    return { state: 'signed-out' }
  }

  async resolveOpenWebTarget(url?: string): Promise<W3OpenWebTarget> {
    const config = this.deps.getConfig()
    if (!config.configured) {
      return { ok: false, reason: 'not-signed-in' }
    }
    const target = typeof url === 'string' && url.trim() ? url.trim() : config.shortcutUrl
    if (!isAllowedW3ShortcutUrl(target, config)) {
      return { ok: false, reason: 'invalid-url' }
    }
    const status = await this.getStatus()
    return status.state === 'signed-in'
      ? { ok: true, partition: status.sessionPartition, url: target }
      : { ok: false, reason: 'not-signed-in' }
  }

  /**
   * Begin a login: open the W3 portal in the dedicated-session login window
   * and start a single bounded poll for the account API. If a poller is
   * already running for this profile, report login-pending instead.
   */
  async startLogin(): Promise<W3StartLoginResult> {
    if (this.signingOut) {
      return { status: { state: 'signed-out' } }
    }
    const config = this.deps.getConfig()
    if (!config.configured) {
      return { status: { state: 'unconfigured' } }
    }
    const orcaProfileId = this.deps.getActiveProfileId()
    if (!this.resumeAutomaticBridge(orcaProfileId)) {
      return { status: failure('open-failed') }
    }
    if (this.poller) {
      if (this.poller.orcaProfileId !== orcaProfileId) {
        this.cancelPoller()
        this.generation += 1
      } else {
        return {
          status: { state: 'login-pending', sessionProfileId: this.poller.sessionProfileId }
        }
      }
    }
    // Why cancel an in-flight bridge: the user explicitly chose the manual
    // fallback, so the background harvest must stop and not resurrect state.
    if (this.sync) {
      this.cancelSync()
      this.generation += 1
    }
    // Why: if this profile is already signed in (confirmed by a prior status
    // check), don't open a second login window — just return the current state.
    if (this.signedIn && this.signedIn.orcaProfileId === orcaProfileId) {
      return { status: signedInStatus(this.signedIn) }
    }
    const generation = ++this.generation
    let handle: { profileId: string; partition: string } | undefined
    try {
      handle = await this.prepareUserFlow(generation, orcaProfileId)
    } catch {
      return { status: failure('open-failed') }
    }
    if (!handle || !this.isCurrent(generation, orcaProfileId)) {
      return { status: this.statusNow(this.deps.getActiveProfileId()) }
    }
    let window: W3LoginWindowHandle
    try {
      // Why: the login window must share the EXACT session partition the poller
      // reads from, otherwise its cookies are invisible to the account-API poll.
      window = this.deps.openLoginWindow(config, handle.partition)
    } catch {
      return { status: failure('open-failed') }
    }
    this.poller = {
      running: true,
      generation,
      orcaProfileId,
      sessionProfileId: handle.profileId,
      partition: handle.partition,
      startedAt: this.now(),
      timeoutMs: config.loginTimeoutMs,
      timer: null,
      window
    }
    this.scheduleTick(config, this.poller)
    const status: W3AccountStatus = { state: 'login-pending', sessionProfileId: handle.profileId }
    this.deps.broadcast(status)
    return { status }
  }

  /**
   * Begin the session bridge: harvest a passwordless SSO session from the
   * controlled system Chrome into the dedicated partition, then confirm it
   * with the same trusted account API. Returns immediately with
   * sync-pending; the outcome arrives via broadcast. The manual login window
   * stays available as the fallback path when this fails.
   */
  syncFromSystemBrowser(): Promise<W3AccountStatus> {
    return this.startSystemBridge(true)
  }

  private async startSystemBridge(manual: boolean): Promise<W3AccountStatus> {
    if (this.signingOut) {
      return { state: 'signed-out' }
    }
    const config = this.deps.getConfig()
    if (!config.configured) {
      return { state: 'unconfigured' }
    }
    const orcaProfileId = this.deps.getActiveProfileId()
    if (manual && !this.resumeAutomaticBridge(orcaProfileId)) {
      return failure('sync-failed')
    }
    if (this.poller) {
      if (this.poller.orcaProfileId !== orcaProfileId) {
        this.cancelPoller()
        this.generation += 1
      } else {
        return { state: 'login-pending', sessionProfileId: this.poller.sessionProfileId }
      }
    }
    if (this.sync) {
      if (this.sync.orcaProfileId !== orcaProfileId) {
        this.cancelSync()
        this.generation += 1
      } else {
        return { state: 'sync-pending', sessionProfileId: this.sync.sessionProfileId }
      }
    }
    if (this.signedIn && this.signedIn.orcaProfileId === orcaProfileId) {
      return signedInStatus(this.signedIn)
    }
    const generation = ++this.generation
    let handle: { profileId: string; partition: string } | undefined
    try {
      handle = await this.prepareUserFlow(generation, orcaProfileId)
    } catch {
      // Why sync-failed, not open-failed: the bridge path never opens a
      // login window, so "cannot open the W3 login window" would mislead.
      return failure('sync-failed')
    }
    if (!handle || !this.isCurrent(generation, orcaProfileId)) {
      return this.statusNow(this.deps.getActiveProfileId())
    }
    const sync: Sync = {
      generation,
      orcaProfileId,
      sessionProfileId: handle.profileId,
      partition: handle.partition,
      abort: new AbortController()
    }
    this.sync = sync
    const status: W3AccountStatus = { state: 'sync-pending', sessionProfileId: handle.profileId }
    this.deps.broadcast(status)
    this.syncCompletion = this.runSync(config, sync).finally(() => {
      this.syncCompletion = undefined
    })
    return status
  }

  private async prepareUserFlow(generation: number, profileId: string) {
    this.preparingGeneration = generation
    try {
      await Promise.all([this.autoSession.interrupt(), this.syncCompletion])
      if (this.isCurrent(generation, profileId)) {
        return await this.deps.ensureSessionProfile(profileId)
      }
      return undefined
    } finally {
      if (this.preparingGeneration === generation) {
        this.preparingGeneration = undefined
      }
    }
  }

  private async runSync(config: W3AccountConfig, sync: Sync): Promise<void> {
    let result: W3SessionBridgeResult
    try {
      result = await this.deps.syncSession(sync.partition, sync.abort.signal)
    } catch {
      result = { ok: false, reason: 'cookie-read-failed' }
    }
    if (this.sync !== sync || !this.isCurrent(sync.generation, sync.orcaProfileId)) {
      // Why clear: a superseded sync must not leave this.sync dangling —
      // every later status answer would otherwise report sync-pending.
      if (this.sync === sync) {
        this.sync = null
      }
      return
    }
    if (!result.ok) {
      this.sync = null
      this.generation += 1
      // Why one line: the six harvest failure modes collapse into
      // sync-failed for the UI, so this is the only place field diagnosis
      // can start from. Never logs cookie values — reason codes only.
      console.warn(`[w3-account] session bridge failed: ${result.reason}`)
      this.deps.broadcast(failure('sync-failed'))
      return
    }
    // Why the account API after the transplant: cookie presence never counts
    // as a login — the bridge only moves a session, the trusted API confirms it.
    const identity = await checkW3AccountIdentity(
      this.deps.fetch,
      config,
      sync.partition,
      this.fetchTimeoutMs
    )
    if (this.sync !== sync || !this.isCurrent(sync.generation, sync.orcaProfileId)) {
      if (this.sync === sync) {
        this.sync = null
      }
      return
    }
    this.sync = null
    this.generation += 1
    if (identity.state === 'authenticated') {
      this.signedIn = {
        orcaProfileId: sync.orcaProfileId,
        sessionProfileId: sync.sessionProfileId,
        partition: sync.partition,
        identity: identity.identity
      }
      this.autoSession.confirm(this.signedIn, true)
      this.deps.broadcast(signedInStatus(this.signedIn))
      return
    }
    this.deps.broadcast(failure('sync-failed'))
  }

  private cancelSync(): void {
    if (!this.sync) {
      return
    }
    this.sync.abort.abort()
    this.sync = null
  }

  /** Cancel an in-flight login (user action / config change). Closes the window. */
  async cancelLogin(): Promise<W3AccountStatus> {
    if (this.signingOut) {
      return { state: 'signed-out' }
    }
    this.cancelPoller()
    this.cancelSync()
    void this.autoSession.interrupt()
    this.generation += 1
    this.signedIn = null
    return this.statusNow(this.deps.getActiveProfileId())
  }

  signOut(): Promise<W3AccountStatus> {
    this.signingOut ??= this.clearW3Session().finally(() => {
      this.signingOut = undefined
    })
    return this.signingOut
  }

  private async clearW3Session(): Promise<W3AccountStatus> {
    this.cancelPoller()
    this.cancelSync()
    this.signedIn = null
    const generation = ++this.generation
    const orcaProfileId = this.deps.getActiveProfileId()
    try {
      // An aborted bridge may still be completing a cookie write.
      await Promise.all([this.autoSession.cancel(), this.syncCompletion])
      if (!this.isCurrent(generation, orcaProfileId)) {
        return failure('sign-out-failed')
      }
      const { partition } = await this.deps.ensureSessionProfile(orcaProfileId)
      if (!this.isCurrent(generation, orcaProfileId)) {
        return failure('sign-out-failed')
      }
      const wasSuppressed = this.deps.isAutoBridgeSuppressed(orcaProfileId)
      this.deps.setAutoBridgeSuppressed(orcaProfileId, true)
      try {
        await this.deps.clearDedicatedStorage(partition)
      } catch (error) {
        if (!wasSuppressed) {
          this.deps.setAutoBridgeSuppressed(orcaProfileId, false)
        }
        throw error
      }
      return { state: 'signed-out' }
    } catch {
      return failure('sign-out-failed')
    }
  }

  private isCurrent(generation: number, profileId: string): boolean {
    return this.generation === generation && this.deps.getActiveProfileId() === profileId
  }

  private resumeAutomaticBridge(profileId: string): boolean {
    try {
      this.deps.setAutoBridgeSuppressed(profileId, false)
      return true
    } catch {
      return false
    }
  }

  /** Tear down the poller/sync/window and invalidate in-flight work (exit). */
  dispose(): void {
    this.cancelPoller()
    this.cancelSync()
    void this.autoSession.cancel()
    this.generation += 1
    this.signedIn = null
  }

  private cancelPoller(): void {
    if (!this.poller) {
      return
    }
    this.poller.running = false
    if (this.poller.timer !== null) {
      this.scheduler.clearTimer(this.poller.timer)
    }
    try {
      this.poller.window.closeWindow()
    } catch {
      // Already closed/destroyed.
    }
    this.poller = null
  }

  private scheduleTick(config: W3AccountConfig, poller: Poller): void {
    if (this.poller !== poller || !poller.running) {
      return
    }
    poller.timer = this.scheduler.setTimer(() => {
      void this.tick(config, poller)
    }, this.intervalMs)
  }

  private async tick(config: W3AccountConfig, poller: Poller): Promise<void> {
    // Why: bind to the exact poller instance — a superseded poller must not
    // act even if its timer fired late.
    if (
      this.poller !== poller ||
      !poller.running ||
      !this.isCurrent(poller.generation, poller.orcaProfileId)
    ) {
      return
    }
    // The user closed the login window themselves — stop waiting.
    if (poller.window.isWindowClosed()) {
      this.cancelPoller()
      this.generation += 1
      this.deps.broadcast(failure('cancelled'))
      return
    }
    if (this.now() - poller.startedAt >= poller.timeoutMs) {
      this.cancelPoller()
      this.generation += 1
      this.deps.broadcast(failure('timeout'))
      return
    }
    const result = await checkW3AccountIdentity(
      this.deps.fetch,
      config,
      poller.partition,
      this.fetchTimeoutMs
    )
    // Re-check after the await: the poller may have been cancelled/replaced
    // while the request was in flight.
    if (
      this.poller !== poller ||
      !poller.running ||
      !this.isCurrent(poller.generation, poller.orcaProfileId)
    ) {
      return
    }
    if (result.state === 'authenticated') {
      this.signedIn = {
        orcaProfileId: poller.orcaProfileId,
        sessionProfileId: poller.sessionProfileId,
        partition: poller.partition,
        identity: result.identity
      }
      this.cancelPoller() // closes the login window
      this.generation += 1
      this.autoSession.confirm(this.signedIn, true)
      this.deps.broadcast(signedInStatus(this.signedIn))
      return
    }
    if (result.state === 'login-failed' || result.state === 'parse-failed') {
      this.cancelPoller()
      this.generation += 1
      this.deps.broadcast(
        failure(result.state === 'parse-failed' ? 'account-parse-failed' : 'login-failed')
      )
      return
    }
    // 421 (not logged in yet) or transient network: keep waiting.
    this.scheduleTick(config, poller)
  }
}
