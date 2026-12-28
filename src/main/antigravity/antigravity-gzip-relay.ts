// In-process loopback HTTP gzip relay for Antigravity (`agy acp` and Gemini API key mode).
// Compresses large POST bodies with single-member incremental gzip while streaming SSE responses
// chunk-by-chunk without buffering or mutating request JSON.

import { randomUUID } from 'node:crypto'
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type Server,
  type ServerResponse
} from 'node:http'
import type { AddressInfo } from 'node:net'
import { performance } from 'node:perf_hooks'
import { gunzipSync, gzipSync } from 'node:zlib'
import {
  AntigravityImageTranscodeCache,
  optimizeAntigravityImagePayload,
  sanitizeAntigravityFunctionResponseParts,
  type AntigravityImageTranscoder
} from './antigravity-image-payload-optimizer'
import {
  AntigravityIncrementalGzipEngine,
  DEFAULT_WIRE_BUDGET_BYTES,
  DEFAULT_WIRE_HIGH_WATER_RATIO,
  type IncrementalGzipOptions,
  type IncrementalGzipResult
} from './antigravity-incremental-gzip'
import { openRelayUpstreamRequest } from './antigravity-relay-upstream'
import { antigravityRequestDiagnostics } from './antigravity-request-diagnostics'
import { getConfiguredAntigravityRequestOptimizerState } from './antigravity-request-optimizer-config'

export const ANTIGRAVITY_GZIP_RELAY_ENV = 'MONICA_ANTIGRAVITY_GZIP_RELAY'
export const ANTIGRAVITY_RELAY_HOP_HEADER = 'x-monica-antigravity-relay-hop'
export const DEFAULT_CLOUD_CODE_UPSTREAM = 'https://daily-cloudcode-pa.googleapis.com'
export const DEFAULT_GEMINI_API_UPSTREAM = 'https://generativelanguage.googleapis.com'

const MAX_REQUEST_BODY_BYTES = 64 * 1024 * 1024
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost'])
const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade'
])

export type AntigravityRelayTelemetryEvent = IncrementalGzipResult & {
  sessionId: string
  method: string
  path: string
  upstreamOrigin: string
}

export type AntigravityGzipRelayOptions = {
  sessionId?: string
  cloudCodeUpstream?: string
  geminiApiUpstream?: string
  env?: Readonly<Record<string, string | undefined>>
  gzip?: IncrementalGzipOptions
  engine?: AntigravityIncrementalGzipEngine
  imageTranscoder?: AntigravityImageTranscoder
  onTelemetry?: (event: AntigravityRelayTelemetryEvent) => void
}

const telemetryListeners = new Set<(event: AntigravityRelayTelemetryEvent) => void>()

export function onAntigravityRelayTelemetry(
  listener: (event: AntigravityRelayTelemetryEvent) => void
): () => void {
  telemetryListeners.add(listener)
  return () => {
    telemetryListeners.delete(listener)
  }
}

export function hasAntigravityGzipRelayEnvOverride(
  env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
  const raw = env[ANTIGRAVITY_GZIP_RELAY_ENV] ?? process.env[ANTIGRAVITY_GZIP_RELAY_ENV]
  return raw !== undefined && raw.trim() !== ''
}

export function isAntigravityGzipRelayEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
  const raw = env[ANTIGRAVITY_GZIP_RELAY_ENV] ?? process.env[ANTIGRAVITY_GZIP_RELAY_ENV]
  if (raw === undefined || raw.trim() === '') {
    return getConfiguredAntigravityRequestOptimizerState().enabled
  }
  const normalized = raw.trim().toLowerCase()
  return normalized !== '0' && normalized !== 'false' && normalized !== 'off'
}

/** Ensure `NO_PROXY` / `no_proxy` preserve inherited bypass rules and add loopback entries. */
export function ensureLoopbackNoProxy(
  env: Record<string, string>,
  inheritedEnv?: Readonly<Record<string, string | undefined>>
): void {
  const sources = [inheritedEnv?.NO_PROXY, inheritedEnv?.no_proxy, env.NO_PROXY, env.no_proxy]
  const entries: string[] = []
  const lowered = new Set<string>()
  for (const source of sources) {
    if (!source) {
      continue
    }
    for (const raw of source.split(',')) {
      const item = raw.trim()
      if (!item) {
        continue
      }
      const key = item.toLowerCase()
      if (!lowered.has(key)) {
        entries.push(item)
        lowered.add(key)
      }
    }
  }
  for (const host of ['127.0.0.1', 'localhost']) {
    if (!lowered.has(host)) {
      entries.push(host)
      lowered.add(host)
    }
  }
  const value = entries.join(',')
  env.NO_PROXY = value
  env.no_proxy = value
}

