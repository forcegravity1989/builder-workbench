import type { Session } from 'electron'
import { readFetchResponseJsonWithinLimit } from '../../../shared/network/fetch-response-body'
import { getMainHttpClient } from '../../network/http-client'
import { readNetworkProxySettings } from '../../browser/network/execution-routes/browser-network-proxy-settings-source'
import { isProxyAuthenticationError } from '../../network/electron-proxy-credentials'
import { AXODENDRON_BASE, isAxodendronUrl } from './axodendron-login-window'

export const AXODENDRON_REQUEST_TIMEOUT_MS = 30_000
export const AXODENDRON_BYOK_REQUEST_TIMEOUT_MS = 90_000

const BYOK_LISTING_PATH = '/api/workspace/byok'
const CHROMIUM_NET_ERROR_RE = /\bnet::ERR_[A-Z0-9_]+\b/u
const SAFE_SYSTEM_ERROR_CODE_RE =
  /\b(?:ECONNREFUSED|ECONNRESET|ECONNABORTED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENETDOWN|ENETRESET|EACCES|EPIPE|ESOCKETTIMEDOUT|EPROTO|ERR_[A-Z0-9_]+)\b/u

export type AxodendronAccountResponse = {
  status: number
  body?: unknown
  error?: string
  timedOut?: boolean
  proxyAuthenticationFailed?: true
}

type InflightByokFetch = {
  generation: number
  promise: Promise<AxodendronAccountResponse>
  controller: AbortController
  waiters: number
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

function requestTimeoutForPath(path: string): number {
  return path === BYOK_LISTING_PATH || path.startsWith(`${BYOK_LISTING_PATH}/`)
    ? AXODENDRON_BYOK_REQUEST_TIMEOUT_MS
    : AXODENDRON_REQUEST_TIMEOUT_MS
}

async function executeRequest(
  partition: Session,
  href: string,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<AxodendronAccountResponse> {
  if (signal?.aborted) {
    return { status: 0 }
  }
  const timeout = AbortSignal.timeout(timeoutMs)
  let response: globalThis.Response
  try {
    const client = getMainHttpClient()
    if (!client.fetchFromSession) {
      return { status: 0 }
    }
    response = await client.fetchFromSession(
      partition,
      href,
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

export function createAxodendronAccountRequest(
  getSession: () => Session,
  getGeneration: () => number
) {
  const inflightListings = new WeakMap<Session, InflightByokFetch>()

  return async function request(
    path: string,
    partition = getSession(),
    signal?: AbortSignal
  ): Promise<AxodendronAccountResponse> {
    if (signal?.aborted) {
      return { status: 0 }
    }
    const url = new URL(`${AXODENDRON_BASE}${path}`)
    if (!isAxodendronUrl(url)) {
      return { status: 0 }
    }
    const timeoutMs = requestTimeoutForPath(path)
    if (path !== BYOK_LISTING_PATH) {
      return executeRequest(partition, url.href, timeoutMs, signal)
    }

    // Switching accounts can reuse the same Electron partition while an old fetch settles.
    const generation = getGeneration()
    let entry = inflightListings.get(partition)
    if (entry?.generation !== generation) {
      const controller = new AbortController()
      const created: InflightByokFetch = {
        generation,
        controller,
        waiters: 0,
        promise: Promise.resolve({ status: 0 })
      }
      created.promise = executeRequest(partition, url.href, timeoutMs, controller.signal).finally(
        () => {
          if (inflightListings.get(partition) === created) {
            inflightListings.delete(partition)
          }
        }
      )
      inflightListings.set(partition, created)
      entry = created
    }

    const current = entry
    current.waiters += 1
    if (!signal) {
      return current.promise.finally(() => {
        current.waiters = Math.max(0, current.waiters - 1)
      })
    }

    return new Promise<AxodendronAccountResponse>((resolve) => {
      let settled = false
      const onAbort = (): void => {
        if (settled) {
          return
        }
        settled = true
        current.waiters = Math.max(0, current.waiters - 1)
        if (current.waiters === 0) {
          if (inflightListings.get(partition) === current) {
            inflightListings.delete(partition)
          }
          current.controller.abort()
        }
        resolve({ status: 0 })
      }
      signal.addEventListener('abort', onAbort, { once: true })
      void current.promise.then((result) => {
        if (settled) {
          return
        }
        settled = true
        current.waiters = Math.max(0, current.waiters - 1)
        signal.removeEventListener('abort', onAbort)
        resolve(result)
      })
    })
  }
}
