import type { Session } from 'electron'
import type { CdpCookie } from '../browser/cookies/browser-cdp-cookie'
import {
  cdpCookieScopeKey,
  cookieScopeKey,
  identityFromCdpCookie,
  openCookieClearStore
} from '../browser/cookies/browser-cookie-clear-store'
import { withCookieMutationLock } from '../browser/cookies/mutation/cookie-mutation-lock'
import type { W3CookieSetDetails } from './w3-session-bridge'

function unpartitionedByScope(cookies: CdpCookie[]): Map<string, CdpCookie> {
  const slots = new Map<string, CdpCookie>()
  for (const cookie of cookies) {
    const scope = cdpCookieScopeKey(cookie)
    if (scope && !cookie.partitionKey && !cookie.partitionKeyOpaque) {
      slots.set(scope, cookie)
    }
  }
  return slots
}

export function trackLinkedW3CookieWrites(owner: Session) {
  let original: Map<string, CdpCookie> | undefined
  const written = new Map<string, W3CookieSetDetails>()

  async function write(details: W3CookieSetDetails): Promise<void> {
    await withCookieMutationLock(owner, async () => {
      if (!original) {
        const store = openCookieClearStore(owner)
        try {
          original = unpartitionedByScope(await store.readAllCdpCookies())
        } finally {
          store.dispose()
        }
      }
      const scope = cookieScopeKey(
        details.name,
        details.domain ?? new URL(details.url).hostname,
        details.path,
        !details.domain
      )
      if (scope) {
        await owner.cookies.set(details)
        written.set(scope, details)
      }
    })
  }

  async function rollback(): Promise<void> {
    if (written.size === 0) {
      return
    }
    await withCookieMutationLock(owner, async () => {
      const store = openCookieClearStore(owner)
      try {
        const live = unpartitionedByScope(await store.readAllCdpCookies())
        for (const [scope, detail] of written) {
          const current = live.get(scope)
          if (!current?.domain || !current.path || current.value !== detail.value) {
            continue
          }
          const before = original?.get(scope)
          await (before
            ? store.restoreClearIdentities([identityFromCdpCookie(detail.url, before)])
            : store.deleteCdpCookie?.({
                name: current.name,
                domain: current.domain,
                path: current.path
              }))
        }
        await owner.cookies.flushStore()
      } finally {
        store.dispose()
      }
    })
  }

  return { write, rollback }
}
