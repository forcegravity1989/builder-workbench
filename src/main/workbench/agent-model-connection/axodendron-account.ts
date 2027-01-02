import { session, type BrowserWindow, type Session } from 'electron'
import { createHash } from 'node:crypto'
import { ensureActiveOrcaProfile } from '../../orca-profiles/profile-index-store'
import { readW3StatusForAccountLink } from '../../ipc/w3-account-ipc'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  AXODENDRON_BASE as BASE,
  configureAxodendronSession,
  createAxodendronWindow,
  isAxodendronUrl
} from './axodendron-login-window'
import { hasConfirmedAxodendronIdentityConflict } from './axodendron-account-identity'
import { createAxodendronAccountRequest } from './axodendron-account-request'
import { readW3LinkSubject } from '../../w3-account/w3-account-link-subject'
import { registerAccountProxySession } from './account-proxy-session-registry'
import { isProxyAuthenticationError } from '../../network/electron-proxy-credentials'
import { applyProxySettingsToSession } from '../../network/proxy-settings'
import { readNetworkProxySettings } from '../../browser/network/execution-routes/browser-network-proxy-settings-source'
import { collectAxodendronCandidate, installAxodendronBridge } from './axodendron-account-bridge'
import {
  runAxodendronW3Login,
  type AxodendronLinkResult,
  type AxodendronLoginCandidate
} from './axodendron-w3-login'
import type { AxodendronBackgroundMode } from './axodendron-auto-session'
import type {
  AxodendronAccountStatus,
  AxodendronOpenWebResult
} from '../../../shared/workbench/agent-model-connection'

const PARTITION = 'persist:monica-axodendron-account'
const IdentitySchema = lazyZodSchema(() =>
  z.object({
    user: z.object({
      id: z.string().min(1),
      username: z.string().min(1),
      display_name: z.string().optional()
    })
  })
)
type Identity = z.infer<typeof IdentitySchema>['user']

