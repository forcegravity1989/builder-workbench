import { describe, expect, it } from 'vitest'
import {
  AntigravityRequestDiagnosticsStore,
  sanitizeDiagnosticPath
} from './antigravity-request-diagnostics'

const defaultStatus = {
  relayEnabled: true,
  envRelayOverride: false,
  autoCompactTokens: 450_000,
  envAutoCompactOverride: false
}

describe('sanitizeDiagnosticPath', () => {
  it('strips query parameters and hashes so API keys or tokens never enter diagnostics', () => {
    expect(
      sanitizeDiagnosticPath('/v1beta/models/gemini:streamGenerateContent?key=AIzaSecret&alt=sse')
    ).toBe('/v1beta/models/gemini:streamGenerateContent')
    expect(sanitizeDiagnosticPath('/v1internal:streamGenerateContent#frag')).toBe(
      '/v1internal:streamGenerateContent'
    )
    expect(sanitizeDiagnosticPath('   ')).toBe('/')
  })
})

describe('AntigravityRequestDiagnosticsStore', () => {
  it('aggregates request compression, Z_FULL_FLUSH cache hits, and auto-compact metrics', () => {
    const store = new AntigravityRequestDiagnosticsStore(5)
    const unregister = store.registerEndpoint('relay-1', '127.0.0.1:43210')

    store.recordRequest({
      time: 1000,
      sessionId: 'sess-1',
      method: 'post',
      rawUrl: '/v1internal:streamGenerateContent?key=secret-token',
      rawBytes: 100_000,
      wireBytes: 20_000,
      compressed: true,
      cacheHit: false,
      reusedBytes: 0,
      compressMs: 4.2,
      durationMs: 320.4,
      status: 200,
      outcome: 'ok'
    })
    store.recordRequest({
      time: 2000,
      sessionId: 'sess-1',
      method: 'POST',
      rawUrl: '/v1internal:streamGenerateContent',
      rawBytes: 120_000,
      wireBytes: 24_000,
      compressed: true,
      cacheHit: true,
      reusedBytes: 98_000,
      compressMs: 1.1,
      durationMs: 280.6,
      status: 200,
      outcome: 'ok'
    })
    store.recordAutoCompact({
      time: 3000,
      sessionId: 'sess-1',
      reason: 'tokens',
      phase: 'turn-end',
      usedTokens: 460_000,
      wireBytes: 24_000,
      durationMs: 1450,
      outcome: 'compacted'
    })
    store.recordAutoCompact({
      time: 4000,
      sessionId: 'sess-1',
      reason: 'wire-budget',
      phase: 'before-send',
      usedTokens: null,
      wireBytes: 900_000,
      durationMs: 500,
      outcome: 'failed'
    })

    const snap = store.snapshot(defaultStatus)
    expect(snap.activeEndpoints).toEqual(['127.0.0.1:43210'])
    expect(snap.summary).toEqual({
      totalRequests: 2,
      totalRawBytes: 220_000,
      totalWireBytes: 44_000,
      savedBytes: 176_000,
      compressionRatio: 0.2,
      cacheHits: 1,
      cacheReusedBytes: 98_000,
      autoCompactCount: 2,
      autoCompactSucceededCount: 1
    })
    // Newest first and query string stripped.
    expect(snap.records).toHaveLength(4)
    expect(snap.records[0]?.kind).toBe('auto-compact')
    expect(snap.records[3]).toMatchObject({
      kind: 'request',
      method: 'POST',
      path: '/v1internal:streamGenerateContent'
    })

    unregister()
    expect(store.snapshot(defaultStatus).activeEndpoints).toEqual([])
  })

  it('enforces ring buffer capacity and clears counters while keeping active endpoints', () => {
    const store = new AntigravityRequestDiagnosticsStore(2)
    store.registerEndpoint('relay-1', '127.0.0.1:50001')

    for (let i = 1; i <= 4; i += 1) {
      store.recordRequest({
        time: i * 1000,
        sessionId: 'sess-1',
        method: 'POST',
        rawUrl: `/v1internal:turn-${i}`,
        rawBytes: 10_000,
        wireBytes: 2_000,
        compressed: true,
        cacheHit: true,
        reusedBytes: 8_000,
        compressMs: 1,
        durationMs: 50,
        status: 200,
        outcome: 'ok'
      })
    }

    const beforeClear = store.snapshot(defaultStatus)
    expect(beforeClear.records).toHaveLength(2)
    expect(beforeClear.records[0]?.kind === 'request' && beforeClear.records[0].path).toBe(
      '/v1internal:turn-4'
    )
    expect(beforeClear.summary.totalRequests).toBe(4)

    store.clear()
    const afterClear = store.snapshot(defaultStatus)
    expect(afterClear.records).toEqual([])
    expect(afterClear.summary.totalRequests).toBe(0)
    expect(afterClear.summary.compressionRatio).toBeNull()
    expect(afterClear.activeEndpoints).toEqual(['127.0.0.1:50001'])
  })
})
