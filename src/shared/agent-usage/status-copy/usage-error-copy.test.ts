import { describe, expect, it } from 'vitest'
import {
  getProviderUsageErrorMessage,
  getProviderUsageStatusLabel,
  isUsageStatusNotice
} from './usage-error-copy'

const translate = (_key: string, fallback: string): string => fallback

describe('Codex usage-unavailable copy', () => {
  it('reads as a neutral notice, not a refresh failure, for an API-key login', () => {
    // Verbatim app-server rejection that classifyCodexApiKeyUsageRejection marks usage-unavailable.
    const usage = {
      provider: 'codex',
      error: 'chatgpt authentication required to read rate limits',
      usageMetadata: { failureKind: 'usage-unavailable' }
    }
    expect(getProviderUsageStatusLabel(usage, translate)).toBe('Usage unavailable')
    expect(getProviderUsageErrorMessage(usage, translate)).toBe('Usage unavailable')
    expect(isUsageStatusNotice(usage)).toBe(true)
  })
})

describe('Claude upstream quota failure copy', () => {
  const interpolate = (key: string, fallback: string, params?: Record<string, unknown>): string => {
    const message =
      key === 'auto.lib.rateLimits.errors.antigravityProxyAuthRequired'
        ? '无法获取 Antigravity 用量。网络代理需要身份验证（HTTP 407）。请在“设置 → 高级 → 网络”中配置代理凭据。'
        : fallback
    return message.replace(/\{\{(\w+)\}\}/g, (_match, name: string) =>
      String(params?.[name] ?? '')
    )
  }

  it('surfaces real timeout, rate-limit, HTTP status, and network details directly', () => {
    expect(
      getProviderUsageErrorMessage(
        {
          provider: 'claude',
          error: 'Upstream quota request timed out (8s)',
          usageMetadata: { upstreamQuotaError: 'network', failureKind: 'network' }
        },
        interpolate
      )
    ).toBe('Upstream quota request timed out (8s).')

    const rateLimited = {
      provider: 'claude',
      error: 'Upstream quota request rate limited (HTTP 429)',
      usageMetadata: { upstreamQuotaError: 'server', failureKind: 'server' }
    }
    expect(getProviderUsageStatusLabel(rateLimited, interpolate)).toBe('Limited')
    expect(getProviderUsageErrorMessage(rateLimited, interpolate)).toBe(
      'Provider gateway rate limited the request (HTTP 429).'
    )

    expect(
      getProviderUsageErrorMessage(
        {
          provider: 'claude',
          error: 'Provider gateway returned HTTP 502 for upstream quota',
          usageMetadata: { upstreamQuotaError: 'server', failureKind: 'server' }
        },
        interpolate
      )
    ).toBe('Provider gateway returned HTTP 502.')

    expect(
      getProviderUsageErrorMessage(
        {
          provider: 'claude',
          error: 'Could not reach provider gateway: net::ERR_CONNECTION_REFUSED',
          usageMetadata: { upstreamQuotaError: 'network', failureKind: 'network' }
        },
        interpolate
      )
    ).toBe('Could not reach the provider gateway: net::ERR_CONNECTION_REFUSED')

    expect(
      getProviderUsageErrorMessage(
        {
          provider: 'claude',
          error: 'Proxy authentication failed. Check the proxy username and password.',
          usageMetadata: { upstreamQuotaError: 'proxy-auth-failed', failureKind: 'network' }
        },
        interpolate
      )
    ).toBe('网络代理需要身份验证（HTTP 407）。请在“设置 → 高级 → 网络”中配置代理凭据。')
  })
})

