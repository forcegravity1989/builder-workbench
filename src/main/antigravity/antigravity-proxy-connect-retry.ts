// Bounded exponential backoff retry for HTTP/HTTPS CONNECT 407 proxy responses.
// Shared by AntigravityGzipRelay's upstream agent and the local CONNECT retry proxy
// serving agy.exe's OAuth2 token refresh and auxiliary Google API traffic.

import { request as httpRequest, type OutgoingHttpHeaders } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import type { Duplex } from 'node:stream'
import { redactProxyUrl } from '../../shared/network/network-proxy'

export type ProxyConnectRetryPolicy = {
  maxRetries: number
  initialDelayMs: number
  maxDelayMs: number
  backoffFactor: number
  connectTimeoutMs: number
}

export type ProxyConnectRetryEvent = {
  target: string
  proxy: string
  attempt: number
  maxAttempts: number
  delayMs: number
  statusCode: 407
}

export const DEFAULT_PROXY_CONNECT_RETRY_POLICY: Readonly<ProxyConnectRetryPolicy> = {
  maxRetries: 4,
  initialDelayMs: 1_000,
  maxDelayMs: 8_000,
  backoffFactor: 2,
  connectTimeoutMs: 15_000
}

export class ProxyConnectStatusError extends Error {
  readonly statusCode: number
  readonly statusMessage: string
  readonly attempts: number

  constructor(statusCode: number, statusMessage: string, attempts: number, message?: string) {
    super(message ?? `Proxy CONNECT rejected with status ${statusCode}`)
    this.name = 'ProxyConnectStatusError'
    this.statusCode = statusCode
    this.statusMessage = statusMessage
    this.attempts = attempts
  }
}

export class ProxyConnect407Error extends ProxyConnectStatusError {
  constructor(attempts: number) {
    const retries = Math.max(0, attempts - 1)
    super(
      407,
      'Proxy Authentication Required',
      attempts,
      retries > 0
        ? `Proxy CONNECT rejected with status 407 after ${retries} retries (Proxy Authentication Required)`
        : 'Proxy CONNECT rejected with status 407 (Proxy Authentication Required)'
    )
    this.name = 'ProxyConnect407Error'
  }
}

export class ProxyConnectAbortedError extends Error {
  constructor(message = 'Proxy CONNECT aborted') {
    super(message)
    this.name = 'ProxyConnectAbortedError'
  }
}

export function unbracketHost(host: string): string {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
}

export function formatAuthority(host: string, port: number): string {
  const formatted = isIP(host) === 6 ? `[${host}]` : host
  return `${formatted}:${port}`
}

function decodeCredential(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function proxyAuthorizationHeader(proxyUrl: URL): string | null {
  if (!proxyUrl.username && !proxyUrl.password) {
    return null
  }
  const credentials = `${decodeCredential(proxyUrl.username)}:${decodeCredential(proxyUrl.password)}`
  return `Basic ${Buffer.from(credentials).toString('base64')}`
}

function resolvePolicy(overrides?: Partial<ProxyConnectRetryPolicy>): ProxyConnectRetryPolicy {
  return {
    maxRetries: Math.max(
      0,
      Math.trunc(overrides?.maxRetries ?? DEFAULT_PROXY_CONNECT_RETRY_POLICY.maxRetries)
    ),
    initialDelayMs: Math.max(
      0,
      overrides?.initialDelayMs ?? DEFAULT_PROXY_CONNECT_RETRY_POLICY.initialDelayMs
    ),
    maxDelayMs: Math.max(0, overrides?.maxDelayMs ?? DEFAULT_PROXY_CONNECT_RETRY_POLICY.maxDelayMs),
    backoffFactor: Math.max(
      1,
      overrides?.backoffFactor ?? DEFAULT_PROXY_CONNECT_RETRY_POLICY.backoffFactor
    ),
    connectTimeoutMs: Math.max(
      1,
      overrides?.connectTimeoutMs ?? DEFAULT_PROXY_CONNECT_RETRY_POLICY.connectTimeoutMs
    )
  }
}

function computeBackoffDelayMs(attempt: number, policy: ProxyConnectRetryPolicy): number {
  const raw = policy.initialDelayMs * policy.backoffFactor ** Math.max(0, attempt - 1)
  return Math.min(policy.maxDelayMs, Math.round(raw))
}

function waitWithAbort(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new ProxyConnectAbortedError())
  }
  if (delayMs <= 0) {
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new ProxyConnectAbortedError())
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, delayMs)
    timer.unref?.()
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

type SingleConnectAttemptResult =
  | { ok: true; socket: Duplex; head: Buffer }
  | { ok: false; statusCode: number; statusMessage: string }

