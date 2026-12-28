import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { resolveAntigravityAutoCompactTokenThreshold } from '../antigravity/antigravity-auto-compact'
import { isAntigravityGzipRelayEnabled } from '../antigravity/antigravity-gzip-relay'
import { AntigravityRequestDiagnosticsStore } from '../antigravity/antigravity-request-diagnostics'
import { resetConfiguredAntigravityRequestOptimizerState } from '../antigravity/antigravity-request-optimizer-config'
import {
  createAntigravityRequestOptimizerHandlers,
  type AntigravityOptimizerSettingsStore
} from './antigravity-request-optimizer-ipc'

function createMemoryStore(
  initial?: GlobalSettings['antigravityRequestOptimizer']
): AntigravityOptimizerSettingsStore & {
  saved: GlobalSettings['antigravityRequestOptimizer']
  updateSpy: ReturnType<typeof vi.fn>
} {
  let saved = initial
  const updateSpy = vi.fn(async (patch: Partial<GlobalSettings>) => {
    if ('antigravityRequestOptimizer' in patch) {
      saved = patch.antigravityRequestOptimizer
    }
  })
  return {
    get saved() {
      return saved
    },
    updateSpy,
    getSettings: () => ({ antigravityRequestOptimizer: saved }),
    updateSettingsAndFlush: updateSpy
  }
}

afterEach(() => {
  resetConfiguredAntigravityRequestOptimizerState()
})

describe('createAntigravityRequestOptimizerHandlers', () => {
  it('reads defaults, persists validated patches, and drives runtime relay/auto-compact config', async () => {
    const store = createMemoryStore()
    const diagnosticsStore = new AntigravityRequestDiagnosticsStore()
    const handlers = createAntigravityRequestOptimizerHandlers(store, {
      diagnosticsStore,
      env: {}
    })

    expect(handlers.read()).toEqual({ enabled: true, autoCompactTokens: 450_000 })
    expect(isAntigravityGzipRelayEnabled({})).toBe(true)
    expect(resolveAntigravityAutoCompactTokenThreshold({})).toBe(450_000)

    const updated = await handlers.apply({ autoCompactTokens: 220_000 })
    expect(updated).toEqual({ enabled: true, autoCompactTokens: 220_000 })
    expect(store.saved).toEqual({ enabled: true, autoCompactTokens: 220_000 })
    expect(resolveAntigravityAutoCompactTokenThreshold({})).toBe(220_000)

    await handlers.apply({ autoCompactTokens: 0 })
    expect(resolveAntigravityAutoCompactTokenThreshold({})).toBe(0)

    await handlers.apply({ enabled: false })
    expect(isAntigravityGzipRelayEnabled({})).toBe(false)
    // When relay is disabled and no env token override is set, direct safety threshold (130K) applies.
    expect(resolveAntigravityAutoCompactTokenThreshold({})).toBe(130_000)
  })

  it('preserves explicit env var override precedence over persisted app settings', async () => {
    const store = createMemoryStore({ enabled: false, autoCompactTokens: 220_000 })
    const diagnosticsStore = new AntigravityRequestDiagnosticsStore()
    const env = {
      MONICA_ANTIGRAVITY_GZIP_RELAY: '1',
      MONICA_ANTIGRAVITY_AUTO_COMPACT_TOKENS: '600000'
    }
    const handlers = createAntigravityRequestOptimizerHandlers(store, {
      diagnosticsStore,
      env
    })

    expect(isAntigravityGzipRelayEnabled(env)).toBe(true)
    expect(resolveAntigravityAutoCompactTokenThreshold(env)).toBe(600_000)

    const snap = handlers.diagnostics()
    expect(snap.relayEnabled).toBe(true)
    expect(snap.envRelayOverride).toBe(true)
    expect(snap.autoCompactTokens).toBe(600_000)
    expect(snap.envAutoCompactOverride).toBe(true)
  })

  it('rejects out-of-range patches and clears diagnostics via IPC handler', async () => {
    const store = createMemoryStore()
    const diagnosticsStore = new AntigravityRequestDiagnosticsStore()
    const handlers = createAntigravityRequestOptimizerHandlers(store, {
      diagnosticsStore,
      env: {}
    })

    await expect(handlers.apply({ autoCompactTokens: 1000 })).rejects.toThrow()
    await expect(handlers.apply({})).rejects.toThrow()

    diagnosticsStore.recordRequest({
      sessionId: 'sess-a',
      method: 'POST',
      rawUrl: '/v1internal:streamGenerateContent',
      rawBytes: 80_000,
      wireBytes: 16_000,
      compressed: true,
      cacheHit: true,
      reusedBytes: 60_000,
      compressMs: 2,
      durationMs: 120,
      status: 200,
      outcome: 'ok'
    })
    expect(handlers.diagnostics().summary.totalRequests).toBe(1)

    const cleared = handlers.clearDiagnostics()
    expect(cleared.summary.totalRequests).toBe(0)
    expect(cleared.records).toEqual([])
  })
})
