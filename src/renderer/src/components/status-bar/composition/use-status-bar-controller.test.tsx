// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyRateLimitState } from '../../../../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import type {
  ProviderRateLimits,
  RateLimitState
} from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'

const mocks = vi.hoisted(() => {
  const state: {
    rateLimits: RateLimitState | null
    remoteOwner: { environmentId: string | null; label: string } | null
    statusBarUsageMode: 'compact' | 'verbose'
    refreshOnOwnerReturn: ReturnType<typeof vi.fn<() => Promise<void>>>
    ensureDetectedAgents: ReturnType<typeof vi.fn<() => Promise<void>>>
    recordFeatureInteraction: ReturnType<typeof vi.fn>
  } = {
    rateLimits: null,
    remoteOwner: null,
    statusBarUsageMode: 'compact',
    refreshOnOwnerReturn: vi.fn<() => Promise<void>>(async () => undefined),
    ensureDetectedAgents: vi.fn<() => Promise<void>>(async () => undefined),
    recordFeatureInteraction: vi.fn()
  }
  return state
})

vi.mock('@/lib/keyboard/with-shortcut-hint', () => ({
  useFloatingWorkspaceShortcutLabel: () => ''
}))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))
vi.mock('../usage/use-usage-host-options', () => ({
  useUsageMachine: () => ({
    pickedHostId: null,
    followHostId: 'local',
    followLabel: 'Local',
    shownHostId: 'local',
    shownLabel: 'Local',
    hasOtherMachines: false
  })
}))
vi.mock('../usage/use-owner-usage-rate-limits', () => ({
  getUsageOwnerHostScope: (owner: unknown) => (owner ? null : { kind: 'local' }),
  useOwnerUsageRateLimits: () => ({
    owner: null,
    rateLimits: mocks.rateLimits,
    accounts: null,
    remoteOwner: mocks.remoteOwner,
    refreshRemote: null
  })
}))
vi.mock('../usage/UsageRefreshButton', () => ({
  useProviderUsageRefresh: () => ({
    handleRefreshProvider: vi.fn(async () => undefined),
    isProviderRefreshing: () => false
  })
}))
vi.mock('@/store/actions', () => ({
  appStoreActions: {
    refreshRateLimits: vi.fn(async () => undefined),
    refreshProviderUsage: vi.fn(async () => undefined),
    openSettingsTarget: vi.fn(),
    openSettingsPage: vi.fn(),
    recordFeatureInteraction: mocks.recordFeatureInteraction,
    ensureDetectedAgents: mocks.ensureDetectedAgents,
    toggleStatusBarItem: vi.fn(),
    refreshDetectedAgents: vi.fn(async () => undefined)
  }
}))
vi.mock('../../../store/index', () => ({
  useAppStore: (selector: (state: unknown) => unknown) =>
    selector({
      rateLimits: mocks.rateLimits,
      settings: { claudeManagedAccounts: [] },
      usagePercentageDisplay: 'remaining',
      statusBarUsageMode: mocks.statusBarUsageMode,
      statusBarVisible: true,
      statusBarItems: ['claude'],
      detectedAgentIds: ['claude'],
      usageEmptyStateDismissed: false,
      floatingWorkspaces: []
    })
}))
vi.mock('../../../store/workspaces/floating/floating-workspace-unread-selector', () => ({
  selectFloatingWorkspaceHasUnread: () => false
}))

const { useStatusBarController } = await import('./use-status-bar-controller')

function claudeSnapshot(status: ProviderRateLimits['status']): RateLimitState {
  return createEmptyRateLimitState({
    claude: {
      provider: 'claude',
      status,
      session: null,
      weekly: null,
      updatedAt: 1,
      error: status === 'error' ? 'Upstream quota request timed out (8s)' : null,
      upstreamQuota: {
        source: 'AI PDU Coding',
        scope: 'AI PDU',
        used: 480.09,
        limit: 1000,
        usedPercent: 48.009
      }
    }
  })
}

describe('useStatusBarController compact usage menu refresh', () => {
  beforeEach(() => {
    mocks.rateLimits = claudeSnapshot('error')
    mocks.remoteOwner = null
    mocks.statusBarUsageMode = 'compact'
    mocks.refreshOnOwnerReturn.mockReset().mockResolvedValue(undefined)
    mocks.recordFeatureInteraction.mockReset()
    Object.assign(window, {
      api: { rateLimits: { refreshOnOwnerReturn: mocks.refreshOnOwnerReturn } }
    })
  })
  afterEach(() => cleanup())

  it('calls refreshOnOwnerReturn when opening the menu in compact mode with an errored provider', () => {
    const { result } = renderHook(() => useStatusBarController(false))
    expect(result.current?.statusBarUsageMode).toBe('compact')

    act(() => {
      result.current?.handleUsageMenuOpenChange(true)
    })
    expect(mocks.refreshOnOwnerReturn).toHaveBeenCalledTimes(1)

    act(() => {
      result.current?.handleUsageMenuOpenChange(false)
    })
    expect(mocks.refreshOnOwnerReturn).toHaveBeenCalledTimes(1)
  })

  it('does not call refreshOnOwnerReturn when all visible providers are healthy or host is remote', () => {
    mocks.rateLimits = claudeSnapshot('ok')
    const healthy = renderHook(() => useStatusBarController(false))
    act(() => {
      healthy.result.current?.handleUsageMenuOpenChange(true)
    })
    expect(mocks.refreshOnOwnerReturn).not.toHaveBeenCalled()
    healthy.unmount()

    mocks.rateLimits = claudeSnapshot('error')
    mocks.remoteOwner = { environmentId: 'env-1', label: 'Remote' }
    const remote = renderHook(() => useStatusBarController(false))
    act(() => {
      remote.result.current?.handleUsageMenuOpenChange(true)
    })
    expect(mocks.refreshOnOwnerReturn).not.toHaveBeenCalled()
  })
})