export function createAxodendronAccount(
  onIdentityInvalidated?: () => void,
  onStatusChanged?: (status: AxodendronAccountStatus) => void
) {
  let profileId: string | undefined
  let accountSession: Session | undefined
  let disposeAccountProxySession: (() => void) | undefined
  let generation = 0
  let identity: Identity | undefined
  let keysPaused = false
  let lastConfirmedIdentity: Identity | undefined
  let linkVerifiedIdentity: { id: string; subject: string } | undefined
  let lastStatus: AxodendronAccountStatus = { kind: 'unavailable' }
  let expired = false
  let checking: Promise<AxodendronAccountStatus> | undefined
  const clearing = new Set<Session>()
  const linking = new Set<Session>()
  const renewalCommits = new WeakMap<Session, Promise<AxodendronLinkResult>>()
  const webWindows = new Set<BrowserWindow>()

  function publishStatus(value: AxodendronAccountStatus): void {
    if (JSON.stringify(value) !== JSON.stringify(lastStatus)) {
      lastStatus = value
      onStatusChanged?.(value)
    }
  }

  function snapshot(): AxodendronAccountStatus {
    activePartition()
    return lastStatus
  }

  function markExpired(owner: number): void {
    activePartition()
    if (owner !== generation) {
      return
    }
    expired = true
    keysPaused = false
    identity = undefined
    generation++
    publishStatus({ kind: 'signed-out', expired: true })
    closeWebWindows()
    onIdentityInvalidated?.()
  }

  function closeWebWindows(): void {
    for (const current of webWindows) {
      if (!current.isDestroyed()) {
        current.destroy()
      }
    }
    webWindows.clear()
  }

  function activePartition(): Session {
    const current = ensureActiveOrcaProfile().profile.id
    if (accountSession && current === profileId) {
      return accountSession
    }
    const previousSession = accountSession
    disposeAccountProxySession?.()
    disposeAccountProxySession = undefined
    generation++
    profileId = current
    keysPaused = false
    identity = undefined
    lastConfirmedIdentity = undefined
    linkVerifiedIdentity = undefined
    expired = false
    checking = undefined
    closeWebWindows()
    const suffix = createHash('sha256').update(current).digest('hex').slice(0, 32)
    accountSession = session.fromPartition(`${PARTITION}-${suffix}`)
    configureAxodendronSession(accountSession)
    const proxyRegistration = registerAccountProxySession(accountSession)
    disposeAccountProxySession = proxyRegistration.dispose
    void proxyRegistration.ready.catch(() => undefined)
    if (previousSession) {
      publishStatus({ kind: 'unavailable' })
      onIdentityInvalidated?.()
    }
    return accountSession
  }

  const request = createAxodendronAccountRequest(activePartition, () => generation)

  function status(reportUnavailable = false): Promise<AxodendronAccountStatus> {
    const partition = activePartition()
    if (linking.has(partition)) {
      return Promise.resolve({ kind: 'unavailable' })
    }
    if (!checking || reportUnavailable) {
      const pending = readStatus(partition, reportUnavailable).finally(() => {
        if (checking === pending) {
          checking = undefined
        }
      })
      checking = pending
    }
    return checking
  }

  async function readIdentity(partition: Session, signal?: AbortSignal) {
    const response = await request('/api/auth/me', partition, signal)
    const parsed = response.status === 200 ? IdentitySchema.safeParse(response.body) : null
    return {
      status: response.status,
      identity: parsed?.success ? parsed.data.user : undefined,
      ...(response.proxyAuthenticationFailed ? { proxyAuthenticationFailed: true as const } : {})
    }
  }

  async function readStatus(
    partition: Session,
    reportUnavailable = false
  ): Promise<AxodendronAccountStatus> {
    if (clearing.has(partition)) {
      return { kind: 'unavailable' }
    }
    // The existing session stays usable while Chrome collects a candidate. Only the
    // write/verification transaction can make a read observe provisional state.
    const renewal = renewalCommits.get(partition)
    if (renewal) {
      await renewal
      return activePartition() === partition
        ? readStatus(partition, reportUnavailable)
        : { kind: 'unavailable' }
    }
    const owner = generation
    const isCurrentRead = () =>
      activePartition() === partition && generation === owner && !linking.has(partition)
    const response = await readIdentity(partition)
    if (response.proxyAuthenticationFailed) {
      if (!isCurrentRead()) {
        return { kind: 'unavailable' }
      }
      const result: AxodendronAccountStatus = { kind: 'proxy-auth-failed' }
      publishStatus(result)
      return result
    }
    // A restored Jianmu session may belong to a different W3 user. Verify before warming keys.
    const w3 = response.identity && (await readW3StatusForAccountLink())
    let subject: string | undefined
    if (w3?.state === 'failed' && w3.reason === 'proxy-auth-failed') {
      if (!isCurrentRead()) {
        return { kind: 'unavailable' }
      }
      const result: AxodendronAccountStatus = { kind: 'proxy-auth-failed' }
      publishStatus(result)
      return result
    }
    if (w3?.state === 'signed-in') {
      try {
        subject = await readW3LinkSubject(
          session.fromPartition(w3.sessionPartition),
          AbortSignal.timeout(8000)
        )
      } catch (error) {
        if (isProxyAuthenticationError(error)) {
          if (!isCurrentRead()) {
            return { kind: 'unavailable' }
          }
          const result: AxodendronAccountStatus = { kind: 'proxy-auth-failed' }
          publishStatus(result)
          return result
        }
        return { kind: 'unavailable' }
      }
    }
    if (renewalCommits.has(partition)) {
      return readStatus(partition, reportUnavailable)
    }
    if (!isCurrentRead()) {
      return { kind: 'unavailable' }
    }
    const current = response.identity
    if (current && !subject) {
      // Pause key access until W3 can confirm the user again. Keep the Jianmu session.
      publishStatus({ kind: 'unavailable' })
      if (identity && !keysPaused) {
        keysPaused = true
        generation++
        onIdentityInvalidated?.()
      }
      return { kind: 'unavailable' }
    }
    if (current && current.username !== subject) {
      if (identity) {
        markExpired(owner)
      }
      return { kind: 'unavailable' }
    }
    if (!current && response.status !== 401) {
      if (!identity || reportUnavailable) {
        publishStatus({ kind: 'unavailable' })
      }
      return { kind: 'unavailable' }
    }
    return recordIdentity(current)
  }

  function recordIdentity(
    current: Identity | undefined,
    explicitSignOut = false
  ): AxodendronAccountStatus {
    const previous = identity
    const resumeKeys = keysPaused && !!current
    keysPaused = false
    identity = current
    if (current) {
      lastConfirmedIdentity = current
    }
    if (linkVerifiedIdentity?.id !== current?.id) {
      linkVerifiedIdentity = undefined
    }
    expired = !explicitSignOut && !current && (expired || !!previous)
    const next: AxodendronAccountStatus = current
      ? { kind: 'signed-in', name: current.display_name || current.username }
      : { kind: 'signed-out', ...(expired ? { expired: true } : {}) }
    if (previous?.id !== current?.id) {
      generation++
    }
    publishStatus(next)
    if (previous?.id !== current?.id) {
      closeWebWindows()
    }
    if (previous?.id !== current?.id || resumeKeys) {
      onIdentityInvalidated?.()
    }
    return next
  }

  async function signInWithW3(
    w3Partition: Session,
    signal: AbortSignal,
    options?: {
      onStage?: () => void
      background?: AxodendronBackgroundMode
    }
  ): Promise<AxodendronLinkResult> {
    const { background, onStage } = options ?? {}
    const partition = activePartition()
    if (clearing.has(partition) || linking.has(partition) || renewalCommits.has(partition)) {
      return 'unavailable'
    }
    const owner = generation
    const current = () => !signal.aborted && activePartition() === partition && generation === owner
    if (background !== 'renewal') {
      linking.add(partition)
    }
    try {
      const before = await readIdentity(partition, signal)
      if (!current()) {
        return 'cancelled'
      }
      if (before.proxyAuthenticationFailed) {
        return 'proxy-auth-failed'
      }
      if (!before.identity && before.status !== 401) {
        return 'unavailable'
      }
      const expected = await readW3LinkSubject(w3Partition, signal)
      if (!current()) {
        return 'cancelled'
      }
      if (before.identity && before.identity.username !== expected) {
        if (identity) {
          markExpired(owner)
        }
        return 'identity-unconfirmed'
      }
      if (before.identity && background !== 'renewal') {
        linking.delete(partition)
        recordIdentity(before.identity)
        return 'signed-in'
      }
      const renewing = background === 'renewal' ? (before.identity ?? lastConfirmedIdentity) : null
      if (!expected || (background === 'renewal' && renewing?.username !== expected)) {
        return 'identity-unconfirmed'
      }
      const installAndConfirm = async (
        candidate: AxodendronLoginCandidate,
        subject: string,
        attemptSignal: AbortSignal
      ) => {
        const installed = await installAxodendronBridge({
          partition,
          w3Partition,
          candidate,
          subject,
          signal: attemptSignal,
          isCurrent: current,
          background: !!background,
          renewing,
          readIdentity: (readSignal) => readIdentity(partition, readSignal)
        })
        if (installed === 'signed-in') {
          linkVerifiedIdentity = { id: candidate.identity.id, subject }
          recordIdentity(candidate.identity)
        }
        return installed
      }
      onStage?.()
      if (background) {
        const chrome = await collectAxodendronCandidate(expected, signal)
        if (!current()) {
          return 'cancelled'
        }
        if (chrome.kind !== 'verified') {
          return chrome.kind
        }
        const installed = installAndConfirm(chrome.candidate, expected, signal)
        if (background !== 'renewal') {
          return await installed
        }
        const commit = installed.finally(() => renewalCommits.delete(partition))
        renewalCommits.set(partition, commit)
        return await commit
      }
      const attempt = await runAxodendronW3Login({
        w3Partition,
        signal,
        readIdentity: async (temporary, readSignal) => {
          const result = await readIdentity(temporary, readSignal)
          return result.proxyAuthenticationFailed
            ? { proxyAuthenticationFailed: true }
            : result.identity
        }
      })
      if (!current()) {
        return 'cancelled'
      }
      if (attempt.kind !== 'verified') {
        return attempt.kind
      }
      if (attempt.identity.username !== expected) {
        return 'identity-unconfirmed'
      }
      return await installAndConfirm(attempt, expected, signal)
    } catch (error) {
      return signal.aborted
        ? 'cancelled'
        : isProxyAuthenticationError(error)
          ? 'proxy-auth-failed'
          : 'unavailable'
    } finally {
      linking.delete(partition)
    }
  }

  async function hasConfirmedIdentityConflict(w3Partition: Session): Promise<boolean | null> {
    const partition = activePartition()
    return hasConfirmedAxodendronIdentityConflict({
      partition,
      w3Partition,
      identity,
      linkVerifiedIdentity,
      blocked: linking.has(partition) || clearing.has(partition),
      generation,
      getActivePartition: activePartition,
      getGeneration: () => generation
    })
  }

  async function openWeb(): Promise<AxodendronOpenWebResult> {
    const partition = activePartition()
    const current = await status()
    if (
      activePartition() !== partition ||
      clearing.has(partition) ||
      current.kind === 'signed-out'
    ) {
      return { ok: false, reason: 'not-signed-in' }
    }
    if (current.kind !== 'signed-in' || !identity) {
      return { ok: false, reason: 'open-failed' }
    }
    const shortcut = createAxodendronWindow(
      partition,
      '建木',
      (url) => URL.canParse(url) && isAxodendronUrl(new URL(url))
    )
    webWindows.add(shortcut)
    shortcut.once('closed', () => webWindows.delete(shortcut))
    try {
      await applyProxySettingsToSession(partition, readNetworkProxySettings() ?? {})
      await shortcut.loadURL(`${BASE}/`)
      return { ok: true }
    } catch {
      if (!shortcut.isDestroyed()) {
        shortcut.destroy()
      }
      return { ok: false, reason: 'open-failed' }
    }
  }

  async function signOut(): Promise<AxodendronAccountStatus> {
    const partition = activePartition()
    if (linking.has(partition) || clearing.has(partition) || renewalCommits.has(partition)) {
      return { kind: 'unavailable' }
    }
    clearing.add(partition)
    const owner = ++generation
    checking = undefined
    closeWebWindows()
    try {
      await partition.clearStorageData()
      await partition.clearCache()
      if (activePartition() !== partition || generation !== owner) {
        return { kind: 'unavailable' }
      }
      lastConfirmedIdentity = undefined
      return recordIdentity(undefined, true)
    } finally {
      clearing.delete(partition)
    }
  }

  return {
    status,
    snapshot,
    markUnconfirmed: () => publishStatus({ kind: 'unavailable' }),
    markExpired,
    signInWithW3,
    hasConfirmedIdentityConflict,
    signOut,
    openWeb,
    request,
    generation: () => {
      activePartition()
      return generation
    }
  }
}
