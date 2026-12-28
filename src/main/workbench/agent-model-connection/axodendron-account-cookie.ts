import type { CookiesSetDetails, Session } from 'electron'
import { AXODENDRON_HOST } from './axodendron-login-window'
import { AXODENDRON_COOKIE_NAME, AXODENDRON_COOKIE_URL } from './axodendron-constants'
import { removeLinkedAxodendronSession } from './axodendron-w3-login'

export async function snapshotAxodendronCookie(
  partition: Session
): Promise<CookiesSetDetails | undefined> {
  const candidates = await partition.cookies.get({
    url: AXODENDRON_COOKIE_URL,
    name: AXODENDRON_COOKIE_NAME
  })
  const matches = candidates.filter(
    (candidate) =>
      candidate.hostOnly && candidate.domain === AXODENDRON_HOST && candidate.path === '/axodendron'
  )
  if (matches.length > 1) {
    throw new Error('multiple exact Axodendron session cookies')
  }
  const [cookie] = matches
  if (!cookie) {
    return undefined
  }
  if (!cookie.session && !Number.isFinite(cookie.expirationDate)) {
    throw new Error('Axodendron session cookie expiry is unavailable')
  }
  return {
    url: AXODENDRON_COOKIE_URL,
    name: AXODENDRON_COOKIE_NAME,
    value: cookie.value,
    path: cookie.path,
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    sameSite: cookie.sameSite,
    ...(cookie.session ? {} : { expirationDate: cookie.expirationDate })
  }
}

export async function restoreAxodendronCookie(
  partition: Session,
  previous: CookiesSetDetails | undefined
): Promise<void> {
  await removeLinkedAxodendronSession(partition)
  if (previous) {
    await partition.cookies.set(previous)
  }
}