function attemptSingleProxyConnect(input: {
  proxyUrl: URL
  authority: string
  ca?: string[]
  connectTimeoutMs: number
  signal?: AbortSignal
}): Promise<SingleConnectAttemptResult> {
  const { proxyUrl, authority, ca, connectTimeoutMs, signal } = input
  if (signal?.aborted) {
    return Promise.reject(new ProxyConnectAbortedError())
  }

  return new Promise((resolve, reject) => {
    const proxyHost = unbracketHost(proxyUrl.hostname)
    const proxyPort = proxyUrl.port
      ? Number(proxyUrl.port)
      : proxyUrl.protocol === 'https:'
        ? 443
        : 80
    const headers: OutgoingHttpHeaders = { Host: authority }
    const auth = proxyAuthorizationHeader(proxyUrl)
    if (auth) {
      headers['Proxy-Authorization'] = auth
    }
    const connectOpts = {
      host: proxyHost,
      port: proxyPort,
      method: 'CONNECT',
      path: authority,
      headers,
      agent: false
    }
    const proxyReq =
      proxyUrl.protocol === 'https:'
        ? httpsRequest({
            ...connectOpts,
            servername: isIP(proxyHost) ? '' : proxyHost,
            ...(ca ? { ca } : {})
          })
        : httpRequest(connectOpts)

    let settled = false
    const cleanup = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }

    const fail = (error: Error, socket?: Duplex): void => {
      if (settled) {
        socket?.destroy()
        return
      }
      settled = true
      cleanup()
      socket?.destroy()
      proxyReq.destroy()
      reject(error)
    }

    const onAbort = (): void => {
      fail(new ProxyConnectAbortedError())
    }

    const timer = setTimeout(() => {
      fail(new Error(`Proxy CONNECT timed out after ${connectTimeoutMs}ms`))
    }, connectTimeoutMs)
    timer.unref?.()
    signal?.addEventListener('abort', onAbort, { once: true })

    proxyReq.once('connect', (response, socket, head) => {
      if (settled) {
        socket.destroy()
        return
      }
      if (signal?.aborted) {
        fail(new ProxyConnectAbortedError(), socket)
        return
      }
      const statusCode = response.statusCode ?? 0
      if (statusCode !== 200) {
        settled = true
        cleanup()
        socket.destroy()
        proxyReq.destroy()
        resolve({
          ok: false,
          statusCode,
          statusMessage: response.statusMessage || 'Proxy Error'
        })
        return
      }
      settled = true
      cleanup()
      socket.setTimeout(0)
      resolve({ ok: true, socket, head })
    })

    proxyReq.on('error', (error) => fail(error))
    proxyReq.end()
  })
}

export async function openProxyConnectTunnelWithRetry(input: {
  proxyUrl: URL
  targetHost: string
  targetPort: number
  ca?: string[]
  signal?: AbortSignal
  policy?: Partial<ProxyConnectRetryPolicy>
  onRetry?: (event: ProxyConnectRetryEvent) => void
  logger?: (message: string) => void
}): Promise<{ socket: Duplex; head: Buffer; attempts: number }> {
  const policy = resolvePolicy(input.policy)
  const authority = formatAuthority(unbracketHost(input.targetHost), input.targetPort)
  const redactedProxy = redactProxyUrl(input.proxyUrl.toString()) || input.proxyUrl.host
  const maxAttempts = policy.maxRetries + 1
  const log = input.logger ?? ((message: string) => console.warn(message))

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (input.signal?.aborted) {
      throw new ProxyConnectAbortedError()
    }
    const result = await attemptSingleProxyConnect({
      proxyUrl: input.proxyUrl,
      authority,
      ca: input.ca,
      connectTimeoutMs: policy.connectTimeoutMs,
      signal: input.signal
    })
    if (result.ok) {
      if (attempt > 1) {
        log(
          `[antigravity-proxy-retry] CONNECT ${authority} via ${redactedProxy} recovered on attempt ${attempt}/${maxAttempts}`
        )
      }
      return { socket: result.socket, head: result.head, attempts: attempt }
    }
    if (result.statusCode !== 407) {
      throw new ProxyConnectStatusError(result.statusCode, result.statusMessage, attempt)
    }
    if (attempt >= maxAttempts) {
      log(
        `[antigravity-proxy-retry] CONNECT ${authority} via ${redactedProxy} exhausted after ${attempt}/${maxAttempts} attempts with status 407`
      )
      throw new ProxyConnect407Error(attempt)
    }
    const delayMs = computeBackoffDelayMs(attempt, policy)
    const event: ProxyConnectRetryEvent = {
      target: authority,
      proxy: redactedProxy,
      attempt,
      maxAttempts,
      delayMs,
      statusCode: 407
    }
    log(
      `[antigravity-proxy-retry] CONNECT ${authority} via ${redactedProxy} got 407 (attempt ${attempt}/${maxAttempts}), retrying in ${delayMs}ms`
    )
    input.onRetry?.(event)
    await waitWithAbort(delayMs, input.signal)
  }

  throw new ProxyConnect407Error(maxAttempts)
}
