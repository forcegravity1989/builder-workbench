import type { Session } from 'electron'
import { readFetchResponseJsonWithinLimit } from '../../../shared/network/fetch-response-body'
import { getMainHttpClient } from '../../network/http-client'
import { readNetworkProxySettings } from '../../browser/network/execution-routes/browser-network-proxy-settings-source'
import { isProxyAuthenticationError } from '../../network/electron-proxy-credentials'
import { AXODENDRON_BASE, isAxodendronUrl } from './axodendron-login-window'

const AXODENDRON_REQUEST_TIMEOUT_MS = 8000
const CHROMIUM_NET_ERROR_RE = /\bnet::ERR_[A-Z0-9_]+\b/
const SAFE_SYSTEM_ERROR_CODE_RE =
  /\b(?:ECONNREFUSED|ECONNRESET|ECONNABORTED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENETDOWN|EPIPE|ESOCKETTIMEDOUT|EPROTO|ERR_[A-Z0-9_]+)\b/

type Response = {
  status: number
  body?: unknown
  error?: string
  timedOut?: boolean
  proxyAuthenticationFailed?: true
}

function readErrorCode(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || !('code' in value)) {
    return undefined
  }
  const candidate = value.code
  if (typeof candidate === 'string') {
    const match = SAFE_SYSTEM_ERROR_CODE_RE.exec(candidate)
    if (match?.[0] === candidate) {
      return candidate
    }
  }
  return undefined
}

function readErrorCause(error: Error): unknown {
  return 'cause' in error ? error.cause : undefined
}

function formatNetworkErrorDetail(error: unknown): string | undefined {
  if (!(error instanceof Error)) {
    return undefined
  }
  const netMatch = CHROMIUM_NET_ERROR_RE.exec(error.message)
  if (netMatch) {
    return netMatch[0]
  }
  const cause = readErrorCause(error)
  const directCode = readErrorCode(error) ?? readErrorCode(cause)
  if (directCode) {
    return directCode
  }
  if (cause instanceof Error) {
    const causeNetMatch = CHROMIUM_NET_ERROR_RE.exec(cause.message)
    if (causeNetMatch) {
      return causeNetMatch[0]
    }
    const causeCodeMatch = SAFE_SYSTEM_ERROR_CODE_RE.exec(cause.message)
    if (causeCodeMatch) {
      return causeCodeMatch[0]
    }
  }
  const msgCodeMatch = SAFE_SYSTEM_ERROR_CODE_RE.exec(error.message)
  return msgCodeMatch ? msgCodeMatch[0] : undefined
}

export function createAxodendronAccountRequest(getSession: () => Session) {
  return async function request(
    path: string,
    partition = getSession(),
    signal?: AbortSignal
  ): Promise<Response> {
    if (signal?.aborted) {
      return { status: 0 }
    }
    const url = new URL(`${AXODENDRON_BASE}${path}`)
    if (!isAxodendronUrl(url)) {
      return { status: 0 }
    }
    const timeout = AbortSignal.timeout(AXODENDRON_REQUEST_TIMEOUT_MS)
    let response: globalThis.Response
    try {
      const client = getMainHttpClient()
      if (!client.fetchFromSession) {
        return { status: 0 }
      }
      response = await client.fetchFromSession(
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
    } catch (error) {
      if (isProxyAuthenticationError(error)) {
        return { status: 0, proxyAuthenticationFailed: true }
      }
      if (signal?.aborted) {
        return { status: 0 }
      }
      if (timeout.aborted) {
        return { status: 0, timedOut: true }
      }
      const detail = formatNetworkErrorDetail(error)
      return detail ? { status: 0, error: detail } : { status: 0 }
    }
    if (signal?.aborted) {
      await response.body?.cancel().catch(() => undefined)
      return { status: 0 }
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      return { status: response.status }
    }
    try {
      return {
        status: response.status,
        body: await readFetchResponseJsonWithinLimit(response, 2 * 1024 * 1024)
      }
    } catch (error) {
      if (isProxyAuthenticationError(error)) {
        return { status: 0, proxyAuthenticationFailed: true }
      }
      if (signal?.aborted) {
        return { status: 0 }
      }
      if (timeout.aborted) {
        return { status: 0, timedOut: true }
      }
      return { status: response.status }
    }
  }
}
