import type { Session } from 'electron'
import { readFetchResponseJsonWithinLimit } from '../../../shared/network/fetch-response-body'
import { getMainHttpClient } from '../../network/http-client'
import { readNetworkProxySettings } from '../../browser/network/execution-routes/browser-network-proxy-settings-source'
import { isProxyAuthenticationError } from '../../network/electron-proxy-credentials'
import { AXODENDRON_BASE, isAxodendronUrl } from './axodendron-login-window'

type Response = { status: number; body?: unknown; proxyAuthenticationFailed?: true }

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
      const client = getMainHttpClient()
      if (!client.fetchFromSession) {
        return { status: 0 }
      }
      const response = await client.fetchFromSession(
        partition,
        url.href,
        {
          method: 'GET',
          credentials: 'include',
          redirect: 'error',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
          signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
          headers: { Accept: 'application/json' }
        },
        readNetworkProxySettings() ?? {}
      )
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined)
        return { status: response.status }
      }
      return {
        status: response.status,
        body: await readFetchResponseJsonWithinLimit(response, 2 * 1024 * 1024)
      }
    } catch (error) {
      if (isProxyAuthenticationError(error)) {
        return { status: 0, proxyAuthenticationFailed: true }
      }
      return { status: 0 }
    }
  }
}
