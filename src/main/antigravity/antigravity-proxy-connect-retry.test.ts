import {
  createServer as createHttpServer,
  request as httpRequest,
  type IncomingMessage,
  type Server as HttpServer
} from 'node:http'
import {
  connect as netConnect,
  createServer as createNetServer,
  type Server as NetServer
} from 'node:net'
import type { Duplex } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { attachAntigravityGzipRelayToLaunch } from './antigravity-gzip-relay-launch'
import {
  ProxyConnect407Error,
  ProxyConnectAbortedError,
  ProxyConnectStatusError,
  openProxyConnectTunnelWithRetry,
  type ProxyConnectRetryEvent
} from './antigravity-proxy-connect-retry'
import { AntigravityProxyRetryServer } from './antigravity-proxy-retry-server'
import { hasRelayHttpProxyConfigured, openRelayUpstreamRequest } from './antigravity-relay-upstream'

type MockProxyOutcome =
  | { kind: 'status'; statusCode: number; statusMessage: string }
  | { kind: 'tunnel'; targetPort: number }

async function startTcpEchoServer(): Promise<{ server: NetServer; port: number }> {
  const server = createNetServer((socket) => {
    socket.on('data', (chunk) => {
      socket.write(Buffer.concat([Buffer.from('echo:'), chunk]))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('Expected TCP address')
  }
  return { server, port: address.port }
}

async function startMockConnectProxy(
  decide: (attempt: number, req: IncomingMessage) => MockProxyOutcome
): Promise<{
  server: HttpServer
  url: string
  getAttempts: () => number
  targets: string[]
}> {
  let attempts = 0
  const targets: string[] = []
  const server = createHttpServer((_req, res) => {
    res.writeHead(405)
    res.end('Method Not Allowed')
  })
  server.on('connect', (req, clientSocket, head) => {
    attempts += 1
    targets.push(req.url ?? '')
    const outcome = decide(attempts, req)
    if (outcome.kind === 'status') {
      clientSocket.end(
        `HTTP/1.1 ${outcome.statusCode} ${outcome.statusMessage}\r\n` +
          'Proxy-agent: netentsec\r\n' +
          'Connection: close\r\n\r\n'
      )
      return
    }
    const upstream = netConnect({ host: '127.0.0.1', port: outcome.targetPort }, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length > 0) {
        upstream.write(head)
      }
      upstream.pipe(clientSocket)
      clientSocket.pipe(upstream)
    })
    upstream.on('error', () => clientSocket.destroy())
    clientSocket.on('error', () => upstream.destroy())
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('Expected HTTP proxy address')
  }
  return {
    server,
    url: `http://127.0.0.1:${address.port}`,
    getAttempts: () => attempts,
    targets
  }
}

function sendRawConnect(
  proxyUrl: string,
  authority: string
): Promise<{ statusCode: number; statusLine: string; socket: Duplex; body: string }> {
  const parsed = new URL(proxyUrl)
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      hostname: parsed.hostname,
      port: Number(parsed.port),
      method: 'CONNECT',
      path: authority,
      headers: { Host: authority },
      agent: false
    })
    req.once('connect', (res, socket, head) => {
      resolve({
        statusCode: res.statusCode ?? 0,
        statusLine: `${res.statusCode ?? 0} ${res.statusMessage ?? ''}`.trim(),
        socket,
        body: head.toString('utf8')
      })
    })
    req.once('error', reject)
    req.end()
  })
}

const closers: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closers.splice(0).toReversed()) {
    await close()
  }
})

