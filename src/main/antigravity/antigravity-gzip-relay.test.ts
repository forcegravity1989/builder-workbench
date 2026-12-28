import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse
} from 'node:http'
import type { AddressInfo } from 'node:net'
import { randomBytes } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ANTIGRAVITY_RELAY_HOP_HEADER,
  AntigravityGzipRelay,
  ensureLoopbackNoProxy,
  isAntigravityGzipRelayEnabled,
  onAntigravityRelayTelemetry,
  type AntigravityRelayTelemetryEvent
} from './antigravity-gzip-relay'
import { attachAntigravityGzipRelayToLaunch } from './antigravity-gzip-relay-launch'
import { getRelayTrustedCaCertificates } from './antigravity-relay-upstream'

type CapturedRequest = {
  method: string
  url: string
  headers: IncomingMessage['headers']
  body: Buffer
}

async function startUpstream(
  handler: (req: IncomingMessage, body: Buffer, res: ServerResponse) => void
): Promise<{ server: Server; baseUrl: string }> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.once('end', () => handler(req, Buffer.concat(chunks), res))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  return { server, baseUrl: `http://127.0.0.1:${port}` }
}

function sendHttp(
  url: string,
  options: {
    method?: string
    headers?: Record<string, string>
    body?: Buffer | string
  } = {}
): Promise<{ status: number; headers: IncomingMessage['headers']; body: Buffer }> {
  const parsed = new URL(url)
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: parsed.hostname,
        port: Number(parsed.port),
        path: `${parsed.pathname}${parsed.search}`,
        method: options.method ?? 'GET',
        headers: options.headers
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.once('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks)
          })
        )
      }
    )
    req.on('error', reject)
    if (options.body !== undefined) {
      req.end(options.body)
    } else {
      req.end()
    }
  })
}

const closers: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closers.splice(0).toReversed()) {
    await close()
  }
})