function isAllowedHostHeader(hostHeader: string | undefined, expectedPort: number): boolean {
  if (!hostHeader) {
    return false
  }
  const trimmed = hostHeader.trim().toLowerCase()
  const colonIdx = trimmed.lastIndexOf(':')
  if (colonIdx === -1) {
    return LOOPBACK_HOSTS.has(trimmed)
  }
  const hostname = trimmed.slice(0, colonIdx)
  const port = Number(trimmed.slice(colonIdx + 1))
  return LOOPBACK_HOSTS.has(hostname) && port === expectedPort
}

function joinUpstreamUrl(baseUrl: URL, reqUrl: string): URL {
  const parsedReq = new URL(reqUrl, 'http://127.0.0.1')
  const basePath = baseUrl.pathname.replace(/\/+$/, '')
  const reqPath = parsedReq.pathname.startsWith('/') ? parsedReq.pathname : `/${parsedReq.pathname}`
  const target = new URL(baseUrl.origin)
  target.pathname = `${basePath}${reqPath}`
  target.search = parsedReq.search
  return target
}

function filterHeaders(
  headers: IncomingHttpHeaders,
  overrides: OutgoingHttpHeaders
): OutgoingHttpHeaders {
  const result: OutgoingHttpHeaders = {}
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase()
    if (value === undefined || HOP_BY_HOP_HEADERS.has(lower) || lower === 'host') {
      continue
    }
    result[lower] = value
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete result[key.toLowerCase()]
    } else {
      result[key.toLowerCase()] = value
    }
  }
  return result
}

function readRequestBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    req.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      total += buf.length
      if (total > MAX_REQUEST_BODY_BYTES) {
        req.destroy()
        reject(new Error('Request body exceeds relay maximum size'))
        return
      }
      chunks.push(buf)
    })
    req.once('end', () => resolve(Buffer.concat(chunks)))
    req.once('error', reject)
  })
}

export class AntigravityGzipRelay {
  private readonly relayId = randomUUID()
  private readonly sessionId: string
  private readonly cloudCodeUpstream: URL
  private readonly geminiApiUpstream: URL
  private readonly env: Readonly<Record<string, string | undefined>>
  private readonly engine: AntigravityIncrementalGzipEngine
  private readonly ownsEngine: boolean
  private readonly wireBudgetBytes: number
  private readonly wireHighWaterBytes: number
  private readonly imageTranscoder?: AntigravityImageTranscoder
  private readonly imageCache = new AntigravityImageTranscodeCache()
  private readonly onTelemetry?: (event: AntigravityRelayTelemetryEvent) => void
  private readonly server: Server
  private boundPort = 0
  private unregisterEndpoint: (() => void) | null = null
  private closed = false

  constructor(options: AntigravityGzipRelayOptions = {}) {
    this.sessionId = options.sessionId ?? 'default'
    this.cloudCodeUpstream = new URL(options.cloudCodeUpstream ?? DEFAULT_CLOUD_CODE_UPSTREAM)
    this.geminiApiUpstream = new URL(options.geminiApiUpstream ?? DEFAULT_GEMINI_API_UPSTREAM)
    this.env = options.env ?? process.env
    this.ownsEngine = options.engine === undefined
    this.engine = options.engine ?? new AntigravityIncrementalGzipEngine(options.gzip)
    this.wireBudgetBytes = options.gzip?.wireBudgetBytes ?? DEFAULT_WIRE_BUDGET_BYTES
    const ratio = options.gzip?.wireHighWaterRatio ?? DEFAULT_WIRE_HIGH_WATER_RATIO
    this.wireHighWaterBytes = Math.floor(this.wireBudgetBytes * ratio)
    this.imageTranscoder = options.imageTranscoder
    this.onTelemetry = options.onTelemetry
    this.server = createServer((req, res) => {
      void this.handleRequest(req, res)
    })
  }

  get port(): number {
    return this.boundPort
  }

  get baseUrl(): string {
    if (this.boundPort === 0) {
      throw new Error('AntigravityGzipRelay has not started listening yet')
    }
    return `http://127.0.0.1:${this.boundPort}`
  }

