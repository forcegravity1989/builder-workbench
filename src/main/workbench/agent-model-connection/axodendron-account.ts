import { BrowserWindow, session, type Session } from 'electron'
import { createHash } from 'node:crypto'
import { ensureActiveOrcaProfile } from '../../orca-profiles/profile-index-store'
import { showWindowWithoutStealingFocus } from '../../window/activation/foreground-activation-policy'
import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { readFetchResponseJsonWithinLimit } from '../../../shared/network/fetch-response-body'
import type {
  AxodendronAccountStatus,
  AxodendronOpenWebResult
} from '../../../shared/workbench/agent-model-connection'

const BASE = 'https://ai.maas.gts.huawei.com/axodendron'
const ORIGIN = new URL(BASE).origin
const HOST = new URL(BASE).hostname
const PARTITION = 'persist:monica-axodendron-account'
const W3_SIGN_IN_ORIGINS = new Set(['https://uniportal.huawei.com', 'https://login.huawei.com'])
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

function isAxodendronUrl(target: URL): boolean {
  return (
    target.origin === ORIGIN &&
    !target.username &&
    !target.password &&
    (target.pathname === '/axodendron' || target.pathname.startsWith('/axodendron/'))
  )
}

function isSignInNavigation(url: string): boolean {
  if (!URL.canParse(url)) {
    return false
  }
  const target = new URL(url)
  return (
    target.protocol === 'https:' &&
    !target.username &&
    !target.password &&
    (isAxodendronUrl(target) || W3_SIGN_IN_ORIGINS.has(target.origin))
  )
}

function createAccountWindow(partition: Session, title: string, allows: (url: string) => boolean) {
  const accountWindow = new BrowserWindow({
    show: false,
    width: 1000,
    height: 720,
    title,
    webPreferences: {
      session: partition,
      nodeIntegration: false,
      sandbox: true,
      contextIsolation: true
    }
  })
  accountWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const guardNavigation = (event: Electron.Event, url: string): void => {
    if (!allows(url)) {
      event.preventDefault()
    }
  }
  accountWindow.webContents.on('will-navigate', guardNavigation)
  accountWindow.webContents.on('will-redirect', guardNavigation)
  accountWindow.once('ready-to-show', () => showWindowWithoutStealingFocus(accountWindow))
  return accountWindow
}

export function createAxodendronAccount(
  onIdentityInvalidated?: () => void,
  onStatusChanged?: (status: AxodendronAccountStatus) => void
) {
  let profileId: string | undefined
  let accountSession: Session | undefined
  let window: BrowserWindow | undefined
  let generation = 0
  let identity: Identity | undefined
  let lastStatus: AxodendronAccountStatus = { kind: 'unavailable' }
  let expired = false
  let checking: Promise<AxodendronAccountStatus> | undefined
  const clearing = new Set<Session>()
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
    expired = false
    checking = undefined
    if (window && !window.isDestroyed()) {
      window.destroy()
    }
    closeWebWindows()
    const suffix = createHash('sha256').update(current).digest('hex').slice(0, 32)
    accountSession = session.fromPartition(`${PARTITION}-${suffix}`)
    // The internal gateway certificate is not trusted on every device; skip TLS
    // verification for its host only, other hosts keep default verification.
    accountSession.setCertificateVerifyProc((request, callback) => {
      callback(request.hostname === HOST ? 0 : -3)
    })
    accountSession.setPermissionRequestHandler((_contents, _permission, callback) =>
      callback(false)
    )
    accountSession.setPermissionCheckHandler(() => false)
    if (previousSession) {
      publishStatus({ kind: 'unavailable' })
      onIdentityInvalidated?.()
    }
    return accountSession
  }

  async function request(path: string, partition = activePartition()): Promise<Response> {
    const url = new URL(`${BASE}${path}`)
    if (!isAxodendronUrl(url)) {
      return { status: 0 }
    }
    try {
      const response = await partition.fetch(url.href, {
        method: 'GET',
        credentials: 'include',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(8000),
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

  async function readStatus(partition: Session): Promise<AxodendronAccountStatus> {
    if (clearing.has(partition)) {
      return { kind: 'signed-out' }
    }
    const owner = generation
    const response = await request('/api/auth/me', partition)
    if (activePartition() !== partition || generation !== owner) {
      return { kind: 'unavailable' }
    }
    const parsed = response.status === 200 ? IdentitySchema.safeParse(response.body) : null
    const current = parsed?.success ? parsed.data.user : undefined
    if (!current && response.status !== 401) {
      if (!identity) {
        publishStatus({ kind: 'unavailable' })
      }
      return { kind: 'unavailable' }
    }
    const previous = identity
    identity = current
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

  async function signIn(): Promise<AxodendronAccountStatus> {
    const partition = activePartition()
    if (clearing.has(partition)) {
      return { kind: 'unavailable' }
    }
    if (window && !window.isDestroyed()) {
      showWindowWithoutStealingFocus(window)
      return { kind: 'cancelled' }
    }
    const login = createAccountWindow(partition, '建木账户', isSignInNavigation)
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
    const shortcut = createAccountWindow(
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
    clearing.add(partition)
    generation++
    checking = undefined
    identity = undefined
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
