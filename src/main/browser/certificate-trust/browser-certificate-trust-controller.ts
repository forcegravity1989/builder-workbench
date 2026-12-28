import { randomUUID } from 'node:crypto'
import type {
  BrowserCertificateFailure,
  BrowserCertificateProceedFailureReason,
  BrowserCertificateProceedResult
} from '../../../shared/browser/workspaces/browser-workspace-types'
import type {
  BrowserCertificateSummary,
  BrowserTrustedCertificateListItem
} from '../../../shared/browser/certificate-trust/browser-trusted-certificate-types'
import { toSecureCertificateEndpoint } from '../../../shared/browser/navigation/browser-url'
import {
  certificateChallengeIdentityMatches,
  CERTIFICATE_CHALLENGE_TTL_MS,
  MAX_PENDING_CERTIFICATE_CHALLENGES,
  toBrowserCertificateFailure,
  type BrowserCertificateTrustControllerDependencies,
  type PendingCertificateChallenge
} from './browser-certificate-challenge'
import {
  getLeafCertificateSha256,
  getSupportedCertificateErrorCode,
  SUPPORTED_CERTIFICATE_ERROR,
  SUPPORTED_CERTIFICATE_ERROR_CODE
} from './browser-certificate-identity'
import { normalizeCertificateError } from '../../../shared/browser/certificate-trust/browser-certificate-errors'
import { BrowserSessionCertificateDecisions } from './browser-session-certificate-decisions'
import {
  browserTrustedCertificateStore,
  type BrowserTrustedCertificateStore
} from './browser-trusted-certificate-store'
import {
  holdBrowserSessionRequestGate,
  installBrowserSessionRequestGate,
  removeBrowserSessionRequestGate,
  setBrowserSessionRevokedCertificateGuard
} from '../sessions/requests/browser-session-request-gate'
import { parseSingleX509Certificate } from './browser-certificate-x509'
import { BrowserCertificateRevocationEnforcer } from './browser-certificate-revocation-enforcer'

export class BrowserCertificateTrustController {
  private readonly pendingByGuestId = new Map<number, PendingCertificateChallenge>()
  private readonly navigationSequenceByGuestId = new Map<number, number>()
  private readonly expiryTimerByGuestId = new Map<number, ReturnType<typeof setTimeout>>()
  private readonly decisions = new BrowserSessionCertificateDecisions()
  private readonly trustedStore: BrowserTrustedCertificateStore
  private readonly revocationEnforcer = new BrowserCertificateRevocationEnforcer()
  // Sessions whose certificate exceptions Orca answers; others keep Chromium's default denial.
  private readonly sessions = new Set<Electron.Session>()
  private readonly revocationGateHoldBySession = new Map<Electron.Session, () => void>()
  private sslConfigFlushToggle = false

  constructor(private readonly dependencies: BrowserCertificateTrustControllerDependencies) {
    this.trustedStore = dependencies.trustedStore ?? browserTrustedCertificateStore
    setBrowserSessionRevokedCertificateGuard((session, details) =>
      this.shouldBlockRevokedCertificateRequest(session, details)
    )
  }

  installSessionRequestGuard(session: Electron.Session): void {
    this.sessions.add(session)
    this.installCertificateVerifyProc(session)
    installBrowserSessionRequestGate(session)
    if (
      this.revocationEnforcer.hasActiveRevocations &&
      !this.revocationGateHoldBySession.has(session)
    ) {
      this.revocationGateHoldBySession.set(session, holdBrowserSessionRequestGate(session))
    }
  }

  private installCertificateVerifyProc(session: Electron.Session): void {
    session.setCertificateVerifyProc?.((request, callback) => {
      const error = normalizeCertificateError(request.verificationResult)
      if (
        (error === SUPPORTED_CERTIFICATE_ERROR ||
          request.errorCode === SUPPORTED_CERTIFICATE_ERROR_CODE) &&
        this.trustedStore.matchesElectronCertificate(request.certificate, request.hostname)
      ) {
        this.revocationEnforcer.recordApproved(request.hostname, request.certificate)
        callback(0)
        return
      }
      callback(-3)
    })
  }

  removeSessionRequestGuard(session: Electron.Session): void {
    this.sessions.delete(session)
    this.decisions.forget(session)
    const releaseHold = this.revocationGateHoldBySession.get(session)
    if (releaseHold) {
      this.revocationGateHoldBySession.delete(session)
      releaseHold()
    }
    session.setCertificateVerifyProc?.(null)
    removeBrowserSessionRequestGate(session)
  }

