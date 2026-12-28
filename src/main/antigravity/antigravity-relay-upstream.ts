// Upstream HTTP/HTTPS request transport for the Antigravity gzip relay, respecting
// HTTPS_PROXY / HTTP_PROXY / NO_PROXY and Node/Electron's system CA trust store.

import {
  Agent as HttpAgent,
  request as httpRequest,
  type ClientRequest,
  type IncomingMessage,
  type OutgoingHttpHeaders
} from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import { PassThrough, type Duplex } from 'node:stream'
import * as tls from 'node:tls'
import { connect as tlsConnect } from 'node:tls'
import { normalizeProxyBypassRules, normalizeProxyUrl } from '../../shared/network/network-proxy'
import { matchesProxyBypassRules } from '../../shared/network/proxy-bypass-rules'
import {
  openProxyConnectTunnelWithRetry,
  proxyAuthorizationHeader,
  unbracketHost,
  type ProxyConnectRetryEvent,
  type ProxyConnectRetryPolicy
} from './antigravity-proxy-connect-retry'

const SECURE_PROXY_KEYS = ['https_proxy', 'HTTPS_PROXY', 'all_proxy', 'ALL_PROXY'] as const
const PLAIN_PROXY_KEYS = ['http_proxy', 'HTTP_PROXY', 'all_proxy', 'ALL_PROXY'] as const
const SCHEME_PREFIX_RE = /^[a-z][a-z0-9+.-]*:\/\//i

let cachedMergedCa: string[] | null | undefined

/** Merge Node default and OS system root CAs once so corporate proxies work without --use-system-ca. */
export function getRelayTrustedCaCertificates(): string[] | undefined {
  if (cachedMergedCa !== undefined) {
    return cachedMergedCa ?? undefined
  }
  const reader = (tls as { getCACertificates?: (type: 'default' | 'system') => string[] })
    .getCACertificates
  if (typeof reader !== 'function') {
    cachedMergedCa = null
    return undefined
  }
  try {
    const merged = [...new Set([...reader('default'), ...reader('system')])]
    cachedMergedCa = merged.length > 0 ? merged : null
  } catch {
    cachedMergedCa = null
  }
  return cachedMergedCa ?? undefined
}

function firstNonEmptyEnv(
  env: Readonly<Record<string, string | undefined>>,
  keys: readonly string[]
): string | null {
  for (const key of keys) {
    const value = env[key]?.trim()
    if (value) {
      return value
    }
  }
  return null
}

function parseHttpProxyFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  keys: readonly string[]
): URL | null {
  const rawProxy = firstNonEmptyEnv(env, keys)
  if (!rawProxy) {
    return null
  }
  const normalized = normalizeProxyUrl(
    SCHEME_PREFIX_RE.test(rawProxy) ? rawProxy : `http://${rawProxy}`
  )
  if (!normalized.ok || !normalized.value) {
    return null
  }
  const proxyUrl = new URL(normalized.value)
  if (proxyUrl.protocol !== 'http:' && proxyUrl.protocol !== 'https:') {
    return null
  }
  return proxyUrl
}

/** True when env configures an HTTP/HTTPS proxy (eligible for HTTP CONNECT 407 retry). */
export function hasRelayHttpProxyConfigured(
  env: Readonly<Record<string, string | undefined>>
): boolean {
  return (
    parseHttpProxyFromEnv(env, SECURE_PROXY_KEYS) !== null ||
    parseHttpProxyFromEnv(env, PLAIN_PROXY_KEYS) !== null
  )
}

/** Resolve an HTTP/HTTPS proxy URL from env for `targetUrl`, honoring NO_PROXY bypass rules. */
export function resolveRelayUpstreamProxy(
  targetUrl: URL,
  env: Readonly<Record<string, string | undefined>>
): URL | null {
  const isSecure = targetUrl.protocol === 'https:'
  const proxyUrl = parseHttpProxyFromEnv(env, isSecure ? SECURE_PROXY_KEYS : PLAIN_PROXY_KEYS)
  if (!proxyUrl) {
    return null
  }
  const host = unbracketHost(targetUrl.hostname)
  const port = targetUrl.port ? Number(targetUrl.port) : isSecure ? 443 : 80
  const rawNoProxy = env.no_proxy?.trim() || env.NO_PROXY?.trim() || ''
  const bypassRules = normalizeProxyBypassRules(rawNoProxy.replace(/\s+/g, ','))
  if (matchesProxyBypassRules({ host, port }, bypassRules, 'no-proxy')) {
    return null
  }
  return proxyUrl
}

function invokeConnectError(
  callback: (err: Error | null, stream: Duplex) => void,
  error: Error
): void {
  const closed = new PassThrough()
  closed.destroy()
  callback(error, closed)
}

class HttpsConnectProxyAgent extends HttpAgent {
  readonly protocol = 'https:' as const
  private readonly proxyUrl: URL
  private readonly targetUrl: URL
  private readonly retryPolicy?: Partial<ProxyConnectRetryPolicy>
  private readonly onRetry?: (event: ProxyConnectRetryEvent) => void
  private readonly logger?: (message: string) => void
  private readonly abortController = new AbortController()