  start(): Promise<string> {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(0, '127.0.0.1', () => {
        this.server.removeListener('error', reject)
        const address = this.server.address() as AddressInfo | null
        if (!address) {
          reject(new Error('AntigravityGzipRelay failed to bind loopback address'))
          return
        }
        this.boundPort = address.port
        this.unregisterEndpoint = antigravityRequestDiagnostics.registerEndpoint(
          this.relayId,
          `127.0.0.1:${this.boundPort}`
        )
        resolve(this.baseUrl)
      })
    })
  }

  close(): Promise<void> {
    if (this.closed) {
      return Promise.resolve()
    }
    this.closed = true
    this.unregisterEndpoint?.()
    this.unregisterEndpoint = null
    this.imageCache.clear()
    if (this.ownsEngine) {
      this.engine.clearAll()
    } else {
      this.engine.clearSession(this.sessionId)
    }
    return new Promise((resolve) => {
      this.server.close(() => resolve())
      this.server.closeAllConnections?.()
    })
  }

  private selectUpstream(reqUrl: string): URL {
    return reqUrl.startsWith('/v1internal') ? this.cloudCodeUpstream : this.geminiApiUpstream
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (
      req.headers.origin !== undefined ||
      !isAllowedHostHeader(req.headers.host, this.boundPort)
    ) {
      res.writeHead(403, { 'content-type': 'text/plain' })
      res.end('Forbidden')
      return
    }
    if (req.headers[ANTIGRAVITY_RELAY_HOP_HEADER] !== undefined) {
      res.writeHead(508, { 'content-type': 'text/plain' })
      res.end('Loop Detected')
      return
    }

    const method = (req.method ?? 'GET').toUpperCase()
    const reqUrl = req.url ?? '/'
    const upstreamBase = this.selectUpstream(reqUrl)
    const targetUrl = joinUpstreamUrl(upstreamBase, reqUrl)
    const contentEncoding = (req.headers['content-encoding'] ?? '').trim().toLowerCase()
    const isPlainPost = method === 'POST' && contentEncoding === ''
    const isGzippedPost = method === 'POST' && contentEncoding === 'gzip'
    const shouldInspectBody = isPlainPost || isGzippedPost

    const requestStartedAt = performance.now()
    let payload: Buffer | null = null
    let inspectedTelemetry: AntigravityRelayTelemetryEvent | null = null
    let recordedDiagnostic = false
    const recordDiagnostic = (status: number | null, outcome: 'ok' | 'error' | 'aborted'): void => {
      if (recordedDiagnostic || !inspectedTelemetry) {
        return
      }
      recordedDiagnostic = true
      antigravityRequestDiagnostics.recordRequest({
        sessionId: inspectedTelemetry.sessionId,
        method: inspectedTelemetry.method,
        rawUrl: inspectedTelemetry.path,
        rawBytes: inspectedTelemetry.rawBytes,
        wireBytes: inspectedTelemetry.wireBytes,
        compressed: inspectedTelemetry.compressed,
        cacheHit: inspectedTelemetry.cacheHit,
        reusedBytes: inspectedTelemetry.reusedBytes,
        compressMs: inspectedTelemetry.durationMs,
        durationMs: Math.max(0, performance.now() - requestStartedAt),
        status,
        outcome
      })
    }
    const headerOverrides: OutgoingHttpHeaders = {
      host: targetUrl.host,
      [ANTIGRAVITY_RELAY_HOP_HEADER]: '1'
    }

    if (shouldInspectBody) {
      let telemetry: AntigravityRelayTelemetryEvent
      try {
        const incomingBody = await readRequestBody(req)
        const result = isGzippedPost
          ? this.inspectGzippedPostBody(incomingBody)
          : this.inspectPlainPostBody(incomingBody)
        payload = result.body
        if (result.compressed) {
          headerOverrides['content-encoding'] = 'gzip'
        }
        headerOverrides['content-length'] = String(result.wireBytes)
        telemetry = {
          ...result,
          sessionId: this.sessionId,
          method,
          path: reqUrl,
          upstreamOrigin: upstreamBase.origin
        }
        inspectedTelemetry = telemetry
      } catch (error) {
        if (!res.headersSent) {
          res.writeHead(413, { 'content-type': 'text/plain' })
          res.end(error instanceof Error ? error.message : 'Payload Too Large')
        }
        return
      }
      // Isolate telemetry observers so a throwing callback never fails or aborts the proxied request.
      try {
        this.onTelemetry?.(telemetry)
      } catch {
        // Ignore observer failure.
      }
      for (const listener of telemetryListeners) {
        try {
          listener(telemetry)
        } catch {
          // Ignore observer failure.
        }
      }
    }

    const upstreamHeaders = filterHeaders(req.headers, headerOverrides)
    const upstreamReq = openRelayUpstreamRequest(
      { targetUrl, method, headers: upstreamHeaders, env: this.env },
      (upstreamRes) => {
        const statusCode = upstreamRes.statusCode ?? 502
        const responseHeaders = filterHeaders(upstreamRes.headers, {})
        res.writeHead(statusCode, responseHeaders)
        res.flushHeaders?.()
        upstreamRes.once('end', () => {
          recordDiagnostic(statusCode, statusCode >= 400 ? 'error' : 'ok')
        })
        upstreamRes.once('error', () => {
          recordDiagnostic(statusCode, 'error')
        })
        // Stream SSE and regular responses chunk-by-chunk with zero buffering.
        upstreamRes.pipe(res)
      }
    )

    upstreamReq.on('error', (error) => {
      recordDiagnostic(502, 'error')
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'text/plain' })
        res.end(`Upstream relay error: ${error.message}`)
      } else {
        res.destroy(error)
      }
    })

    req.once('aborted', () => {
      recordDiagnostic(null, 'aborted')
      upstreamReq.destroy()
    })
    res.once('close', () => {
      if (!res.writableEnded) {
        recordDiagnostic(null, 'aborted')
        upstreamReq.destroy()
      }
    })

    if (payload !== null) {
      upstreamReq.end(payload)
    } else {
      req.pipe(upstreamReq)
    }
  }

  private buildGzipResult(
    body: Buffer,
    rawBytes: number,
    startedAt: number,
    nearWireBudget: boolean
  ): IncrementalGzipResult {
    return {
      compressed: true,
      body,
      rawBytes,
      wireBytes: body.length,
      cacheHit: false,
      reusedBytes: 0,
      durationMs: performance.now() - startedAt,
      nearWireBudget,
      wireBudgetBytes: this.wireBudgetBytes
    }
  }

  private inspectPlainPostBody(rawBody: Buffer): IncrementalGzipResult {
    const startedAt = performance.now()
    const sanitized = sanitizeAntigravityFunctionResponseParts(rawBody)
    const effectiveRawBody = sanitized.sanitized ? sanitized.rawBody : rawBody
    const result = this.engine.compress(this.sessionId, effectiveRawBody)
    if (!result.nearWireBudget) {
      return result
    }
    const optimized = optimizeAntigravityImagePayload(effectiveRawBody, {
      targetWireBytes: this.wireHighWaterBytes,
      transcoder: this.imageTranscoder,
      cache: this.imageCache
    })
    if (
      !optimized.optimized ||
      (optimized.sanitizedParts === 0 && optimized.gzipBody.length >= result.wireBytes)
    ) {
      return result
    }
    return this.buildGzipResult(
      optimized.gzipBody,
      effectiveRawBody.length,
      startedAt,
      optimized.imagesPruned > 0 || optimized.gzipBody.length >= this.wireHighWaterBytes
    )
  }

  private inspectGzippedPostBody(gzipBody: Buffer): IncrementalGzipResult {
    const startedAt = performance.now()
    const wireBytes = gzipBody.length
    const isNearBudget = wireBytes >= this.wireHighWaterBytes
    let decompressed: Buffer
    try {
      decompressed = gunzipSync(gzipBody, { maxOutputLength: MAX_REQUEST_BODY_BYTES })
    } catch {
      return this.buildGzipResult(gzipBody, wireBytes, startedAt, isNearBudget)
    }
    if (!isNearBudget) {
      const sanitized = sanitizeAntigravityFunctionResponseParts(decompressed)
      if (!sanitized.sanitized) {
        return this.buildGzipResult(gzipBody, decompressed.length, startedAt, false)
      }
      const recompressed = gzipSync(sanitized.rawBody, { level: 6 })
      return this.buildGzipResult(
        recompressed,
        sanitized.rawBody.length,
        startedAt,
        recompressed.length >= this.wireHighWaterBytes
      )
    }
    const optimized = optimizeAntigravityImagePayload(decompressed, {
      targetWireBytes: this.wireHighWaterBytes,
      transcoder: this.imageTranscoder,
      cache: this.imageCache
    })
    if (
      optimized.optimized &&
      (optimized.sanitizedParts > 0 || optimized.gzipBody.length < wireBytes)
    ) {
      return this.buildGzipResult(
        optimized.gzipBody,
        decompressed.length,
        startedAt,
        optimized.imagesPruned > 0 || optimized.gzipBody.length >= this.wireHighWaterBytes
      )
    }
    return this.buildGzipResult(gzipBody, decompressed.length, startedAt, true)
  }
}