  handleCertificateError(args: {
    event: Pick<Electron.Event, 'preventDefault'>
    webContents: Electron.WebContents
    url: string
    error: string
    certificate: Electron.Certificate
    callback: (isTrusted: boolean) => void
    isMainFrame: boolean
  }): void {
    let answered = false
    const answer = (trusted: boolean): void => {
      if (!answered) {
        answered = true
        args.callback(trusted)
      }
    }
    try {
      const context = this.dependencies.resolveManagedGuestContext(args.webContents.id)
      const parsed = new URL(args.url)
      const endpoint = toSecureCertificateEndpoint(args.url)
      const digest = getLeafCertificateSha256(args.certificate)
      const error = normalizeCertificateError(args.error)
      if (!context || !endpoint || !digest) {
        answer(false)
        return
      }
      const identity = { secureEndpoint: endpoint, leafCertificateSha256: digest, error }
      const session = args.webContents.session
      if (
        this.sessions.has(session) &&
        (this.decisions.trusts(session, identity) ||
          (error === SUPPORTED_CERTIFICATE_ERROR &&
            this.trustedStore.matchesElectronCertificate(args.certificate, parsed.hostname)))
      ) {
        args.event.preventDefault()
        answer(true)
        return
      }
      if (
        args.isMainFrame &&
        parsed.protocol === 'https:' &&
        error === SUPPORTED_CERTIFICATE_ERROR &&
        this.sessions.has(session) &&
        this.decisions.canOffer(session, identity)
      ) {
        const parsedCert = parseSingleX509Certificate(args.certificate.data)
        this.recordPendingChallenge({
          webContentsId: args.webContents.id,
          browserPageId: context.browserPageId,
          navigationUrl: args.url,
          origin: parsed.origin,
          hostname: parsed.hostname,
          displayHost: parsed.host,
          secureEndpoint: endpoint,
          leafCertificateSha256: digest,
          certificatePem: parsedCert?.pem ?? args.certificate.data,
          certificate: parsedCert?.summary,
          error
        })
      }
      answer(false)
    } catch (error) {
      // Log recording failures so a missing certificate prompt can be diagnosed.
      console.error('[browser-certificate-trust-controller] handleCertificateError failed', error)
      answer(false)
    }
  }

  onGuestRegistered(webContentsId: number, browserPageId: string): void {
    const pending = this.pendingByGuestId.get(webContentsId)
    if (!pending) {
      return
    }
    pending.browserPageId = browserPageId
    this.emitFailure(pending)
  }

  onGuestRetired(webContentsId: number): void {
    try {
      this.clearPending(webContentsId, true)
    } finally {
      this.navigationSequenceByGuestId.delete(webContentsId)
    }
  }

  onMainFrameNavigationStarted(webContentsId: number): void {
    this.navigationSequenceByGuestId.set(
      webContentsId,
      (this.navigationSequenceByGuestId.get(webContentsId) ?? 0) + 1
    )
    this.clearPending(webContentsId, true)
  }

  hasFailureForGuest(webContentsId: number): boolean {
    const pending = this.pendingByGuestId.get(webContentsId)
    if (!pending) {
      return false
    }
    if (pending.expiresAt <= this.now()) {
      this.clearPending(webContentsId, true)
      return false
    }
    return true
  }

  getFailure(browserPageId: string): BrowserCertificateFailure | null {
    this.pruneExpired()
    for (const pending of this.pendingByGuestId.values()) {
      if (pending.browserPageId === browserPageId) {
        return toBrowserCertificateFailure(pending)
      }
    }
    return null
  }

  private resolveValidatedChallenge(
    browserPageId: string,
    challengeId: string
  ):
    | {
        ok: true
        webContentsId: number
        pending: PendingCertificateChallenge
        guest: Electron.WebContents
      }
    | { ok: false; reason: BrowserCertificateProceedFailureReason } {
    const webContentsId = this.dependencies.resolveWebContentsIdForPage(browserPageId)
    if (webContentsId === null) {
      return { ok: false, reason: 'missing' }
    }
    const pending = this.pendingByGuestId.get(webContentsId)
    if (!pending) {
      return { ok: false, reason: 'missing' }
    }
    if (pending.challengeId !== challengeId || pending.browserPageId !== browserPageId) {
      return { ok: false, reason: 'changed' }
    }
    if (pending.expiresAt <= this.now()) {
      this.clearPending(webContentsId, true)
      return { ok: false, reason: 'expired' }
    }
    if (pending.errorCode !== SUPPORTED_CERTIFICATE_ERROR_CODE) {
      return { ok: false, reason: 'ineligible' }
    }
    if (pending.navigationSequence !== (this.navigationSequenceByGuestId.get(webContentsId) ?? 0)) {
      return { ok: false, reason: 'navigated' }
    }
    const context = this.dependencies.resolveManagedGuestContext(webContentsId)
    const guest = this.dependencies.resolveWebContents(webContentsId)
    if (!context || context.browserPageId !== browserPageId || !guest || guest.isDestroyed()) {
      return { ok: false, reason: 'missing' }
    }
    return { ok: true, webContentsId, pending, guest }
  }

