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

const PROXY_CONNECT_TIMEOUT_MS = 15_000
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

function unbracketHost(host: string): string {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
}

function formatAuthority(host: string, port: number): string {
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

function proxyAuthorizationHeader(proxyUrl: URL): string | null {
  if (!proxyUrl.username && !proxyUrl.password) {
    return null
  }
  const credentials = `${decodeCredential(proxyUrl.username)}:${decodeCredential(proxyUrl.password)}`
  return `Basic ${Buffer.from(credentials).toString('base64')}`
}

/** Resolve an HTTP/HTTPS proxy URL from env for `targetUrl`, honoring NO_PROXY bypass rules. */
export function resolveRelayUpstreamProxy(
  targetUrl: URL,
  env: Readonly<Record<string, string | undefined>>
): URL | null {
  const isSecure = targetUrl.protocol === 'https:'
  const rawProxy = firstNonEmptyEnv(env, isSecure ? SECURE_PROXY_KEYS : PLAIN_PROXY_KEYS)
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

  constructor(proxyUrl: URL, targetUrl: URL) {
    super({ keepAlive: false, maxSockets: Infinity })
    this.proxyUrl = proxyUrl
    this.targetUrl = targetUrl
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
    const proxyHost = unbracketHost(this.proxyUrl.hostname)
    const proxyPort = this.proxyUrl.port
      ? Number(this.proxyUrl.port)
      : this.proxyUrl.protocol === 'https:'
        ? 443
        : 80
    const authority = formatAuthority(targetHost, targetPort)
    const headers: OutgoingHttpHeaders = { Host: authority }
    const auth = proxyAuthorizationHeader(this.proxyUrl)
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
    const ca = getRelayTrustedCaCertificates()
    const proxyReq =
      this.proxyUrl.protocol === 'https:'
        ? httpsRequest({
            ...connectOpts,
            servername: isIP(proxyHost) ? '' : proxyHost,
            ...(ca ? { ca } : {})
          })
        : httpRequest(connectOpts)

    let settled = false
    const fail = (error: Error, socket?: Duplex): void => {
      if (settled) {
        socket?.destroy()
        return
      }
      settled = true
      clearTimeout(timer)
      socket?.destroy()
      proxyReq.destroy()
      invokeConnectError(callback, error)
    }

    const timer = setTimeout(() => {
      fail(new Error(`Proxy CONNECT timed out after ${PROXY_CONNECT_TIMEOUT_MS}ms`))
    }, PROXY_CONNECT_TIMEOUT_MS)
    timer.unref?.()

    proxyReq.once('connect', (response, socket, head) => {
      if (settled) {
        socket.destroy()
        return
      }
      if (response.statusCode !== 200) {
        fail(
          new Error(`Proxy CONNECT rejected with status ${response.statusCode ?? 'unknown'}`),
          socket
        )
        return
      }
      settled = true
      clearTimeout(timer)
      socket.setTimeout(0)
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
    })

    proxyReq.on('error', (error) => fail(error))
    proxyReq.end()
    return undefined
  }
}

export function openRelayUpstreamRequest(
  input: {
    targetUrl: URL
    method: string
    headers: OutgoingHttpHeaders
    env: Readonly<Record<string, string | undefined>>
  },
  onResponse: (res: IncomingMessage) => void
): ClientRequest {
  const { targetUrl, method, headers, env } = input
  const proxyUrl = resolveRelayUpstreamProxy(targetUrl, env)

  if (targetUrl.protocol === 'https:') {
    if (proxyUrl) {
      const agent = new HttpsConnectProxyAgent(proxyUrl, targetUrl)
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
