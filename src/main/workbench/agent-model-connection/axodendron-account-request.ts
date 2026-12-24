import type { Session } from 'electron'
import { readFetchResponseJsonWithinLimit } from '../../../shared/network/fetch-response-body'
import { AXODENDRON_BASE, isAxodendronUrl } from './axodendron-login-window'

type Response = { status: number; body?: unknown }

export function createAxodendronAccountRequest(getSession: () => Session) {
  return async function request(
    path: string,
    partition = getSession(),
    signal?: AbortSignal
  ): Promise<Response> {
    const url = new URL(`${AXODENDRON_BASE}${path}`)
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
}
