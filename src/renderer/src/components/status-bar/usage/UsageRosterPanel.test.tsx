// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import zh from '@/i18n/locales/zh.json'
import { TranslationScopeProvider } from '@/i18n/translation-scope-provider'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '../../ui/dropdown-menu'
import { TooltipProvider } from '../../ui/tooltip'
import { ProviderPanel } from './provider-usage-panel'
import { UsageRosterPanel } from './UsageRosterPanel'
import { sortUsageRosterProviders } from './usage-headline-sections'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'

vi.mock('./usage-meter', () => ({
  UsageDisplayToggle: () => null,
  UsageBar: () => null,
  UsageValue: () => null
}))
afterEach(cleanup)

it('does not mount account drill-ins while the owner cannot provide account actions', () => {
  function Panel({ available }: { available: boolean }) {
    return (
      <TooltipProvider>
        <DropdownMenu open>
          <DropdownMenuTrigger>Usage</DropdownMenuTrigger>
          <DropdownMenuContent>
            <UsageRosterPanel
              providers={[
                {
                  provider: 'claude',
                  status: 'error',
                  session: null,
                  weekly: null,
                  error: 'Unavailable',
                  updatedAt: 1,
                  usageMetadata: { unverifiableOwner: true }
                }
              ]}
              display="used"
              statusBarUsageMode="verbose"
              actionsAvailable={available}
              isRefreshing={false}
              onRefresh={() => {}}
              onOpenProvider={() => {}}
              onSignIn={() => {}}
              canSignIn={() => false}
              onManageAccounts={() => {}}
              onUsageDetails={() => {}}
              renderRow={() => <button>Host account drill-in</button>}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </TooltipProvider>
    )
  }
  const { rerender } = render(<Panel available={false} />)
  expect(screen.queryByRole('button', { name: 'Host account drill-in' })).toBeNull()
  rerender(<Panel available />)
  expect(screen.getByRole('button', { name: 'Host account drill-in' })).toBeTruthy()
})

it('sorts readings worst-first and places error and placeholder chips at the end', () => {
  const reading = (
    provider: ProviderRateLimits['provider'],
    usedPercent: number,
    extra?: Partial<ProviderRateLimits>
  ): ProviderRateLimits => ({
    provider,
    status: 'ok',
    session: { usedPercent, windowMinutes: 300, resetsAt: null, resetDescription: null },
    weekly: null,
    updatedAt: 1,
    error: null,
    ...extra
  })
  const providers: ProviderRateLimits[] = [
    reading('claude', 83, {
      fableWeekly: {
        usedPercent: 90,
        windowMinutes: 10_080,
        resetsAt: null,
        resetDescription: null
      }
    }),
    reading('codex', 87),
    reading('antigravity', 46),
    {
      provider: 'opencode-go',
      status: 'error',
      session: null,
      weekly: null,
      updatedAt: 1,
      error: 'HTTP 500'
    },
    reading('grok', 16),
    reading('cursor', 0),
    reading('copilot', 1),
    {
      provider: 'gemini',
      status: 'error',
      session: null,
      weekly: null,
      updatedAt: 0,
      error: 'Not configured',
      usageMetadata: {
        ownerNotSetUp: { kind: 'not-configured', ownerLabel: 'remote', signInSavedHereOnly: false }
      }
    }
  ]

  expect(sortUsageRosterProviders(providers).map((p) => p.provider)).toEqual([
    'codex',
    'claude',
    'antigravity',
    'grok',
    'copilot',
    'cursor',
    'opencode-go',
    'gemini'
  ])
})

