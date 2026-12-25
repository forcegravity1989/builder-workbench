import { expect, it, vi } from 'vitest'
import { mapBridgeCookiesForPartition } from './w3-session-bridge'
import {
  installSystemChromeProxyAuthentication,
  systemChromeProxyArguments,
  systemChromeProxyAuthResponse
} from './system-chrome-proxy'
import type { W3CdpClient } from './w3-system-chrome-session-source'

it('transplants only Huawei cookies with exact host scope and bounded session expiry', () => {
  const base = {
    name: 'sso',
    value: 'private',
    domain: '.huawei.com',
    path: '/',
    expires: -1,
    secure: true,
    httpOnly: true,
    sameSite: 'None'
  }
  const now = 1_700_000_000_000
  const details = mapBridgeCookiesForPartition(
    [
      base,
      { ...base, name: 'host', domain: 'w3.huawei.com', expires: 1_800_000_000 },
      { ...base, domain: 'not-huawei.com' }
    ],
    now
  )
  expect(details).toEqual([
    {
      url: 'https://huawei.com/',
      name: 'sso',
      value: 'private',
      domain: '.huawei.com',
      path: '/',
      secure: true,
      httpOnly: true,
      expirationDate: now / 1000 + 7 * 24 * 60 * 60,
      sameSite: 'no_restriction'
    },
    {
      url: 'https://w3.huawei.com/',
      name: 'host',
      value: 'private',
      path: '/',
      secure: true,
      httpOnly: true,
      expirationDate: 1_800_000_000,
      sameSite: 'no_restriction'
    }
  ])
})

it('passes the configured proxy and bypass list to temporary System Chrome without credentials', () => {
  expect(
    systemChromeProxyArguments({
      proxyRules: 'http://proxy.example:8080',
      proxyBypassRules: '*.huawei.com;localhost',
      credentials: { username: 'private-user', password: 'private-password' }
    })
  ).toEqual([
    '--proxy-server=http://proxy.example:8080',
    '--proxy-bypass-list=*.huawei.com;localhost'
  ])
  expect(systemChromeProxyArguments()).toEqual([])
})

it('cancels System Chrome proxy authentication after a missing or rejected credential', () => {
  const credentials = { username: 'private-user', password: 'private-password' }
  expect(systemChromeProxyAuthResponse(credentials, false)).toEqual({
    authChallengeResponse: {
      response: 'ProvideCredentials',
      username: credentials.username,
      password: credentials.password
    },
    failed: false
  })
  expect(systemChromeProxyAuthResponse(credentials, true)).toEqual({
    authChallengeResponse: { response: 'CancelAuth' },
    failed: true
  })
  expect(systemChromeProxyAuthResponse(undefined, false)).toEqual({
    authChallengeResponse: { response: 'CancelAuth' },
    failed: true
  })
})

it('continues ordinary requests paused by the CDP Fetch domain', async () => {
  const listeners = new Map<string, (params: Record<string, unknown>) => void>()
  const client: W3CdpClient = {
    send: vi.fn(async () => ({})),
    on: (method, listener) => {
      listeners.set(method, listener)
      return () => listeners.delete(method)
    },
    close: vi.fn()
  }
  const authentication = installSystemChromeProxyAuthentication(client)

  await authentication.enable
  listeners.get('Fetch.requestPaused')?.({ requestId: 'request-1' })

  expect(client.send).toHaveBeenCalledWith('Fetch.continueRequest', {
    requestId: 'request-1'
  })
  expect(authentication.failed()).toBe(false)
  authentication.dispose()
  expect(listeners.size).toBe(0)
})

it('fails a System Chrome operation after an unanswered proxy challenge', async () => {
  let onAuthRequired: ((params: Record<string, unknown>) => void) | undefined
  const client: W3CdpClient = {
    send: vi.fn(async () => ({})),
    on: (_method, listener) => {
      onAuthRequired = listener
      return () => undefined
    },
    close: vi.fn()
  }
  const authentication = installSystemChromeProxyAuthentication(client, {
    proxyRules: 'http://proxy.example:8080'
  })

  await authentication.enable
  onAuthRequired?.({
    requestId: 'request-1',
    authChallenge: { source: 'Proxy' }
  })
  await authentication.failure

  expect(authentication.failed()).toBe(true)
  expect(client.send).toHaveBeenLastCalledWith('Fetch.continueWithAuth', {
    requestId: 'request-1',
    authChallengeResponse: { response: 'CancelAuth' }
  })
})
