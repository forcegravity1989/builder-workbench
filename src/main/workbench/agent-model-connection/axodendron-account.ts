import type { BrowserWindow } from 'electron'
import { session, type Session } from 'electron'
import { createHash } from 'node:crypto'
import { ensureActiveOrcaProfile } from '../../orca-profiles/profile-index-store'
import { showWindowWithoutStealingFocus } from '../../window/activation/foreground-activation-policy'
import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { readFetchResponseJsonWithinLimit } from '../../../shared/network/fetch-response-body'
import {
  AXODENDRON_BASE as BASE,
  configureAxodendronSession,
  createAxodendronWindow,
  isAxodendronSignInNavigation,
  isAxodendronUrl
} from './axodendron-login-window'
import { readW3LinkSubject } from '../../w3-account/w3-account-link-subject'
import {
  removeLinkedJianmuSession,
  runAxodendronW3Login,
  type AxodendronLinkResult
} from './axodendron-w3-login'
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
type Response = { status: number; body?: unknown }

export function createAxodendronAccount(
  onIdentityInvalidated?: () => void,
  onStatusChanged?: (status: AxodendronAccountStatus) => void
) {
  let profileId: string | undefined
  let accountSession: Session | undefined
  let window: BrowserWindow | undefined
  let generation = 0
  let identity: Identity | undefined
  let linkVerifiedIdentity: { id: string; subject: string } | undefined
  let lastStatus: AxodendronAccountStatus = { kind: 'unavailable' }
  let expired = false
  let checking: Promise<AxodendronAccountStatus> | undefined
  const clearing = new Set<Session>()
  const linking = new Set<Session>()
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

  async function request(
    path: string,
    partition = activePartition(),
    signal?: AbortSignal
  ): Promise<Response> {
    const url = new URL(`${BASE}${path}`)
    if (!isAxodendronUrl(url)) {
      return { status: 0 }
    }
    const timeout = AbortSignal.timeout(8000)
    try {
      const response = await partition.fetch(url.href, {
        method: 'GET',
        credentials: 'include',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
        headers: { Accept: 'application/json' }
      })
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined)
        return { status: response.status }
      }
      return {
        status: response.status,
        body: await readFetchResponseJsonWithinLimit(response, 2 * 1024 * 1024)
      }
    } catch {
      return { status: 0 }
    }
  }

  function status(): Promise<AxodendronAccountStatus> {
    const partition = activePartition()
    if (linking.has(partition)) {
      return Promise.resolve({ kind: 'unavailable' })
    }
    if (!checking) {
      const pending = readStatus(partition).finally(() => {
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

  async function readStatus(partition: Session): Promise<AxodendronAccountStatus> {
    if (clearing.has(partition)) {
      return { kind: 'signed-out' }
    }
    const owner = generation
    const response = await readIdentity(partition)
    if (activePartition() !== partition || generation !== owner || linking.has(partition)) {
      return { kind: 'unavailable' }
    }
    const current = response.identity
    if (!current && response.status !== 401) {
      if (!identity) {
        publishStatus({ kind: 'unavailable' })
      }
      return { kind: 'unavailable' }
    }
    return recordIdentity(current)
  }

  function recordIdentity(current: Identity | undefined): AxodendronAccountStatus {
    const previous = identity
    identity = current
    if (linkVerifiedIdentity?.id !== current?.id) {
      linkVerifiedIdentity = undefined
    }
    expired = !current && (expired || !!previous)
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
    signal: AbortSignal
  ): Promise<AxodendronLinkResult> {
    const partition = activePartition()
    if (clearing.has(partition) || linking.has(partition) || window) {
      return 'unavailable'
    }
    const owner = generation
    const current = () => !signal.aborted && activePartition() === partition && generation === owner
    linking.add(partition)
    let installing = false
    let confirmed = false
    try {
      const before = await readIdentity(partition, signal)
      if (!current()) {
        return 'cancelled'
      }
      if (before.identity) {
        linking.delete(partition)
        recordIdentity(before.identity)
        return 'signed-in'
      }
      if (before.status !== 401) {
        return 'unavailable'
      }
      const expected = await readW3LinkSubject(w3Partition, signal)
      if (!current()) {
        return 'cancelled'
      }
      if (!expected) {
        return 'identity-unconfirmed'
      }
      const attempt = await runAxodendronW3Login({
        signal,
        readIdentity: async (temporary, attemptSignal) =>
          (await readIdentity(temporary, attemptSignal)).identity,
        confirmIdentity: async (temporary, candidate, attemptSignal) => {
          const [fromSSO, fromW3] = await Promise.all([
            readW3LinkSubject(temporary, attemptSignal),
            readW3LinkSubject(w3Partition, attemptSignal)
          ])
          return candidate.username === expected && fromSSO === expected && fromW3 === expected
        }
      })
      if (!current()) {
        return 'cancelled'
      }
      if (attempt.kind !== 'verified') {
        return attempt.kind
      }
      installing = true
      await partition.cookies.set(attempt.cookie)
      const after = await readIdentity(partition, signal)
      if (!current()) {
        return 'cancelled'
      }
      if (after.identity?.id !== attempt.identity.id || after.identity?.username !== expected) {
        return 'identity-unconfirmed'
      }
      await partition.cookies.flushStore()
      if (!current()) {
        return 'cancelled'
      }
      linkVerifiedIdentity = { id: after.identity.id, subject: expected }
      confirmed = true
      linking.delete(partition)
      recordIdentity(after.identity)
      return 'signed-in'
    } catch {
      return signal.aborted ? 'cancelled' : 'unavailable'
    } finally {
      try {
        if (installing && !confirmed) {
          await removeLinkedJianmuSession(partition).catch(() => partition.clearStorageData())
          await partition.cookies.flushStore()
        }
      } finally {
        linking.delete(partition)
      }
    }
  }

  async function signIn(): Promise<AxodendronAccountStatus> {
    const partition = activePartition()
    if (clearing.has(partition) || linking.has(partition)) {
      return { kind: 'unavailable' }
    }
    if (window && !window.isDestroyed()) {
      showWindowWithoutStealingFocus(window)
      return { kind: 'cancelled' }
    }
    const login = createAxodendronWindow(partition, '建木账户', isAxodendronSignInNavigation)
    window = login
    login.once('closed', () => {
      if (window === login) {
        window = undefined
      }
    })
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

  async function hasConfirmedIdentityConflict(w3Partition: Session): Promise<boolean> {
    const partition = activePartition()
    const current = identity
    if (!current || linking.has(partition) || clearing.has(partition)) {
      return false
    }
    const owner = generation
    const signal = AbortSignal.timeout(8000)
    const [w3, jianmu] = await Promise.all([
      readW3LinkSubject(w3Partition, signal),
      linkVerifiedIdentity?.id === current.id
        ? linkVerifiedIdentity.subject
        : readW3LinkSubject(partition, signal)
    ])
    return (
      activePartition() === partition &&
      generation === owner &&
      !!w3 &&
      jianmu === current.username &&
      w3 !== jianmu
    )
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
    if (linking.has(partition)) {
      return { kind: 'unavailable' }
    }
    clearing.add(partition)
    generation++
    checking = undefined
    identity = undefined
    linkVerifiedIdentity = undefined
    expired = false
    publishStatus({ kind: 'signed-out' })
    onIdentityInvalidated?.()
    if (window && !window.isDestroyed()) {
      window.destroy()
    }
    closeWebWindows()
    try {
      await partition.clearStorageData()
      await partition.clearCache()
      return { kind: 'signed-out' }
    } finally {
      clearing.delete(partition)
    }
  }

  return {
    status,
    snapshot,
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