  proceed(browserPageId: string, challengeId: string): BrowserCertificateProceedResult {
    const validated = this.resolveValidatedChallenge(browserPageId, challengeId)
    if (!validated.ok) {
      return validated
    }
    const { webContentsId, pending, guest } = validated
    const granted =
      this.sessions.has(guest.session) &&
      this.decisions.accept(guest.session, {
        secureEndpoint: pending.secureEndpoint,
        leafCertificateSha256: pending.leafCertificateSha256,
        error: pending.error
      })
    if (!granted) {
      return { ok: false, reason: 'ineligible' }
    }
    const navigationUrl = pending.navigationUrl
    this.clearPending(webContentsId, true)
    void guest.loadURL(navigationUrl).catch(() => {})
    return { ok: true }
  }

  trustPermanently(browserPageId: string, challengeId: string): BrowserCertificateProceedResult {
    const validated = this.resolveValidatedChallenge(browserPageId, challengeId)
    if (!validated.ok) {
      return validated
    }
    const { webContentsId, pending, guest } = validated
    if (!this.sessions.has(guest.session)) {
      return { ok: false, reason: 'ineligible' }
    }
    const saved = this.trustedStore.addInterstitialSiteCertificate({
      certificatePem: pending.certificatePem,
      hostname: pending.displayHost
    })
    if (!saved) {
      return { ok: false, reason: 'ineligible' }
    }
    const navigationUrl = pending.navigationUrl
    this.clearPending(webContentsId, true)
    void guest.loadURL(navigationUrl).catch(() => {})
    return { ok: true }
  }

  listTrustedCertificates(): BrowserTrustedCertificateListItem[] {
    return this.trustedStore.list()
  }

  async importTrustedCertificatesFromBuffer(buffer: Buffer): Promise<{
    added: BrowserTrustedCertificateListItem[]
    skippedDuplicates: number
    entries: BrowserTrustedCertificateListItem[]
  } | null> {
    const result = this.trustedStore.importFromBuffer(buffer)
    if (result && result.added.length > 0) {
      await Promise.all(
        [...this.sessions].map((session) =>
          Promise.resolve(session.closeAllConnections?.()).catch(() => {})
        )
      )
    }
    return result
  }

  async revokeTrustedCertificate(id: string): Promise<{
    removed: boolean
    entries: BrowserTrustedCertificateListItem[]
  }> {
    const { removed, entries } = this.trustedStore.remove(id)
    if (removed) {
      this.decisions.forgetByFingerprint(removed.fingerprintSha256)
      this.revocationEnforcer.registerRevocation(removed, this.trustedStore)
      if (this.revocationEnforcer.hasActiveRevocations) {
        for (const session of this.sessions) {
          if (!this.revocationGateHoldBySession.has(session)) {
            this.revocationGateHoldBySession.set(session, holdBrowserSessionRequestGate(session))
          }
        }
      }
      await this.flushRevokedTlsSessions()
    }
    return { removed: removed !== null, entries }
  }

  private shouldBlockRevokedCertificateRequest(
    session: Electron.Session,
    details: Electron.OnBeforeRequestListenerDetails
  ): boolean {
    if (!this.sessions.has(session)) {
      return false
    }
    const match = this.revocationEnforcer.matchRevokedRequest({
      session,
      url: details.url,
      trustedStore: this.trustedStore,
      decisions: this.decisions
    })
    if (!match) {
      return false
    }
    if (details.resourceType === 'mainFrame' && details.webContents) {
      const context = this.dependencies.resolveManagedGuestContext(details.webContents.id)
      if (context) {
        this.recordPendingChallenge({
          webContentsId: details.webContents.id,
          browserPageId: context.browserPageId,
          ...match,
          error: SUPPORTED_CERTIFICATE_ERROR
        })
      }
    }
    return true
  }