describe('AntigravityGzipRelay', () => {
  it('compresses large POST bodies with incremental single-member gzip and preserves exact JSON', async () => {
    const captured: CapturedRequest[] = []
    const cloudUpstream = await startUpstream((req, body, res) => {
      captured.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"ok":true}')
    })
    closers.push(() => new Promise((resolve) => cloudUpstream.server.close(() => resolve())))

    const telemetry: AntigravityRelayTelemetryEvent[] = []
    const relay = new AntigravityGzipRelay({
      sessionId: 'sess-1',
      cloudCodeUpstream: cloudUpstream.baseUrl,
      geminiApiUpstream: cloudUpstream.baseUrl,
      env: {},
      onTelemetry: (event) => telemetry.push(event)
    })
    const relayUrl = await relay.start()
    closers.push(() => relay.close())

    const stable = Array.from(
      { length: 120 },
      (_, i) =>
        `{"role":"user","parts":[{"text":"msg-${i} ${'hello-world-'.repeat(12)}","thoughtSignature":"sig-${i}"}]}`
    ).join(',')
    const turn1 = Buffer.from(`{"requestId":"r-1","request":{"contents":[${stable}]}}`, 'utf8')
    const turn2 = Buffer.from(
      `{"requestId":"r-2-longer","request":{"contents":[${stable},{"role":"user","parts":[{"text":"turn-2"}]}]}}`,
      'utf8'
    )

    const res1 = await sendHttp(`${relayUrl}/v1internal:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: turn1
    })
    const res2 = await sendHttp(`${relayUrl}/v1internal:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: turn2
    })

    expect(res1.status).toBe(200)
    expect(res2.status).toBe(200)
    expect(captured).toHaveLength(2)
    expect(captured[0]!.headers['content-encoding']).toBe('gzip')
    expect(captured[0]!.headers[ANTIGRAVITY_RELAY_HOP_HEADER]).toBe('1')
    expect(gunzipSync(captured[0]!.body).equals(turn1)).toBe(true)
    expect(gunzipSync(captured[1]!.body).equals(turn2)).toBe(true)
    expect(telemetry[0]!.cacheHit).toBe(false)
    expect(telemetry[1]!.cacheHit).toBe(true)
    expect(telemetry[1]!.wireBytes).toBeLessThan(turn2.length)
  })

  it('streams SSE response chunks immediately without buffering', async () => {
    let releaseSecondChunk: (() => void) | null = null
    const secondChunkGate = new Promise<void>((resolve) => {
      releaseSecondChunk = resolve
    })

    const upstream = await startUpstream((_req, _body, res) => {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache'
      })
      res.flushHeaders()
      res.write('data: {"chunk":1}\n\n')
      void secondChunkGate.then(() => {
        res.write('data: {"chunk":2}\n\n')
        res.end()
      })
    })
    closers.push(() => new Promise((resolve) => upstream.server.close(() => resolve())))

    const relay = new AntigravityGzipRelay({
      cloudCodeUpstream: upstream.baseUrl,
      geminiApiUpstream: upstream.baseUrl,
      env: {}
    })
    const relayUrl = await relay.start()
    closers.push(() => relay.close())

    const receivedChunks: string[] = []
    await new Promise<void>((resolve, reject) => {
      const parsed = new URL(`${relayUrl}/v1internal:streamGenerateContent?alt=sse`)
      const req = httpRequest(
        {
          hostname: parsed.hostname,
          port: Number(parsed.port),
          path: `${parsed.pathname}${parsed.search}`,
          method: 'POST',
          headers: { 'content-type': 'application/json' }
        },
        (res) => {
          res.setEncoding('utf8')
          res.on('data', (chunk: string) => {
            receivedChunks.push(chunk)
            // First chunk must arrive BEFORE we release the second chunk from upstream.
            if (receivedChunks.length === 1) {
              expect(chunk).toContain('"chunk":1')
              releaseSecondChunk?.()
            }
          })
          res.once('end', () => resolve())
          res.once('error', reject)
        }
      )
      req.on('error', reject)
      req.end('{"small":true}')
    })

    expect(receivedChunks.join('')).toBe('data: {"chunk":1}\n\ndata: {"chunk":2}\n\n')
  })

  it('routes /v1internal to cloudCodeUpstream and /v1beta to geminiApiUpstream', async () => {
    const hits: string[] = []
    const cloud = await startUpstream((req, _body, res) => {
      hits.push(`cloud:${req.url}`)
      res.writeHead(200)
      res.end('cloud')
    })
    const gemini = await startUpstream((req, _body, res) => {
      hits.push(`gemini:${req.url}`)
      res.writeHead(200)
      res.end('gemini')
    })
    closers.push(
      () => new Promise((resolve) => cloud.server.close(() => resolve())),
      () => new Promise((resolve) => gemini.server.close(() => resolve()))
    )

    const relay = new AntigravityGzipRelay({
      cloudCodeUpstream: cloud.baseUrl,
      geminiApiUpstream: gemini.baseUrl,
      env: {}
    })
    const relayUrl = await relay.start()
    closers.push(() => relay.close())

    const r1 = await sendHttp(`${relayUrl}/v1internal:loadCodeAssist`, {
      method: 'POST',
      body: '{}'
    })
    const r2 = await sendHttp(`${relayUrl}/v1beta/models/gemini-2.5-pro:streamGenerateContent`, {
      method: 'POST',
      body: '{}'
    })
    expect(r1.body.toString()).toBe('cloud')
    expect(r2.body.toString()).toBe('gemini')
    expect(hits).toEqual([
      'cloud:/v1internal:loadCodeAssist',
      'gemini:/v1beta/models/gemini-2.5-pro:streamGenerateContent'
    ])
  })

  it('rejects Origin header, disallowed Host header, and relay loop hop header', async () => {
    const upstream = await startUpstream((_req, _body, res) => {
      res.writeHead(200)
      res.end('ok')
    })
    closers.push(() => new Promise((resolve) => upstream.server.close(() => resolve())))

    const relay = new AntigravityGzipRelay({
      cloudCodeUpstream: upstream.baseUrl,
      geminiApiUpstream: upstream.baseUrl,
      env: {}
    })
    const relayUrl = await relay.start()
    closers.push(() => relay.close())

    const withOrigin = await sendHttp(`${relayUrl}/v1internal:test`, {
      headers: { origin: 'https://evil.example' }
    })
    expect(withOrigin.status).toBe(403)

    const withBadHost = await sendHttp(`${relayUrl}/v1internal:test`, {
      headers: { host: 'evil.example:80' }
    })
    expect(withBadHost.status).toBe(403)

    const withLoopHop = await sendHttp(`${relayUrl}/v1internal:test`, {
      headers: { [ANTIGRAVITY_RELAY_HOP_HEADER]: '1' }
    })
    expect(withLoopHop.status).toBe(508)
  })

  it('honors toggle env var and injects loopback NO_PROXY without duplicates', () => {
    expect(isAntigravityGzipRelayEnabled({})).toBe(true)
    expect(isAntigravityGzipRelayEnabled({ MONICA_ANTIGRAVITY_GZIP_RELAY: '1' })).toBe(true)
    expect(isAntigravityGzipRelayEnabled({ MONICA_ANTIGRAVITY_GZIP_RELAY: '0' })).toBe(false)
    expect(isAntigravityGzipRelayEnabled({ MONICA_ANTIGRAVITY_GZIP_RELAY: 'false' })).toBe(false)
    expect(isAntigravityGzipRelayEnabled({ MONICA_ANTIGRAVITY_GZIP_RELAY: 'off' })).toBe(false)

    const env: Record<string, string> = { NO_PROXY: 'corp.internal,localhost' }
    ensureLoopbackNoProxy(env)
    expect(env.NO_PROXY).toBe('corp.internal,localhost,127.0.0.1')
    expect(env.no_proxy).toBe('corp.internal,localhost,127.0.0.1')
  })

  it('attaches relay to launch args and env for both cloud code and gemini api key modes', async () => {
    const attached = await attachAntigravityGzipRelayToLaunch({
      sessionId: 'launch-1',
      args: ['acp', '--cloud_code_endpoint=https://custom-ccpa.example'],
      env: { HTTPS_PROXY: 'http://proxy.corp:8080' },
      inheritedEnv: { NO_PROXY: '.huawei.com,10.0.0.0/8' },
      authMethod: 'gemini-api-key'
    })
    closers.push(() => attached.release?.() ?? Promise.resolve())

    expect(attached.relayUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    expect(attached.args).toEqual(['acp', '--cloud_code_endpoint', attached.relayUrl])
    expect(attached.env.GOOGLE_GEMINI_BASE_URL).toBe(attached.relayUrl)
    expect(attached.env.NO_PROXY).toBe('.huawei.com,10.0.0.0/8,127.0.0.1,localhost')
    expect(attached.env.no_proxy).toBe('.huawei.com,10.0.0.0/8,127.0.0.1,localhost')

    const disabled = await attachAntigravityGzipRelayToLaunch({
      sessionId: 'launch-2',
      args: ['acp'],
      env: { MONICA_ANTIGRAVITY_GZIP_RELAY: '0' },
      inheritedEnv: {}
    })
    expect(disabled.relayUrl).toBeUndefined()
    expect(disabled.args).toEqual(['acp'])
  })

  it('isolates throwing telemetry callbacks and caches merged system CA certificates', async () => {
    const casFirst = getRelayTrustedCaCertificates()
    const casSecond = getRelayTrustedCaCertificates()
    expect(Array.isArray(casFirst)).toBe(true)
    expect((casFirst?.length ?? 0) > 0).toBe(true)
    expect(casSecond).toBe(casFirst)

    const upstream = await startUpstream((_req, _body, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"ok":true}')
    })
    closers.push(() => new Promise((resolve) => upstream.server.close(() => resolve())))

    const unsubscribe = onAntigravityRelayTelemetry(() => {
      throw new Error('global listener boom')
    })
    closers.push(async () => unsubscribe())

    const relay = new AntigravityGzipRelay({
      sessionId: 'throw-test',
      cloudCodeUpstream: upstream.baseUrl,
      geminiApiUpstream: upstream.baseUrl,
      env: {},
      onTelemetry: () => {
        throw new Error('instance listener boom')
      }
    })
    const relayUrl = await relay.start()
    closers.push(() => relay.close())

    const res = await sendHttp(`${relayUrl}/v1internal:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: Buffer.from(`{"payload":"${'a'.repeat(2048)}"}`)
    })
    expect(res.status).toBe(200)
    expect(res.body.toString()).toBe('{"ok":true}')
  })

  it('inspects pre-gzipped POST bodies and optimizes oversized inline images under wire budget', async () => {
    const captured: CapturedRequest[] = []
    const upstream = await startUpstream((req, body, res) => {
      captured.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"ok":true}')
    })
    closers.push(() => new Promise((resolve) => upstream.server.close(() => resolve())))

    const telemetry: AntigravityRelayTelemetryEvent[] = []
    const relay = new AntigravityGzipRelay({
      sessionId: 'sess-img',
      cloudCodeUpstream: upstream.baseUrl,
      geminiApiUpstream: upstream.baseUrl,
      env: {},
      gzip: { wireBudgetBytes: 40_000, wireHighWaterRatio: 0.85 },
      imageTranscoder: ({ buffer, maxDimension }) => ({
        buffer: buffer.subarray(0, maxDimension >= 1280 ? 8_000 : 4_000),
        mimeType: 'image/jpeg'
      }),
      onTelemetry: (event) => telemetry.push(event)
    })
    const relayUrl = await relay.start()
    closers.push(() => relay.close())

    // 1) Small pre-gzipped POST passes through untouched while still emitting telemetry.
    const smallGzip = gzipSync(
      Buffer.from('{"request":{"contents":[{"role":"user","parts":[{"text":"hi"}]}]}}')
    )
    const smallRes = await sendHttp(`${relayUrl}/v1internal:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
      body: smallGzip
    })
    expect(smallRes.status).toBe(200)
    expect(captured[0]!.body.equals(smallGzip)).toBe(true)
    expect(telemetry[0]!.nearWireBudget).toBe(false)

    // 2) Oversized pre-gzipped POST with 2 incompressible inlineData images gets shrunk below 34 KB.
    const bigRaw = Buffer.from(
      JSON.stringify({
        request: {
          contents: [
            {
              role: 'user',
              parts: [
                {
                  inlineData: {
                    mimeType: 'image/jpeg',
                    data: randomBytes(25_000).toString('base64')
                  }
                },
                {
                  inlineData: {
                    mimeType: 'image/jpeg',
                    data: randomBytes(25_000).toString('base64')
                  }
                }
              ]
            }
          ]
        }
      }),
      'utf8'
    )
    const bigGzip = gzipSync(bigRaw)
    expect(bigGzip.length).toBeGreaterThan(34_000)

    const bigRes = await sendHttp(`${relayUrl}/v1internal:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
      body: bigGzip
    })
    expect(bigRes.status).toBe(200)
    expect(captured[1]!.headers['content-encoding']).toBe('gzip')
    expect(captured[1]!.body.length).toBeLessThanOrEqual(34_000)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture JSON matches the expected request shape.
    const forwardedJson = JSON.parse(gunzipSync(captured[1]!.body).toString('utf8')) as {
      request: { contents: { parts: { inlineData?: { mimeType: string } }[] }[] }
    }
    expect(forwardedJson.request.contents[0]!.parts[0]!.inlineData?.mimeType).toBe('image/jpeg')
    expect(telemetry[1]!.wireBytes).toBe(captured[1]!.body.length)
    expect(telemetry[1]!.nearWireBudget).toBe(false)
  })

  it('sanitizes illegal text in function_response.parts for both plain and pre-gzipped POSTs under and over wire budget', async () => {
    const captured: CapturedRequest[] = []
    const upstream = await startUpstream((req, body, res) => {
      captured.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"ok":true}')
    })
    closers.push(() => new Promise((resolve) => upstream.server.close(() => resolve())))

    const relay = new AntigravityGzipRelay({
      sessionId: 'sess-sanitize',
      cloudCodeUpstream: upstream.baseUrl,
      geminiApiUpstream: upstream.baseUrl,
      env: {},
      gzip: { wireBudgetBytes: 40_000, wireHighWaterRatio: 0.85 },
      imageTranscoder: () => null
    })
    const relayUrl = await relay.start()
    closers.push(() => relay.close())

    const dirtySmallPayload = Buffer.from(
      JSON.stringify({
        request: {
          contents: [
            {
              role: 'user',
              parts: [
                {
                  function_response: {
                    name: 'read_file',
                    response: { path: 'a.png' },
                    parts: [{ text: 'illegal text in function_response.parts' }]
                  }
                }
              ]
            }
          ]
        }
      }),
      'utf8'
    )

    // 1) Small plain POST (< 850 KB / < 34 KB) with illegal text in function_response.parts.
    const plainRes = await sendHttp(`${relayUrl}/v1internal:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: dirtySmallPayload
    })
    expect(plainRes.status).toBe(200)
    const plainRaw =
      captured[0]!.headers['content-encoding'] === 'gzip'
        ? gunzipSync(captured[0]!.body)
        : captured[0]!.body
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture JSON matches the expected request shape.
    const plainJson = JSON.parse(plainRaw.toString('utf8')) as {
      request: {
        contents: {
          parts: {
            function_response: {
              response: { path?: string; migrated_part_text?: string }
              parts?: unknown[]
            }
          }[]
        }[]
      }
    }
    expect('parts' in plainJson.request.contents[0]!.parts[0]!.function_response).toBe(false)
    expect(plainJson.request.contents[0]!.parts[0]!.function_response.response.path).toBe('a.png')
    expect(
      plainJson.request.contents[0]!.parts[0]!.function_response.response.migrated_part_text
    ).toBe('illegal text in function_response.parts')

    // 2) Small pre-gzipped POST (simulating agy 1.6.2 GzipRequestMinBytes=1024) with illegal text.
    const gzipRes = await sendHttp(`${relayUrl}/v1internal:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
      body: gzipSync(dirtySmallPayload)
    })
    expect(gzipRes.status).toBe(200)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture JSON matches the expected request shape.
    const gzipJson = JSON.parse(gunzipSync(captured[1]!.body).toString('utf8')) as {
      request: {
        contents: {
          parts: {
            function_response: {
              response: { migrated_part_text?: string }
              parts?: unknown[]
            }
          }[]
        }[]
      }
    }
    expect('parts' in gzipJson.request.contents[0]!.parts[0]!.function_response).toBe(false)
    expect(
      gzipJson.request.contents[0]!.parts[0]!.function_response.response.migrated_part_text
    ).toBe('illegal text in function_response.parts')

    // 3) Oversized pre-gzipped POST (simulating /compact with read_file screenshots) triggers
    //    Tier 2 pruning and never writes `text` into function_response.parts.
    const oversizedWithToolImages = Buffer.from(
      JSON.stringify({
        request: {
          contents: [
            {
              role: 'user',
              parts: [
                {
                  function_response: {
                    name: 'read_file',
                    response: { path: 'old.png' },
                    parts: [
                      {
                        inline_data: {
                          mime_type: 'image/png',
                          data: randomBytes(35_000).toString('base64')
                        }
                      }
                    ]
                  }
                }
              ]
            },
            {
              role: 'user',
              parts: [
                {
                  function_response: {
                    name: 'read_file',
                    response: { path: 'recent.png' },
                    parts: [
                      {
                        inline_data: {
                          mime_type: 'image/jpeg',
                          data: randomBytes(12_000).toString('base64')
                        }
                      }
                    ]
                  }
                }
              ]
            }
          ]
        }
      }),
      'utf8'
    )
    const oversizedRes = await sendHttp(`${relayUrl}/v1internal:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
      body: gzipSync(oversizedWithToolImages)
    })
    expect(oversizedRes.status).toBe(200)
    expect(captured[2]!.body.length).toBeLessThanOrEqual(34_000)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture JSON matches the expected request shape.
    const oversizedJson = JSON.parse(gunzipSync(captured[2]!.body).toString('utf8')) as {
      request: {
        contents: {
          parts: {
            function_response: {
              response: { path?: string; omitted_images?: string }
              parts?: Record<string, unknown>[]
            }
          }[]
        }[]
      }
    }
    const prunedFn = oversizedJson.request.contents[0]!.parts[0]!.function_response
    expect('parts' in prunedFn).toBe(false)
    expect(prunedFn.response.omitted_images).toContain('Image omitted from earlier context')
    const keptFn = oversizedJson.request.contents[1]!.parts[0]!.function_response
    expect(keptFn.parts).toHaveLength(1)
    expect('text' in keptFn.parts![0]!).toBe(false)
  })
})