describe('openProxyConnectTunnelWithRetry', () => {
  it('retries transient 407 responses with backoff and establishes tunnel on recovery', async () => {
    const echo = await startTcpEchoServer()
    closers.push(() => new Promise((resolve) => echo.server.close(() => resolve())))

    const proxy = await startMockConnectProxy((attempt) =>
      attempt <= 2
        ? { kind: 'status', statusCode: 407, statusMessage: 'Proxy Authentication Required' }
        : { kind: 'tunnel', targetPort: echo.port }
    )
    closers.push(() => new Promise((resolve) => proxy.server.close(() => resolve())))

    const retryEvents: ProxyConnectRetryEvent[] = []
    const logs: string[] = []
    const opened = await openProxyConnectTunnelWithRetry({
      proxyUrl: new URL(proxy.url),
      targetHost: 'daily-cloudcode-pa.googleapis.com',
      targetPort: 443,
      policy: { maxRetries: 4, initialDelayMs: 5, maxDelayMs: 20, backoffFactor: 2 },
      onRetry: (event) => retryEvents.push(event),
      logger: (msg) => logs.push(msg)
    })
    closers.push(async () => {
      opened.socket.destroy()
    })

    expect(opened.attempts).toBe(3)
    expect(proxy.getAttempts()).toBe(3)
    expect(retryEvents.map((e) => [e.attempt, e.delayMs, e.statusCode])).toEqual([
      [1, 5, 407],
      [2, 10, 407]
    ])
    expect(logs.some((line) => line.includes('recovered on attempt 3/5'))).toBe(true)

    const echoed = await new Promise<string>((resolve, reject) => {
      opened.socket.once('data', (chunk: Buffer) => resolve(chunk.toString('utf8')))
      opened.socket.once('error', reject)
      opened.socket.write('hello-antigravity')
    })
    expect(echoed).toBe('echo:hello-antigravity')
  })

  it('fails fast with ProxyConnect407Error after exhausting maxRetries on persistent 407', async () => {
    const proxy = await startMockConnectProxy(() => ({
      kind: 'status',
      statusCode: 407,
      statusMessage: 'Proxy Authentication Required'
    }))
    closers.push(() => new Promise((resolve) => proxy.server.close(() => resolve())))

    const logs: string[] = []
    await expect(
      openProxyConnectTunnelWithRetry({
        proxyUrl: new URL(proxy.url),
        targetHost: 'oauth2.googleapis.com',
        targetPort: 443,
        policy: { maxRetries: 3, initialDelayMs: 2, maxDelayMs: 10 },
        logger: (msg) => logs.push(msg)
      })
    ).rejects.toThrow(ProxyConnect407Error)

    expect(proxy.getAttempts()).toBe(4)
    expect(logs.some((line) => line.includes('exhausted after 4/4 attempts'))).toBe(true)
  })

  it('does not retry non-407 proxy status codes such as 403 or 502', async () => {
    const proxy = await startMockConnectProxy(() => ({
      kind: 'status',
      statusCode: 403,
      statusMessage: 'Forbidden'
    }))
    closers.push(() => new Promise((resolve) => proxy.server.close(() => resolve())))

    const retryEvents: ProxyConnectRetryEvent[] = []
    await expect(
      openProxyConnectTunnelWithRetry({
        proxyUrl: new URL(proxy.url),
        targetHost: 'oauth2.googleapis.com',
        targetPort: 443,
        policy: { maxRetries: 3, initialDelayMs: 2, maxDelayMs: 10 },
        onRetry: (event) => retryEvents.push(event),
        logger: () => {}
      })
    ).rejects.toThrow(ProxyConnectStatusError)

    expect(proxy.getAttempts()).toBe(1)
    expect(retryEvents).toHaveLength(0)
  })

  it('cancels backoff wait immediately when aborted via AbortSignal', async () => {
    const proxy = await startMockConnectProxy(() => ({
      kind: 'status',
      statusCode: 407,
      statusMessage: 'Proxy Authentication Required'
    }))
    closers.push(() => new Promise((resolve) => proxy.server.close(() => resolve())))

    const controller = new AbortController()
    const started = Date.now()
    await expect(
      openProxyConnectTunnelWithRetry({
        proxyUrl: new URL(proxy.url),
        targetHost: 'oauth2.googleapis.com',
        targetPort: 443,
        signal: controller.signal,
        policy: { maxRetries: 4, initialDelayMs: 10_000, maxDelayMs: 10_000 },
        onRetry: () => {
          controller.abort()
        },
        logger: () => {}
      })
    ).rejects.toThrow(ProxyConnectAbortedError)

    expect(Date.now() - started).toBeLessThan(1_000)
    expect(proxy.getAttempts()).toBe(1)
  })
})