it('keeps Antigravity in the popover with -- when signed out or switching', () => {
  const signedOut: ProviderRateLimits = {
    provider: 'antigravity',
    status: 'unavailable',
    session: null,
    weekly: null,
    updatedAt: 1,
    error: 'Sign in with agy',
    usageMetadata: { failureKind: 'missing-credentials' }
  }
  const switching: ProviderRateLimits = {
    provider: 'antigravity',
    status: 'fetching',
    session: null,
    weekly: null,
    updatedAt: 0,
    error: null
  }
  function Roster({ provider }: { provider: ProviderRateLimits }) {
    return (
      <TooltipProvider>
        <DropdownMenu open>
          <DropdownMenuTrigger>Usage</DropdownMenuTrigger>
          <DropdownMenuContent>
            <UsageRosterPanel
              providers={[provider]}
              display="used"
              statusBarUsageMode="compact"
              isRefreshing={false}
              onRefresh={() => {}}
              onOpenProvider={() => {}}
              onSignIn={() => {}}
              canSignIn={(id) => id === 'antigravity'}
              onManageAccounts={() => {}}
              onUsageDetails={() => {}}
              renderRow={(_p, row) => <div data-switcher="antigravity">{row}</div>}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </TooltipProvider>
    )
  }

  const { rerender } = render(<Roster provider={signedOut} />)
  expect(screen.getByText('Antigravity')).toBeTruthy()
  expect(document.querySelector('[data-usage-placeholder]')?.textContent).toBe('--')

  rerender(<Roster provider={switching} />)
  expect(screen.getByText('Antigravity')).toBeTruthy()
  expect(document.querySelector('[data-usage-placeholder]')?.textContent).toBe('--')
  expect(document.querySelector('[data-switcher="antigravity"]')).not.toBeNull()
})

it('shows Claude upstream quota in compact and verbose modes without redundant unit notes or duplicate stale/today copy', async () => {
  const prevLang = i18n.language
  const prevZh = structuredClone(i18n.getResourceBundle('zh', 'translation'))
  i18n.addResourceBundle('zh', 'translation', zh)
  await act(async () => {
    await i18n.changeLanguage('zh')
  })

  try {
    const claudeStaleQuota: ProviderRateLimits = {
      provider: 'claude',
      status: 'error',
      session: null,
      weekly: null,
      updatedAt: Date.UTC(2026, 11, 25, 10, 0),
      error: 'Upstream quota request rate limited (HTTP 429)',
      upstreamQuota: {
        source: 'AI PDU Coding',
        scope: 'AI PDU',
        used: 480.09,
        limit: 1000,
        usedPercent: 48.009
      },
      apiSpend: {
        day: '2026-12-25',
        tokens: 188_700_000,
        costUsd: null,
        pricesKnown: false,
        partlyUnpriced: false
      },
      usageMetadata: {
        failureKind: 'server',
        upstreamQuotaError: 'server',
        apiKeyBilling: true
      }
    }

    function Roster({ mode }: { mode: 'compact' | 'verbose' }) {
      return (
        <TranslationScopeProvider>
          <TooltipProvider>
            <DropdownMenu open>
              <DropdownMenuTrigger>Usage</DropdownMenuTrigger>
              <DropdownMenuContent>
                <UsageRosterPanel
                  providers={[claudeStaleQuota]}
                  display="remaining"
                  statusBarUsageMode={mode}
                  isRefreshing={false}
                  onRefresh={() => {}}
                  onOpenProvider={() => {}}
                  onSignIn={() => {}}
                  canSignIn={() => false}
                  onManageAccounts={() => {}}
                  onUsageDetails={() => {}}
                />
              </DropdownMenuContent>
            </DropdownMenu>
          </TooltipProvider>
        </TranslationScopeProvider>
      )
    }

    const { rerender, unmount } = render(<Roster mode="compact" />)
    expect(document.body.textContent).toContain('余 519.91/1,000')
    expect(document.body.textContent).not.toContain('供应商返回的额度单位')

    rerender(<Roster mode="verbose" />)
    expect(document.body.textContent).toContain('余 519.91/1,000')
    expect(document.body.textContent).not.toContain('供应商返回的额度单位')
    unmount()

    const card = render(
      <TranslationScopeProvider>
        <ProviderPanel p={claudeStaleQuota} embedded usagePercentageDisplay="remaining" />
      </TranslationScopeProvider>
    )
    const text = card.container.textContent ?? ''
    expect(text).toContain('剩余 519.91 / 1,000')
    expect(text).toContain('本机今日消耗 188.7M tok')
    expect(text).not.toContain('今日本机消耗：今日')
    expect(text).not.toContain('供应商返回的额度单位')
    expect(text).not.toContain('正在显示上次读取的额度，刷新失败')
    expect(text).toContain('刷新失败——显示缓存数据')
    expect(text).toContain('HTTP 429')
  } finally {
    i18n.removeResourceBundle('zh', 'translation')
    if (prevZh) {
      i18n.addResourceBundle('zh', 'translation', prevZh)
    }
    await act(async () => {
      await i18n.changeLanguage(prevLang)
    })
  }
})