  private async flushRevokedTlsSessions(): Promise<void> {
    this.sslConfigFlushToggle = !this.sslConfigFlushToggle
    const nextConfig: Electron.Config = this.sslConfigFlushToggle
      ? { disabledCipherSuites: [0x0004] }
      : {}
    await Promise.all(
      [...this.sessions].map(async (session) => {
        try {
          // Alternate an already-obsolete RC4 cipher suite so Chromium's SSLConfigService
          // observes a real change and flushes SSLClientSessionCache and SSL socket pools.
          session.setSSLConfig?.(nextConfig)
        } catch {}
        await Promise.race([
          Promise.resolve(session.closeAllConnections?.()).catch(() => {}),
          new Promise<void>((resolve) => setTimeout(resolve, 1_000))
        ])
      })
    )
  }

  private recordPendingChallenge(args: {
    webContentsId: number
    browserPageId: string | null
    navigationUrl: string
    origin: string
    hostname: string
    displayHost: string
    secureEndpoint: string
    leafCertificateSha256: string
    certificatePem: string
    certificate?: BrowserCertificateSummary
    error: string
  }): void {
    const navigationSequence = this.navigationSequenceByGuestId.get(args.webContentsId) ?? 0
    const existing = this.pendingByGuestId.get(args.webContentsId)
    if (
      existing &&
      certificateChallengeIdentityMatches(existing, {
        navigationSequence,
        secureEndpoint: args.secureEndpoint,
        leafCertificateSha256: args.leafCertificateSha256,
        error: args.error
      })
    ) {
      return
    }
    this.clearPending(args.webContentsId, true)
    const observedAt = this.now()
    const pending: PendingCertificateChallenge = {
      challengeId: this.dependencies.createChallengeId?.() ?? randomUUID(),
      guestWebContentsId: args.webContentsId,
      browserPageId: args.browserPageId,
      navigationSequence,
      navigationUrl: args.navigationUrl,
      origin: args.origin,
      hostname: args.hostname,
      displayHost: args.displayHost,
      secureEndpoint: args.secureEndpoint,
      leafCertificateSha256: args.leafCertificateSha256,
      certificatePem: args.certificatePem,
      ...(args.certificate ? { certificate: args.certificate } : {}),
      errorCode: getSupportedCertificateErrorCode(args.error),
      error: args.error,
      observedAt,
      expiresAt: observedAt + CERTIFICATE_CHALLENGE_TTL_MS
    }
    this.pendingByGuestId.set(args.webContentsId, pending)
    this.scheduleExpiry(pending)
    this.enforcePendingBound()
    this.emitFailure(pending)
  }

  private emitFailure(pending: PendingCertificateChallenge): void {
    if (pending.browserPageId) {
      this.dependencies.onFailureChanged(
        pending.guestWebContentsId,
        toBrowserCertificateFailure(pending),
        pending.navigationUrl
      )
    }
  }

  private clearPending(webContentsId: number, notify: boolean): void {
    const pending = this.pendingByGuestId.get(webContentsId)
    this.pendingByGuestId.delete(webContentsId)
    const timer = this.expiryTimerByGuestId.get(webContentsId)
    if (timer) {
      clearTimeout(timer)
      this.expiryTimerByGuestId.delete(webContentsId)
    }
    if (notify && pending?.browserPageId) {
      this.dependencies.onFailureChanged(webContentsId, null)
    }
  }

  private scheduleExpiry(pending: PendingCertificateChallenge): void {
    const timer = setTimeout(
      () => {
        if (
          this.pendingByGuestId.get(pending.guestWebContentsId)?.challengeId === pending.challengeId
        ) {
          this.clearPending(pending.guestWebContentsId, true)
        }
      },
      Math.max(0, pending.expiresAt - this.now())
    )
    timer.unref?.()
    this.expiryTimerByGuestId.set(pending.guestWebContentsId, timer)
  }

  private pruneExpired(): void {
    const now = this.now()
    for (const pending of this.pendingByGuestId.values()) {
      if (pending.expiresAt <= now) {
        this.clearPending(pending.guestWebContentsId, true)
      }
    }
  }

  private enforcePendingBound(): void {
    while (this.pendingByGuestId.size > MAX_PENDING_CERTIFICATE_CHALLENGES) {
      const oldest = this.pendingByGuestId.keys().next().value as number | undefined
      if (oldest === undefined) {
        return
      }
      this.clearPending(oldest, true)
    }
  }

  private now(): number {
    return this.dependencies.now?.() ?? Date.now()
  }
}
