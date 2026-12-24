// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AntigravityOptimizerDiagnostics,
  AntigravityRequestOptimizerApi,
  AntigravityRequestOptimizerState
} from '../../../../../../shared/workbench/antigravity-request-optimizer'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AntigravityRequestOptimizationSetting } from '@/workbench/settings/AntigravityRequestOptimizationSetting'

function sampleDiagnostics(): AntigravityOptimizerDiagnostics {
  return {
    relayEnabled: true,
    envRelayOverride: false,
    autoCompactTokens: 450_000,
    envAutoCompactOverride: false,
    activeEndpoints: ['127.0.0.1:54321'],
    summary: {
      totalRequests: 2,
      totalRawBytes: 300_000,
      totalWireBytes: 60_000,
      savedBytes: 240_000,
      compressionRatio: 0.2,
      cacheHits: 1,
      cacheReusedBytes: 140_000,
      autoCompactCount: 1,
      autoCompactSucceededCount: 1
    },
    records: [
      {
        kind: 'auto-compact',
        id: 2,
        time: 1_700_000_002_000,
        sessionId: 'sess-1',
        reason: 'tokens',
        phase: 'turn-end',
        usedTokens: 455_000,
        wireBytes: 30_000,
        durationMs: 1200,
        outcome: 'compacted'
      },
      {
        kind: 'request',
        id: 1,
        time: 1_700_000_001_000,
        sessionId: 'sess-1',
        method: 'POST',
        path: '/v1internal:streamGenerateContent',
        rawBytes: 150_000,
        wireBytes: 30_000,
        compressed: true,
        cacheHit: true,
        reusedBytes: 140_000,
        compressMs: 1.5,
        durationMs: 240,
        status: 200,
        outcome: 'ok'
      }
    ]
  }
}

describe('AntigravityRequestOptimizationSetting', () => {
  let state: AntigravityRequestOptimizerState
  let diagnostics: AntigravityOptimizerDiagnostics
  let api: AntigravityRequestOptimizerApi

  beforeEach(() => {
    state = { enabled: true, autoCompactTokens: 450_000 }
    diagnostics = sampleDiagnostics()
    api = {
      read: vi.fn(async () => ({ ...state })),
      apply: vi.fn(async (patch) => {
        state = { ...state, ...patch }
        return { ...state }
      }),
      diagnostics: vi.fn(async () => diagnostics),
      clearDiagnostics: vi.fn(async () => {
        diagnostics = {
          ...diagnostics,
          summary: {
            totalRequests: 0,
            totalRawBytes: 0,
            totalWireBytes: 0,
            savedBytes: 0,
            compressionRatio: null,
            cacheHits: 0,
            cacheReusedBytes: 0,
            autoCompactCount: 0,
            autoCompactSucceededCount: 0
          },
          records: []
        }
        return diagnostics
      })
    }
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { antigravityRequestOptimizer: api }
    })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllEnvs()
  })

  it('loads settings, switches auto-compact presets, saves custom threshold, and toggles relay', async () => {
    vi.stubEnv('VITE_WORKBENCH_SHELL', '1')
    render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <AntigravityRequestOptimizationSetting />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )

    await waitFor(() => {
      expect(screen.getByRole('radio', { name: '220K' })).toBeTruthy()
    })

    // Switch to 220K preset
    fireEvent.click(screen.getByRole('radio', { name: '220K' }))
    await waitFor(() => {
      expect(api.apply).toHaveBeenCalledWith({ autoCompactTokens: 220_000 })
    })

    // Switch to Off and verify 1 MB wire-budget fallback notice appears
    fireEvent.click(screen.getByRole('radio', { name: 'Off' }))
    await waitFor(() => {
      expect(api.apply).toHaveBeenCalledWith({ autoCompactTokens: 0 })
    })
    expect(screen.getByText(/1 MB wire-budget fallback/i)).toBeTruthy()

    // Switch to Custom, verify out-of-range validation, then enter 320K and save
    fireEvent.click(screen.getByRole('radio', { name: 'Custom' }))
    const input = screen.getByLabelText('Custom auto-compact threshold')
    fireEvent.change(input, { target: { value: '10' } })
    expect(screen.getByText(/between 50K and 2000K/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()

    fireEvent.change(input, { target: { value: '320' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(api.apply).toHaveBeenCalledWith({ autoCompactTokens: 320_000 })
    })

    // Toggle master switch off
    fireEvent.click(screen.getByRole('switch'))
    await waitFor(() => {
      expect(api.apply).toHaveBeenCalledWith({ enabled: false })
    })
    vi.mocked(api.apply).mockClear()
    const toggle = screen.getByRole('switch')
    fireEvent.click(toggle)
    expect(await screen.findByText(/This feature poses a security risk/)).toBeTruthy()
    expect(api.apply).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByText(/This feature poses a security risk/)).toBeNull())
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(api.apply).not.toHaveBeenCalled()
    fireEvent.click(toggle)
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(api.apply).toHaveBeenCalledWith({ enabled: true }))
    expect(api.apply).toHaveBeenCalledTimes(1)
  })

  it('opens request diagnostics modal, renders metrics and records, and supports refresh and clear', async () => {
    render(
      <TooltipProvider>
        <AntigravityRequestOptimizationSetting />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'View diagnostics' })).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: 'View diagnostics' }))

    await waitFor(() => {
      expect(screen.getByText('127.0.0.1:54321')).toBeTruthy()
    })
    expect(screen.getByText('/v1internal:streamGenerateContent')).toBeTruthy()
    expect(screen.getByText('Z_FULL_FLUSH')).toBeTruthy()
    expect(screen.getByText('Compacted')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => {
      expect(vi.mocked(api.diagnostics).mock.calls.length).toBeGreaterThanOrEqual(2)
    })

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    await waitFor(() => {
      expect(api.clearDiagnostics).toHaveBeenCalledTimes(1)
    })
    expect(
      screen.getByText('No Antigravity relay requests or auto-compact events recorded yet.')
    ).toBeTruthy()
  })
})
