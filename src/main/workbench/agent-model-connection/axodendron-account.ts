import { session, type BrowserWindow, type Session } from 'electron'
import { createHash } from 'node:crypto'
import { ensureActiveOrcaProfile } from '../../orca-profiles/profile-index-store'
import { showWindowWithoutStealingFocus } from '../../window/activation/foreground-activation-policy'
import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  AXODENDRON_BASE as BASE,
  configureAxodendronSession,
  createAxodendronWindow,
  isAxodendronSignInNavigation,
  isAxodendronUrl
} from './axodendron-login-window'
import { confirmAxodendronInManualWindow } from './axodendron-manual-link'
import { hasConfirmedAxodendronIdentityConflict } from './axodendron-account-identity'
import { createAxodendronAccountRequest } from './axodendron-account-request'
import { readW3LinkSubject } from '../../w3-account/w3-account-link-subject'
import { collectAxodendronCandidate, installAxodendronBridge } from './axodendron-account-bridge'
import { runAxodendronLoginFlow, type AxodendronLinkStage } from './axodendron-login-flow'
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
  let window: BrowserWindow | undefined
  let generation = 0
  let identity: Identity | undefined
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
    generation++
    profileId = current
    identity = undefined
    lastConfirmedIdentity = undefined
    linkVerifiedIdentity = undefined
    expired = false
    checking = undefined
    if (window && !window.isDestroyed()) {
      window.destroy()
    }
    closeWebWindows()
    const suffix = createHash('sha256').update(current).digest('hex').slice(0, 32)
    accountSession = session.fromPartition(`${PARTITION}-${suffix}`)
    configureAxodendronSession(accountSession)
    if (previousSession) {
      publishStatus({ kind: 'unavailable' })
      onIdentityInvalidated?.()
    }
    return accountSession
  }

  const request = createAxodendronAccountRequest(activePartition)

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
    return { status: response.status, identity: parsed?.success ? parsed.data.user : undefined }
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
    const response = await readIdentity(partition)
    if (renewalCommits.has(partition)) {
      return readStatus(partition, reportUnavailable)
    }
    if (activePartition() !== partition || generation !== owner || linking.has(partition)) {
      return { kind: 'unavailable' }
    }
    const current = response.identity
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
      onIdentityInvalidated?.()
    }
    return next
  }

  async function signInWithW3(
    w3Partition: Session,
    signal: AbortSignal,
    options?: {
      onStage?: (stage: AxodendronLinkStage) => void
      background?: AxodendronBackgroundMode
    }
  ): Promise<AxodendronLinkResult> {
    const { background, onStage } = options ?? {}
    const partition = activePartition()
    if (
      clearing.has(partition) ||
      linking.has(partition) ||
      renewalCommits.has(partition) ||
      window
    ) {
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
      if (before.identity && background !== 'renewal') {
        linking.delete(partition)
        recordIdentity(before.identity)
        return 'signed-in'
      }
      if (!before.identity && before.status !== 401) {
        return 'unavailable'
      }
      const expected = await readW3LinkSubject(w3Partition, signal)
      if (!current()) {
        return 'cancelled'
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
      if (background) {
        onStage?.('chrome')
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
      const result = await runAxodendronLoginFlow({
        signal,
        expectedSubject: expected,
        onStage: (stage) => onStage?.(stage),
        runChrome: (attemptSignal) => collectAxodendronCandidate(expected, attemptSignal),
        runBuiltIn: async (attemptSignal) => {
          const attempt = await runAxodendronW3Login({
            signal: attemptSignal,
            readIdentity: async (temporary, readSignal) =>
              (await readIdentity(temporary, readSignal)).identity,
            confirmIdentity: async (temporary, candidate, readSignal) => {
              const [fromSSO, fromW3] = await Promise.all([
                readW3LinkSubject(temporary, readSignal),
                readW3LinkSubject(w3Partition, readSignal)
              ])
              return candidate.username === expected && fromSSO === expected && fromW3 === expected
            }
          })
          return attempt.kind === 'verified'
            ? {
                kind: 'verified',
                candidate: { identity: attempt.identity, cookie: attempt.cookie }
              }
            : attempt
        },
        installAndConfirm,
        runManual: (subject, attemptSignal) =>
          confirmAxodendronInManualWindow({
            partition,
            subject,
            attemptSignal,
            openWindow: () => openLoginWindow(partition),
            isCurrent: current,
            readIdentity: async (readSignal) =>
              (await readIdentity(partition, readSignal)).identity,
            readW3Subject: (readSignal) => readW3LinkSubject(w3Partition, readSignal),
            onConfirmed: (confirmed) => {
              linkVerifiedIdentity = { id: confirmed.id, subject }
              recordIdentity(confirmed)
            }
          })
      })
      if (result === 'signed-in') {
        linking.delete(partition)
      }
      return result === 'signed-in' || result === 'rollback-failed' || current()
        ? result
        : 'cancelled'
    } catch {
      return signal.aborted ? 'cancelled' : 'unavailable'
    } finally {
      linking.delete(partition)
    }
  }

  function openLoginWindow(partition: Session): BrowserWindow {
    const login = createAxodendronWindow(partition, '建木账户', isAxodendronSignInNavigation)
    window = login
    login.once('closed', () => {
      if (window === login) {
        window = undefined
      }
    })
    return login
  }

  async function signIn(): Promise<AxodendronAccountStatus> {
    const partition = activePartition()
    if (clearing.has(partition) || linking.has(partition) || renewalCommits.has(partition)) {
      return { kind: 'unavailable' }
    }
    if (window && !window.isDestroyed()) {
      showWindowWithoutStealingFocus(window)
      return { kind: 'cancelled' }
    }
    const login = openLoginWindow(partition)
    try {
      await login.loadURL(`${BASE}/login`)
      const deadline = Date.now() + 120_000
      while (!login.isDestroyed() && Date.now() < deadline) {
        const current = await status()
        if (login.isDestroyed()) {
          break
        }
        if (current.kind === 'signed-in') {
          return current
        }
        await wait(1500)
      }
      return { kind: login.isDestroyed() ? 'cancelled' : 'unavailable' }
    } catch {
      return { kind: login.isDestroyed() ? 'cancelled' : 'unavailable' }
    } finally {
      if (!login.isDestroyed()) {
        login.close()
      }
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
      await shortcut.loadURL(`${BASE}/`)
      return { ok: true }
    } catch {
      if (!shortcut.isDestroyed()) {
        shortcut.destroy()
      }
      return { ok: false, reason: 'open-failed' }
    }
  }

  function cancelSignIn(): void {
    activePartition()
    if (window && !window.isDestroyed()) {
      window.destroy()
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
    if (window && !window.isDestroyed()) {
      window.destroy()
    }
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
    signIn,
    signInWithW3,
    hasConfirmedIdentityConflict,
    cancelSignIn,
    signOut,
    openWeb,
    request,
    generation: () => {
      activePartition()
      return generation
    }
  }
}
