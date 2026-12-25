import type { Session } from 'electron'
import { readFetchResponseJsonWithinLimit } from '../../../shared/network/fetch-response-body'
import { AXODENDRON_BASE, isAxodendronUrl } from './axodendron-login-window'

const AXODENDRON_REQUEST_TIMEOUT_MS = 8000

type Response = { status: number; body?: unknown; error?: string; timedOut?: boolean }

function formatNetworkErrorDetail(error: unknown): string | undefined {
  if (!(error instanceof Error)) {
    return undefined
  }
  const message = error.message.trim()
  return message ? message.slice(0, 120) : undefined
}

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
    const timeout = AbortSignal.timeout(AXODENDRON_REQUEST_TIMEOUT_MS)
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
    } catch (error) {
      if (timeout.aborted && !signal?.aborted) {
        return { status: 0, timedOut: true }
      }
      const detail = formatNetworkErrorDetail(error)
      return detail ? { status: 0, error: detail } : { status: 0 }
    }
  }
}
