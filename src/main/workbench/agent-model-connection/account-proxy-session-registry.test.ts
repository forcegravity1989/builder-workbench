import type { Session } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NetworkProxySettings } from '../../../shared/network/network-proxy'
import {
  applyProxyToAccountSessions,
  registerAccountProxySession
} from './account-proxy-session-registry'

const proxy = vi.hoisted(() => ({
  apply: vi.fn(async () => ({ source: 'settings' as const })),
  read: vi.fn(() => ({ httpProxyUrl: 'http://first-proxy.example:8080' }))
}))

vi.mock('../../network/proxy-settings', () => ({
  applyProxySettingsToSession: proxy.apply
}))
vi.mock('../../browser/network/execution-routes/browser-network-proxy-settings-source', () => ({
  readNetworkProxySettings: proxy.read
}))

function session(id: string): Session {
  return { id } as unknown as Session
}

describe('account proxy session registry', () => {
  beforeEach(() => {
    proxy.apply.mockClear()
    proxy.read.mockReset()
    proxy.read.mockReturnValue({ httpProxyUrl: 'http://first-proxy.example:8080' })
  })

  it('applies the current policy on registration and reapplies changes to active sessions', async () => {
    const active = session('active')
    const registration = registerAccountProxySession(active)
    await registration.ready
    expect(proxy.apply).toHaveBeenNthCalledWith(1, active, {
      httpProxyUrl: 'http://first-proxy.example:8080'
    })

    const updated: NetworkProxySettings = {
      httpProxyUrl: 'http://next-proxy.example:8080',
      httpProxyBypassRules: '*.huawei.com'
    }
    await applyProxyToAccountSessions(updated)
    expect(proxy.apply).toHaveBeenNthCalledWith(2, active, updated)

    await applyProxyToAccountSessions({})
    expect(proxy.apply).toHaveBeenNthCalledWith(3, active, {})

    registration.dispose()
    await applyProxyToAccountSessions(updated)
    expect(proxy.apply).toHaveBeenCalledTimes(3)
  })
})
