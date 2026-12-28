// Lightweight loopback HTTP/CONNECT proxy that wraps corporate HTTP/HTTPS proxies with
// bounded 407 backoff retry for agy.exe direct traffic (OAuth2 token refresh and Google APIs).

import {
  createServer,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type Server,
  type ServerResponse
} from 'node:http'
import { connect as netConnect } from 'node:net'
import type { Duplex } from 'node:stream'
import {
  ProxyConnect407Error,
  ProxyConnectAbortedError,
  ProxyConnectStatusError,
  openProxyConnectTunnelWithRetry,
  type ProxyConnectRetryEvent,
  type ProxyConnectRetryPolicy
} from './antigravity-proxy-connect-retry'
import {
  getRelayTrustedCaCertificates,
  openRelayUpstreamRequest,
  resolveRelayUpstreamProxy
} from './antigravity-relay-upstream'

const DIRECT_CONNECT_TIMEOUT_MS = 15_000
const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade'
])

export type AntigravityProxyRetryServerOptions = {
  env?: Readonly<Record<string, string | undefined>>
  retryPolicy?: Partial<ProxyConnectRetryPolicy>
  onRetry?: (event: ProxyConnectRetryEvent) => void
  logger?: (message: string) => void
}

function parseConnectAuthority(authority: string): { host: string; port: number } | null {
  const trimmed = authority.trim()
  if (!trimmed) {
    return null
  }
  const bracketed = /^\[([^\]]+)\]:(\d+)$/.exec(trimmed)
  if (bracketed) {
    const port = Number(bracketed[2])
    return port >= 1 && port <= 65535 ? { host: bracketed[1]!, port } : null
  }
  const lastColon = trimmed.lastIndexOf(':')
  if (lastColon <= 0 || lastColon === trimmed.length - 1) {
    return null
  }
  const host = trimmed.slice(0, lastColon)
  const port = Number(trimmed.slice(lastColon + 1))
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    return null
  }
  return { host, port }
}

function filterForwardHeaders(headers: IncomingMessage['headers']): OutgoingHttpHeaders {
  const out: OutgoingHttpHeaders = {}
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase()
    if (value === undefined || HOP_BY_HOP_HEADERS.has(lower)) {
      continue
    }
    out[lower] = value
  }
  return out
}

function writeRawHttpError(
  socket: Duplex,
  statusCode: number,
  statusText: string,
  body?: string
): void {
  if (socket.destroyed || !socket.writable) {
    socket.destroy()
    return
  }
  const payload = body ?? statusText
  const contentLength = Buffer.byteLength(payload, 'utf8')
  socket.end(
    [
      `HTTP/1.1 ${statusCode} ${statusText}`,
      'Content-Type: text/plain; charset=utf-8',
      `Content-Length: ${contentLength}`,
      'Connection: close',
      '',
      payload
    ].join('\r\n')
  )
}

function connectDirect(host: string, port: number, signal: AbortSignal): Promise<Duplex> {
  if (signal.aborted) {
    return Promise.reject(new ProxyConnectAbortedError())
  }
  return new Promise((resolve, reject) => {
    const socket = netConnect({ host, port })
    let settled = false
    const cleanup = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
    }
    const fail = (error: Error): void => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      socket.destroy()
      reject(error)
    }
    const onAbort = (): void => fail(new ProxyConnectAbortedError())
    const timer = setTimeout(() => {
      fail(new Error(`Direct CONNECT timed out after ${DIRECT_CONNECT_TIMEOUT_MS}ms`))
    }, DIRECT_CONNECT_TIMEOUT_MS)
    timer.unref?.()
    signal.addEventListener('abort', onAbort, { once: true })

    socket.once('connect', () => {
      if (settled) {
        socket.destroy()
        return
      }
      settled = true
      cleanup()
      resolve(socket)
    })
    socket.once('error', (error) => fail(error))
  })
}

export class AntigravityProxyRetryServer {
  private readonly env: Readonly<Record<string, string | undefined>>
  private readonly retryPolicy?: Partial<ProxyConnectRetryPolicy>
  private readonly onRetry?: (event: ProxyConnectRetryEvent) => void
  private readonly logger?: (message: string) => void
  private readonly server: Server
  private readonly activeControllers = new Set<AbortController>()
  private readonly activeSockets = new Set<Duplex>()
  private boundPort = 0
  private closed = false

  constructor(options: AntigravityProxyRetryServerOptions = {}) {
    this.env = options.env ?? process.env
    this.retryPolicy = options.retryPolicy
    this.onRetry = options.onRetry
    this.logger = options.logger
    this.server = createServer((req, res) => {
      this.handleHttpRequest(req, res)
    })
    this.server.on('connect', (req, clientSocket, head) => {
      void this.handleConnect(req, clientSocket, head)
    })
  }

  get port(): number {
    return this.boundPort
  }

  get url(): string {
    if (this.boundPort === 0) {
      throw new Error('AntigravityProxyRetryServer has not started listening yet')
    }
    return `http://127.0.0.1:${this.boundPort}`
  }

