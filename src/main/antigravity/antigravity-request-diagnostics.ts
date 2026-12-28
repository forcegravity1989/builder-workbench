// In-memory diagnostics ring buffer for the Antigravity gzip relay and auto-compact coordinator.
// Stores only metadata (sanitized pathname without query parameters, byte sizes, compression
// ratios, timings, HTTP status codes, and auto-compact outcomes) — never request/response bodies,
// headers, API keys, or credentials.

import type {
  AntigravityOptimizerCompactRecord,
  AntigravityOptimizerDiagnosticRecord,
  AntigravityOptimizerDiagnostics,
  AntigravityOptimizerDiagnosticsSummary,
  AntigravityOptimizerRequestRecord
} from '../../shared/workbench/antigravity-request-optimizer'

const DEFAULT_MAX_RECORDS = 200
const MAX_PATH_LENGTH = 256
const MAX_SESSION_ID_LENGTH = 128

export type AntigravityDiagnosticsStatusContext = {
  relayEnabled: boolean
  envRelayOverride: boolean
  autoCompactTokens: number
  envAutoCompactOverride: boolean
}

export type RecordAntigravityRelayRequestInput = {
  time?: number
  sessionId: string
  method: string
  rawUrl: string
  rawBytes: number
  wireBytes: number
  compressed: boolean
  cacheHit: boolean
  reusedBytes: number
  compressMs: number
  durationMs: number
  status: number | null
  outcome: 'ok' | 'error' | 'aborted'
}

export type RecordAntigravityAutoCompactInput = {
  time?: number
  sessionId: string
  reason: 'tokens' | 'wire-budget'
  phase: 'turn-end' | 'before-send'
  usedTokens: number | null
  wireBytes: number | null
  durationMs: number
  outcome: 'compacted' | 'failed'
}

/** Strip query string and hash so API keys or tokens in URL params never enter diagnostics. */
export function sanitizeDiagnosticPath(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return '/'
  }
  const withoutQuery = trimmed.split(/[?#]/, 1)[0] ?? '/'
  const normalized = withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`
  return normalized.length > MAX_PATH_LENGTH ? normalized.slice(0, MAX_PATH_LENGTH) : normalized
}

function sanitizeSessionId(sessionId: string): string {
  const trimmed = sessionId.trim()
  if (!trimmed) {
    return 'default'
  }
  return trimmed.length > MAX_SESSION_ID_LENGTH ? trimmed.slice(0, MAX_SESSION_ID_LENGTH) : trimmed
}

function clampNonNegativeInt(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0
}

function clampNonNegativeDuration(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.round(value * 10) / 10 : 0
}

export class AntigravityRequestDiagnosticsStore {
  private readonly maxRecords: number
  private readonly activeEndpoints = new Map<string, string>()
  private records: AntigravityOptimizerDiagnosticRecord[] = []
  private nextId = 1
  private totalRequests = 0
  private totalRawBytes = 0
  private totalWireBytes = 0
  private cacheHits = 0
  private cacheReusedBytes = 0
  private autoCompactCount = 0
  private autoCompactSucceededCount = 0

  constructor(maxRecords: number = DEFAULT_MAX_RECORDS) {
    this.maxRecords = Math.max(1, Math.trunc(maxRecords))
  }

  registerEndpoint(relayId: string, endpoint: string): () => void {
    this.activeEndpoints.set(relayId, endpoint)
    return () => {
      if (this.activeEndpoints.get(relayId) === endpoint) {
        this.activeEndpoints.delete(relayId)
      }
    }
  }

  recordRequest(input: RecordAntigravityRelayRequestInput): AntigravityOptimizerRequestRecord {
    const rawBytes = clampNonNegativeInt(input.rawBytes)
    const wireBytes = clampNonNegativeInt(input.wireBytes)
    const reusedBytes = clampNonNegativeInt(input.reusedBytes)

    this.totalRequests += 1
    this.totalRawBytes += rawBytes
    this.totalWireBytes += wireBytes
    if (input.cacheHit) {
      this.cacheHits += 1
      this.cacheReusedBytes += reusedBytes
    }

    const record: AntigravityOptimizerRequestRecord = {
      kind: 'request',
      id: this.nextId++,
      time: clampNonNegativeInt(input.time ?? Date.now()),
      sessionId: sanitizeSessionId(input.sessionId),
      method: input.method.toUpperCase().slice(0, 16),
      path: sanitizeDiagnosticPath(input.rawUrl),
      rawBytes,
      wireBytes,
      compressed: input.compressed,
      cacheHit: input.cacheHit,
      reusedBytes,
      compressMs: clampNonNegativeDuration(input.compressMs),
      durationMs: clampNonNegativeDuration(input.durationMs),
      status:
        input.status !== null && Number.isFinite(input.status) ? Math.trunc(input.status) : null,
      outcome: input.outcome
    }
    this.pushRecord(record)
    return record
  }

  recordAutoCompact(input: RecordAntigravityAutoCompactInput): AntigravityOptimizerCompactRecord {
    this.autoCompactCount += 1
    if (input.outcome === 'compacted') {
      this.autoCompactSucceededCount += 1
    }

    const record: AntigravityOptimizerCompactRecord = {
      kind: 'auto-compact',
      id: this.nextId++,
      time: clampNonNegativeInt(input.time ?? Date.now()),
      sessionId: sanitizeSessionId(input.sessionId),
      reason: input.reason,
      phase: input.phase,
      usedTokens: input.usedTokens !== null ? clampNonNegativeInt(input.usedTokens) : null,
      wireBytes: input.wireBytes !== null ? clampNonNegativeInt(input.wireBytes) : null,
      durationMs: clampNonNegativeDuration(input.durationMs),
      outcome: input.outcome
    }
    this.pushRecord(record)
    return record
  }

  clear(): void {
    this.records = []
    this.totalRequests = 0
    this.totalRawBytes = 0
    this.totalWireBytes = 0
    this.cacheHits = 0
    this.cacheReusedBytes = 0
    this.autoCompactCount = 0
    this.autoCompactSucceededCount = 0
  }

  snapshot(status: AntigravityDiagnosticsStatusContext): AntigravityOptimizerDiagnostics {
    const savedBytes = Math.max(0, this.totalRawBytes - this.totalWireBytes)
    const compressionRatio =
      this.totalRawBytes > 0
        ? Math.round((this.totalWireBytes / this.totalRawBytes) * 10_000) / 10_000
        : null
    const summary: AntigravityOptimizerDiagnosticsSummary = {
      totalRequests: this.totalRequests,
      totalRawBytes: this.totalRawBytes,
      totalWireBytes: this.totalWireBytes,
      savedBytes,
      compressionRatio,
      cacheHits: this.cacheHits,
      cacheReusedBytes: this.cacheReusedBytes,
      autoCompactCount: this.autoCompactCount,
      autoCompactSucceededCount: this.autoCompactSucceededCount
    }
    return {
      relayEnabled: status.relayEnabled,
      envRelayOverride: status.envRelayOverride,
      autoCompactTokens: status.autoCompactTokens,
      envAutoCompactOverride: status.envAutoCompactOverride,
      activeEndpoints: [...this.activeEndpoints.values()],
      summary,
      records: this.records.toReversed()
    }
  }

  private pushRecord(record: AntigravityOptimizerDiagnosticRecord): void {
    this.records.push(record)
    if (this.records.length > this.maxRecords) {
      this.records.splice(0, this.records.length - this.maxRecords)
    }
  }
}

export const antigravityRequestDiagnostics = new AntigravityRequestDiagnosticsStore()