  constructor(
    proxyUrl: URL,
    targetUrl: URL,
    options?: {
      retryPolicy?: Partial<ProxyConnectRetryPolicy>
      onRetry?: (event: ProxyConnectRetryEvent) => void
      logger?: (message: string) => void
    }
  ) {
    super({ keepAlive: false, maxSockets: Infinity })
    this.proxyUrl = proxyUrl
    this.targetUrl = targetUrl
    this.retryPolicy = options?.retryPolicy
    this.onRetry = options?.onRetry
    this.logger = options?.logger
  }

  override destroy(): void {
    this.abortController.abort()
    super.destroy()
  }

  override createConnection(
    _options: unknown,
    callback?: (err: Error | null, stream: Duplex) => void
  ): Duplex | null | undefined {
    if (!callback) {
      return undefined
    }
    const targetHost = unbracketHost(this.targetUrl.hostname)
    const targetPort = this.targetUrl.port ? Number(this.targetUrl.port) : 443
    const ca = getRelayTrustedCaCertificates()

    void openProxyConnectTunnelWithRetry({
      proxyUrl: this.proxyUrl,
      targetHost,
      targetPort,
      ca,
      signal: this.abortController.signal,
      policy: this.retryPolicy,
      onRetry: this.onRetry,
      logger: this.logger
    }).then(
      ({ socket, head }) => {
        if (this.abortController.signal.aborted) {
          socket.destroy()
          invokeConnectError(callback, new Error('Proxy CONNECT aborted'))
          return
        }
        if (head.length > 0) {
          socket.unshift(head)
        }
        try {
          const tlsSocket = tlsConnect({
            socket,
            host: targetHost,
            servername: isIP(targetHost) ? '' : targetHost,
            rejectUnauthorized: true,
            ...(ca ? { ca } : {})
          })
          callback(null, tlsSocket)
        } catch (error) {
          socket.destroy()
          invokeConnectError(callback, error instanceof Error ? error : new Error(String(error)))
        }
      },
      (error: unknown) => {
        invokeConnectError(callback, error instanceof Error ? error : new Error(String(error)))
      }
    )

    return undefined
  }
}

export function openRelayUpstreamRequest(
  input: {
    targetUrl: URL
    method: string
    headers: OutgoingHttpHeaders
    env: Readonly<Record<string, string | undefined>>
    retryPolicy?: Partial<ProxyConnectRetryPolicy>
    onRetry?: (event: ProxyConnectRetryEvent) => void
    logger?: (message: string) => void
  },
  onResponse: (res: IncomingMessage) => void
): ClientRequest {
  const { targetUrl, method, headers, env, retryPolicy, onRetry, logger } = input
  const proxyUrl = resolveRelayUpstreamProxy(targetUrl, env)

  if (targetUrl.protocol === 'https:') {
    if (proxyUrl) {
      const agent = new HttpsConnectProxyAgent(proxyUrl, targetUrl, {
        retryPolicy,
        onRetry,
        logger
      })
      const req = httpsRequest(
        {
          protocol: 'https:',
          hostname: unbracketHost(targetUrl.hostname),
          port: targetUrl.port ? Number(targetUrl.port) : 443,
          path: `${targetUrl.pathname}${targetUrl.search}`,
          method,
          headers,
          agent
        },
        onResponse
      )
      const originalDestroy = req.destroy.bind(req)
      req.destroy = (error?: Error): ClientRequest => {
        agent.destroy()
        return originalDestroy(error)
      }
      req.once('close', () => agent.destroy())
      return req
    }
    const ca = getRelayTrustedCaCertificates()
    return httpsRequest(
      {
        protocol: 'https:',
        hostname: unbracketHost(targetUrl.hostname),
        port: targetUrl.port ? Number(targetUrl.port) : 443,
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method,
        headers,
        agent: false,
        ...(ca ? { ca } : {})
      },
      onResponse
    )
  }

  if (proxyUrl && proxyUrl.protocol === 'http:') {
    const proxyHeaders: OutgoingHttpHeaders = { ...headers }
    const auth = proxyAuthorizationHeader(proxyUrl)
    if (auth) {
      proxyHeaders['proxy-authorization'] = auth
    }
    return httpRequest(
      {
        protocol: 'http:',
        hostname: unbracketHost(proxyUrl.hostname),
        port: proxyUrl.port ? Number(proxyUrl.port) : 80,
        path: targetUrl.toString(),
        method,
        headers: proxyHeaders,
        agent: false
      },
      onResponse
    )
  }

  return httpRequest(
    {
      protocol: 'http:',
      hostname: unbracketHost(targetUrl.hostname),
      port: targetUrl.port ? Number(targetUrl.port) : 80,
      path: `${targetUrl.pathname}${targetUrl.search}`,
      method,
      headers,
      agent: false
    },
    onResponse
  )
}