  start(): Promise<string> {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(0, '127.0.0.1', () => {
        this.server.removeListener('error', reject)
        const address = this.server.address()
        if (!address || typeof address === 'string') {
          reject(new Error('AntigravityProxyRetryServer failed to bind loopback address'))
          return
        }
        this.boundPort = address.port
        resolve(this.url)
      })
    })
  }

  close(): Promise<void> {
    if (this.closed) {
      return Promise.resolve()
    }
    this.closed = true
    for (const controller of this.activeControllers) {
      controller.abort()
    }
    this.activeControllers.clear()
    for (const socket of this.activeSockets) {
      socket.destroy()
    }
    this.activeSockets.clear()
    return new Promise((resolve) => {
      this.server.close(() => resolve())
      this.server.closeAllConnections?.()
    })
  }

  private trackSocket(socket: Duplex): void {
    this.activeSockets.add(socket)
    const release = (): void => {
      this.activeSockets.delete(socket)
    }
    socket.once('close', release)
    socket.once('error', release)
  }

  private async handleConnect(
    req: IncomingMessage,
    clientSocket: Duplex,
    clientHead: Buffer
  ): Promise<void> {
    if (this.closed) {
      clientSocket.destroy()
      return
    }
    this.trackSocket(clientSocket)

    const parsed = parseConnectAuthority(req.url ?? '')
    if (!parsed) {
      writeRawHttpError(clientSocket, 400, 'Bad Request', 'Invalid CONNECT authority')
      return
    }

    const targetUrl = new URL(
      `https://${parsed.host.includes(':') ? `[${parsed.host}]` : parsed.host}:${parsed.port}`
    )
    const upstreamProxy = resolveRelayUpstreamProxy(targetUrl, this.env)

    const controller = new AbortController()
    this.activeControllers.add(controller)
    const abortFromClient = (): void => {
      controller.abort()
    }
    clientSocket.once('close', abortFromClient)
    clientSocket.once('error', abortFromClient)

    try {
      let upstreamSocket: Duplex
      let upstreamHead: Buffer = Buffer.alloc(0)

      if (upstreamProxy) {
        const opened = await openProxyConnectTunnelWithRetry({
          proxyUrl: upstreamProxy,
          targetHost: parsed.host,
          targetPort: parsed.port,
          ca: getRelayTrustedCaCertificates(),
          signal: controller.signal,
          policy: this.retryPolicy,
          onRetry: this.onRetry,
          logger: this.logger
        })
        upstreamSocket = opened.socket
        upstreamHead = opened.head
      } else {
        upstreamSocket = await connectDirect(parsed.host, parsed.port, controller.signal)
      }

      if (this.closed || clientSocket.destroyed) {
        upstreamSocket.destroy()
        return
      }

      this.trackSocket(upstreamSocket)
      clientSocket.removeListener('close', abortFromClient)
      clientSocket.removeListener('error', abortFromClient)

      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (upstreamHead.length > 0) {
        clientSocket.write(upstreamHead)
      }
      if (clientHead.length > 0) {
        upstreamSocket.write(clientHead)
      }

      const teardown = (): void => {
        if (!clientSocket.destroyed) {
          clientSocket.destroy()
        }
        if (!upstreamSocket.destroyed) {
          upstreamSocket.destroy()
        }
      }
      clientSocket.once('error', teardown)
      upstreamSocket.once('error', teardown)
      clientSocket.once('close', () => {
        if (!upstreamSocket.destroyed) {
          upstreamSocket.destroy()
        }
      })
      upstreamSocket.once('close', () => {
        if (!clientSocket.destroyed) {
          clientSocket.destroy()
        }
      })

      upstreamSocket.pipe(clientSocket)
      clientSocket.pipe(upstreamSocket)
    } catch (error) {
      if (error instanceof ProxyConnectAbortedError || this.closed || clientSocket.destroyed) {
        clientSocket.destroy()
      } else if (error instanceof ProxyConnect407Error) {
        writeRawHttpError(clientSocket, 407, 'Proxy Authentication Required', error.message)
      } else if (error instanceof ProxyConnectStatusError) {
        writeRawHttpError(clientSocket, error.statusCode, error.statusMessage, error.message)
      } else {
        const message = error instanceof Error ? error.message : String(error)
        writeRawHttpError(clientSocket, 502, 'Bad Gateway', message)
      }
    } finally {
      this.activeControllers.delete(controller)
      clientSocket.removeListener('close', abortFromClient)
      clientSocket.removeListener('error', abortFromClient)
    }
  }

  private handleHttpRequest(req: IncomingMessage, res: ServerResponse): void {
    const rawUrl = req.url ?? ''
    let targetUrl: URL
    try {
      targetUrl = new URL(rawUrl)
    } catch {
      res.writeHead(400, { 'content-type': 'text/plain' })
      res.end('Bad Request')
      return
    }
    if (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') {
      res.writeHead(400, { 'content-type': 'text/plain' })
      res.end('Unsupported protocol')
      return
    }

    const upstreamReq = openRelayUpstreamRequest(
      {
        targetUrl,
        method: (req.method ?? 'GET').toUpperCase(),
        headers: filterForwardHeaders(req.headers),
        env: this.env,
        retryPolicy: this.retryPolicy,
        onRetry: this.onRetry,
        logger: this.logger
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode ?? 502, filterForwardHeaders(upstreamRes.headers))
        upstreamRes.pipe(res)
      }
    )

    upstreamReq.on('error', (error) => {
      if (!res.headersSent) {
        const status = error instanceof ProxyConnect407Error ? 407 : 502
        res.writeHead(status, { 'content-type': 'text/plain' })
        res.end(error.message)
      } else {
        res.destroy(error)
      }
    })

    req.once('aborted', () => upstreamReq.destroy())
    res.once('close', () => {
      if (!res.writableEnded) {
        upstreamReq.destroy()
      }
    })
    req.pipe(upstreamReq)
  }
}