describe('openRelayUpstreamRequest (HttpsConnectProxyAgent) 407 retry', () => {
  it('retries 407 on upstream HTTPS CONNECT and fails cleanly when exhausted', async () => {
    const proxy = await startMockConnectProxy(() => ({
      kind: 'status',
      statusCode: 407,
      statusMessage: 'Proxy Authentication Required'
    }))
    closers.push(() => new Promise((resolve) => proxy.server.close(() => resolve())))

    const retries: ProxyConnectRetryEvent[] = []
    const err = await new Promise<Error>((resolve) => {
      const req = openRelayUpstreamRequest(
        {
          targetUrl: new URL(
            'https://daily-cloudcode-pa.googleapis.com/v1internal:streamGenerateContent'
          ),
          method: 'POST',
          headers: {},
          env: { HTTPS_PROXY: proxy.url },
          retryPolicy: { maxRetries: 2, initialDelayMs: 3, maxDelayMs: 10 },
          onRetry: (event) => retries.push(event),
          logger: () => {}
        },
        () => {}
      )
      req.once('error', (error) => resolve(error))
      req.end('{}')
    })

    expect(err.message).toContain('407')
    expect(err.message).toContain('Proxy Authentication Required')
    expect(proxy.getAttempts()).toBe(3)
    expect(retries).toHaveLength(2)
  })

  it('aborts in-flight 407 retry immediately when upstream ClientRequest is destroyed', async () => {
    const proxy = await startMockConnectProxy(() => ({
      kind: 'status',
      statusCode: 407,
      statusMessage: 'Proxy Authentication Required'
    }))
    closers.push(() => new Promise((resolve) => proxy.server.close(() => resolve())))

    const started = Date.now()
    await new Promise<void>((resolve) => {
      const req = openRelayUpstreamRequest(
        {
          targetUrl: new URL(
            'https://daily-cloudcode-pa.googleapis.com/v1internal:streamGenerateContent'
          ),
          method: 'POST',
          headers: {},
          env: { HTTPS_PROXY: proxy.url },
          retryPolicy: { maxRetries: 4, initialDelayMs: 10_000, maxDelayMs: 10_000 },
          onRetry: () => {
            req.destroy()
          },
          logger: () => {}
        },
        () => {}
      )
      req.once('error', () => resolve())
      req.once('close', () => resolve())
      req.end('{}')
    })

    expect(Date.now() - started).toBeLessThan(1_000)
    expect(proxy.getAttempts()).toBe(1)
  })
})

