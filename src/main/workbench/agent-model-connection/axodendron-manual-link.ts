import { setTimeout as wait } from 'node:timers/promises'
import type { BrowserWindow, CookiesSetDetails, Session } from 'electron'
import { restoreAxodendronCookie, snapshotAxodendronCookie } from './axodendron-account-cookie'
import { AXODENDRON_BASE, bindAxodendronLoginWindowCancellation } from './axodendron-login-window'
import type { AxodendronLinkResult, AxodendronLoginIdentity } from './axodendron-w3-login'

export async function confirmAxodendronInManualWindow<T extends AxodendronLoginIdentity>({
  partition,
  subject,
  attemptSignal,
  openWindow,
  isCurrent,
  readIdentity,
  readW3Subject,
  onConfirmed
}: {
  partition: Session
  subject: string
  attemptSignal: AbortSignal
  openWindow(): BrowserWindow
  isCurrent(): boolean
  readIdentity(signal: AbortSignal): Promise<T | undefined>
  readW3Subject(signal: AbortSignal): Promise<string | undefined>
  onConfirmed(identity: T): void
}): Promise<AxodendronLinkResult> {
  let previous: CookiesSetDetails | undefined
  try {
    previous = await snapshotAxodendronCookie(partition)
  } catch {
    return 'unavailable'
  }
  const timeout = AbortSignal.timeout(120_000)
  const manualClose = new AbortController()
  const manualSignal = AbortSignal.any([attemptSignal, timeout, manualClose.signal])
  const login = openWindow()
  const disposeLogin = bindAxodendronLoginWindowCancellation(login, manualSignal, manualClose)
  let result: AxodendronLinkResult = 'unavailable'
  let confirmed = false
  try {
    await login.loadURL(`${AXODENDRON_BASE}/login`)
    while (!login.isDestroyed()) {
      manualSignal.throwIfAborted()
      if (!isCurrent()) {
        result = 'cancelled'
        break
      }
      const identity = await readIdentity(manualSignal)
      if (identity) {
        const latestW3Subject = await readW3Subject(manualSignal)
        if (!isCurrent() || latestW3Subject !== subject) {
          result = manualSignal.aborted || !isCurrent() ? 'cancelled' : 'identity-unconfirmed'
        } else if (identity.username !== subject) {
          result = 'identity-unconfirmed'
        } else {
          await partition.cookies.flushStore()
          const confirmedSubject = await readW3Subject(manualSignal)
          if (manualSignal.aborted || !isCurrent()) {
            result = 'cancelled'
          } else if (confirmedSubject !== subject) {
            result = 'identity-unconfirmed'
          } else {
            onConfirmed(identity)
            confirmed = true
            result = 'signed-in'
          }
        }
        break
      }
      await wait(1500, undefined, { signal: manualSignal })
    }
    if (!confirmed && result === 'unavailable' && login.isDestroyed()) {
      result = 'cancelled'
    }
  } catch {
    result =
      attemptSignal.aborted || manualClose.signal.aborted || !isCurrent()
        ? 'cancelled'
        : timeout.aborted
          ? 'timeout'
          : 'unavailable'
  } finally {
    disposeLogin()
    if (!confirmed) {
      try {
        await restoreAxodendronCookie(partition, previous)
        await partition.cookies.flushStore()
      } catch {
        result = 'rollback-failed'
      }
    }
  }
  return result
}
