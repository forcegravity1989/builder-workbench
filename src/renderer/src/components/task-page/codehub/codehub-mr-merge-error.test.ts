import { describe, expect, it, vi } from 'vitest'

// The helper only reads the fallback; keep i18n out of the unit environment like the sibling tests do.
vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string) => fallback
}))

import {
  formatCodeHubMergeError,
  isCodeHubE2eMergeBlock,
  stripCodeHubIpcNoise
} from './codehub-mr-merge-error'

// Guards the error classification and unwrapping, not the exact copy: E2E-gate refusals route to
// the dedicated branch (identified by its code), everything else keeps the cleaned server detail.

describe('isCodeHubE2eMergeBlock', () => {
  it('matches the code and the ticket-status wording, and ignores other failures', () => {
    expect(isCodeHubE2eMergeBlock('... (CH.00405181)')).toBe(true)
    expect(
      isCodeHubE2eMergeBlock(
        'Sorry, your E2E tickets status are not satisfied. Please recheck or recorrelate your E2E tickets.'
      )
    ).toBe(true)
    expect(isCodeHubE2eMergeBlock('error: HTTP 500: pipeline failed')).toBe(false)
  })
})

describe('stripCodeHubIpcNoise', () => {
  it('drops the Electron IPC wrapper, passes bare runtime-RPC errors through, and keeps multiline detail', () => {
    expect(
      stripCodeHubIpcNoise(
        new Error("Error invoking remote method 'codehub:mergeMr': Error: error: HTTP 500: boom")
      )
    ).toBe('error: HTTP 500: boom')
    expect(stripCodeHubIpcNoise(new Error('Repository remote is not CodeHub'))).toBe(
      'Repository remote is not CodeHub'
    )
    expect(stripCodeHubIpcNoise(new Error('line one\nline two'))).toBe('line one\nline two')
    // Wrapper-only messages must not leak the wrapper back into the toast.
    expect(
      stripCodeHubIpcNoise(new Error("Error invoking remote method 'codehub:mergeMr': Error:"))
    ).toBe('')
  })
})

describe('formatCodeHubMergeError', () => {
  it('routes the E2E refusal to actionable copy for wrapped, bare, and string inputs', () => {
    const wrapped = formatCodeHubMergeError(
      new Error(
        "Error invoking remote method 'codehub:mergeMr': Error: error: HTTP 409: Exception occurred while merge: Sorry, your E2E tickets status are not satisfied. Please recheck or recorrelate your E2E tickets. (CH.00405181)"
      )
    )
    // A bare runtime-RPC error carries the same server text without the IPC wrapper.
    const bare = formatCodeHubMergeError(
      new Error(
        'Sorry, your E2E tickets status are not satisfied. Please recheck or recorrelate your E2E tickets. (CH.00405181)'
      )
    )
    const asString = formatCodeHubMergeError(
      'Sorry, your E2E tickets status are not satisfied. (CH.00405181)'
    )
    for (const message of [wrapped, bare, asString]) {
      expect(message).toContain('CH.00405181')
      expect(message).not.toContain('Error invoking remote method')
      expect(message).not.toContain('Exception occurred while merge')
    }
    expect(wrapped).toBe(bare)
  })

  it('cleans other failures and falls back when the error carries no text', () => {
    const message = formatCodeHubMergeError(
      new Error(
        "Error invoking remote method 'codehub:mergeMr': Error: error: HTTP 500: pipeline failed"
      )
    )
    expect(message).toBe('error: HTTP 500: pipeline failed')
    expect(formatCodeHubMergeError(null)).toBe('Merge request failed')
    expect(formatCodeHubMergeError(undefined)).toBe('Merge request failed')
  })
})