describe('AntigravityProxyRetryServer (agy.exe OAuth2 & auxiliary CONNECT proxy)', () => {
  it('transparently recovers from transient 407 for oauth2.googleapis.com:443 CONNECT', async () => {
    const echo = await startTcpEchoServer()
    closers.push(() => new Promise((resolve) => echo.server.close(() => resolve())))

    const corpProxy = await startMockConnectProxy((attempt) =>
      attempt <= 2
        ? { kind: 'status', statusCode: 407, statusMessage: 'Proxy Authentication Required' }
        : { kind: 'tunnel', targetPort: echo.port }
    )
    closers.push(() => new Promise((resolve) => corpProxy.server.close(() => resolve())))

    const retryServer = new AntigravityProxyRetryServer({
      env: { HTTPS_PROXY: corpProxy.url },
      retryPolicy: { maxRetries: 3, initialDelayMs: 5, maxDelayMs: 20 },
      logger: () => {}
    })
    const localProxyUrl = await retryServer.start()
    closers.push(() => retryServer.close())

    const res = await sendRawConnect(localProxyUrl, 'oauth2.googleapis.com:443')
    closers.push(async () => {
      res.socket.destroy()
    })

    expect(res.statusCode).toBe(200)
    expect(corpProxy.getAttempts()).toBe(3)
    expect(corpProxy.targets).toEqual([
      'oauth2.googleapis.com:443',
      'oauth2.googleapis.com:443',
      'oauth2.googleapis.com:443'
    ])

    const echoed = await new Promise<string>((resolve, reject) => {
      res.socket.once('data', (chunk: Buffer) => resolve(chunk.toString('utf8')))
      res.socket.once('error', reject)
      res.socket.write('oauth2-token-refresh')
    })
    expect(echoed).toBe('echo:oauth2-token-refresh')
  })

  it('returns 407 Proxy Authentication Required when upstream 407 exhausts retries', async () => {
    const corpProxy = await startMockConnectProxy(() => ({
      kind: 'status',
      statusCode: 407,
      statusMessage: 'Proxy Authentication Required'
    }))
    closers.push(() => new Promise((resolve) => corpProxy.server.close(() => resolve())))

    const retryServer = new AntigravityProxyRetryServer({
      env: { HTTPS_PROXY: corpProxy.url },
      retryPolicy: { maxRetries: 2, initialDelayMs: 3, maxDelayMs: 10 },
      logger: () => {}
    })
    const localProxyUrl = await retryServer.start()
    closers.push(() => retryServer.close())

    const res = await sendRawConnect(localProxyUrl, 'oauth2.googleapis.com:443')
    res.socket.destroy()
    expect(res.statusCode).toBe(407)
    expect(corpProxy.getAttempts()).toBe(3)
  })

  it('forwards non-407 proxy errors immediately without retrying', async () => {
    const corpProxy = await startMockConnectProxy(() => ({
      kind: 'status',
      statusCode: 403,
      statusMessage: 'Forbidden'
    }))
    closers.push(() => new Promise((resolve) => corpProxy.server.close(() => resolve())))

    const retryServer = new AntigravityProxyRetryServer({
      env: { HTTPS_PROXY: corpProxy.url },
      retryPolicy: { maxRetries: 3, initialDelayMs: 5, maxDelayMs: 20 },
      logger: () => {}
    })
    const localProxyUrl = await retryServer.start()
    closers.push(() => retryServer.close())

    const res = await sendRawConnect(localProxyUrl, 'www.googleapis.com:443')
    res.socket.destroy()
    expect(res.statusCode).toBe(403)
    expect(corpProxy.getAttempts()).toBe(1)
  })

  it('aborts pending 407 backoff and closes cleanly when server.close() is called', async () => {
    const corpProxy = await startMockConnectProxy(() => ({
      kind: 'status',
      statusCode: 407,
      statusMessage: 'Proxy Authentication Required'
    }))
    closers.push(() => new Promise((resolve) => corpProxy.server.close(() => resolve())))

    let retryStarted: (() => void) | null = null
    const retryStartedPromise = new Promise<void>((resolve) => {
      retryStarted = resolve
    })

    const retryServer = new AntigravityProxyRetryServer({
      env: { HTTPS_PROXY: corpProxy.url },
      retryPolicy: { maxRetries: 4, initialDelayMs: 10_000, maxDelayMs: 10_000 },
      onRetry: () => retryStarted?.(),
      logger: () => {}
    })
    const localProxyUrl = await retryServer.start()

    const parsed = new URL(localProxyUrl)
    const rawReq = httpRequest({
      hostname: parsed.hostname,
      port: Number(parsed.port),
      method: 'CONNECT',
      path: 'oauth2.googleapis.com:443',
      agent: false
    })
    rawReq.on('error', () => {})
    rawReq.end()

    await retryStartedPromise
    const started = Date.now()
    await retryServer.close()
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(corpProxy.getAttempts()).toBe(1)
  })
})

describe('launch proxy retry attachment', () => {
  it('detects HTTP/HTTPS proxies and skips SOCKS5 or empty proxy env', () => {
    expect(hasRelayHttpProxyConfigured({})).toBe(false)
    expect(hasRelayHttpProxyConfigured({ HTTPS_PROXY: 'socks5://127.0.0.1:1080' })).toBe(false)
    expect(hasRelayHttpProxyConfigured({ HTTPS_PROXY: 'http://proxy.corp:8080' })).toBe(true)
    expect(hasRelayHttpProxyConfigured({ all_proxy: 'proxy.corp:8080' })).toBe(true)
  })

  it('attaches proxy retry server even when gzip relay is disabled if HTTP proxy is configured', async () => {
    const attached = await attachAntigravityGzipRelayToLaunch({
      sessionId: 'launch-proxy-only',
      args: ['acp'],
      env: {
        MONICA_ANTIGRAVITY_GZIP_RELAY: '0',
        HTTPS_PROXY: 'http://proxy.corp:8080'
      },
      inheritedEnv: { NO_PROXY: '.huawei.com' }
    })
    closers.push(() => attached.release?.() ?? Promise.resolve())

    expect(attached.relayUrl).toBeUndefined()
    expect(attached.proxyRetryUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    expect(attached.env.HTTPS_PROXY).toBe(attached.proxyRetryUrl)
    expect(attached.env.https_proxy).toBe(attached.proxyRetryUrl)
    expect(attached.env.NO_PROXY).toBe('.huawei.com,127.0.0.1,localhost')
  })
})
