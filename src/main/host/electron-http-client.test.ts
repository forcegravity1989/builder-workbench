import { Readable, Writable } from 'node:stream'
import { session } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type CapturedCall = { url: string; credentials?: RequestCredentials; auth: string | null }
type FakeSession = {
  calls: CapturedCall[]
  proxyConfigs: unknown[]
  setProxy: (config: unknown) => Promise<void>
  resolveProxy: (url: string) => Promise<string>
  fetch: (url: string, init?: RequestInit) => Promise<Response>
}

const nativeCalls: CapturedCall[] = []
const answeredProxyChallenges: { username?: string; password?: string }[] = []
let proxyAuthChallenges = 0

function makeFakeSession(): FakeSession {
  const calls: CapturedCall[] = []
  const proxyConfigs: unknown[] = []
  return {
    calls,
    proxyConfigs,
    setProxy: async (config) => {
      proxyConfigs.push(config)
    },
    resolveProxy: async () => 'DIRECT',
    fetch: async (url, init) => {
      calls.push({
        url,
        credentials: init?.credentials,
        auth: new Headers(init?.headers).get('authorization')
      })
      return new Response('{}', { status: 200 })
    }
  }
}

const partitions = new Map<string, FakeSession>()
let defaultSession = makeFakeSession()

vi.mock('electron', () => ({
  session: {
    get defaultSession() {
      return defaultSession
    },
    fromPartition(name: string) {
      let existing = partitions.get(name)
      if (!existing) {
        existing = makeFakeSession()
        partitions.set(name, existing)
      }
      return existing
    }
  },
  net: {
    request(options: { url: string; credentials?: RequestCredentials }) {
      const headers = new Headers()
      const req = Object.assign(
        new Writable({
          write(_chunk, _enc, cb) {
            cb()
          }
        }),
        {
          setHeader: (name: string, value: string) => headers.set(name, value),
          abort: () => {}
        }
      )
      req.on('finish', () => {
        while (proxyAuthChallenges > 0) {
          proxyAuthChallenges -= 1
          req.emit(
            'login',
            { isProxy: true, host: 'proxy.example', port: 8080 },
            (username?: string, password?: string) => {
              answeredProxyChallenges.push({ username, password })
              if (!username && !password) {
                req.emit('error', new Error('net::ERR_PROXY_AUTH_REQUESTED'))
              }
            }
          )
        }
        nativeCalls.push({
          url: options.url,
          credentials: options.credentials,
          auth: headers.get('authorization')
        })
        const response = Object.assign(Readable.from(['{}']), {
          statusCode: 200,
          statusMessage: 'OK',
          headers: { 'content-type': 'application/json' }
        })
        req.emit('response', response)
      })
      return req
    }
  }
}))

import { setElectronProxyCredentialsForSession } from '../network/electron-proxy-credentials'
import { applyProxySettingsToSession } from '../network/proxy-settings'
import { electronHttpClient } from './electron-http-client'

const PROXY_ENV_KEYS = [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'http_proxy',
  'https_proxy',
  'all_proxy'
] as const

describe('electronHttpClient cookie isolation', () => {
  beforeEach(() => {
    for (const key of PROXY_ENV_KEYS) {
      vi.stubEnv(key, '')
    }
    defaultSession = makeFakeSession()
    partitions.clear()
    nativeCalls.length = 0
    answeredProxyChallenges.length = 0
    proxyAuthChallenges = 0
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    setElectronProxyCredentialsForSession(session.defaultSession, null)
  })

  it('keeps ordinary default-session fetches on session.fetch and opts into ClientRequest for proxy credentials', async () => {
    await electronHttpClient.fetch('https://teamcity.example/app/mcp', {
      method: 'POST',
      credentials: 'include',
      headers: { Authorization: 'Bearer tc-token' },
      body: '{}'
    })
    expect(defaultSession.calls).toEqual([
      {
        url: 'https://teamcity.example/app/mcp',
        credentials: 'omit',
        auth: 'Bearer tc-token'
      }
    ])
    expect(nativeCalls).toEqual([])

    await applyProxySettingsToSession(session.defaultSession, {}, { env: {} })
    setElectronProxyCredentialsForSession(session.defaultSession, {
      host: 'proxy.example',
      port: 8080,
      username: 'u',
      password: 'p'
    })
    await electronHttpClient.fetch('https://teamcity.example/app/mcp', {
      method: 'POST',
      credentials: 'include',
      headers: { Authorization: 'Bearer tc-token' },
      body: '{}'
    })
    expect(nativeCalls).toEqual([
      { url: 'https://teamcity.example/app/mcp', credentials: 'omit', auth: 'Bearer tc-token' }
    ])

    await electronHttpClient.fetchThroughProxy!(
      { httpProxyUrl: 'http://127.0.0.1:8080' },
      'https://teamcity.example/app/mcp',
      { method: 'POST', credentials: 'include', headers: { Authorization: 'Bearer tc-token' } }
    )
    const proxyPartitions = [...partitions.values()]
    expect(proxyPartitions).toHaveLength(1)
    expect(proxyPartitions[0].calls).toEqual([
      {
        url: 'https://teamcity.example/app/mcp',
        credentials: 'omit',
        auth: 'Bearer tc-token'
      }
    ])
    expect(nativeCalls).toEqual([
      { url: 'https://teamcity.example/app/mcp', credentials: 'omit', auth: 'Bearer tc-token' }
    ])
  })

  it('preserves caller credentials and the existing fetch route on isolated partitions', async () => {
    await electronHttpClient.fetchFromPartition!(
      'orca-cursor-rate-limit-fetch',
      'https://cursor.com/api/usage',
      { credentials: 'include' }
    )
    expect(partitions.get('orca-cursor-rate-limit-fetch')?.calls).toEqual([
      { url: 'https://cursor.com/api/usage', credentials: 'include', auth: null }
    ])

    await electronHttpClient.fetchFromPartition!(
      'orca-cursor-rate-limit-fetch-proxy',
      'https://cursor.com/api/usage',
      { credentials: 'include' },
      { httpProxyUrl: 'http://u:p@proxy.example:8080' }
    )
    expect(partitions.get('orca-cursor-rate-limit-fetch-proxy')?.calls).toEqual([])
    expect(nativeCalls).toEqual([
      { url: 'https://cursor.com/api/usage', credentials: 'include', auth: null }
    ])
  })

  it('uses ClientRequest for an explicit proxy-auth-aware request without saved credentials', async () => {
    proxyAuthChallenges = 1

    await expect(
      electronHttpClient.fetchWithProxyAuthentication!('https://models.example/v1/models', {
        credentials: 'include'
      })
    ).rejects.toMatchObject({ name: 'ProxyAuthenticationError' })

    expect(defaultSession.calls).toEqual([])
    expect(answeredProxyChallenges).toEqual([{}])
  })

  it('waits for the latest proxy application before an explicit proxy-auth-aware request', async () => {
    let resolveProxyApplicationStarted: (() => void) | undefined
    let resolveProxyApplication: (() => void) | undefined
    const proxyApplicationStarted = new Promise<void>((resolve) => {
      resolveProxyApplicationStarted = resolve
    })
    const proxyApplication = new Promise<void>((resolve) => {
      resolveProxyApplication = resolve
    })
    defaultSession.setProxy = async () => {
      resolveProxyApplicationStarted?.()
      await proxyApplication
    }

    const applying = applyProxySettingsToSession(
      session.defaultSession,
      { httpProxyUrl: 'http://proxy.example:8080' },
      { env: {} }
    )
    await proxyApplicationStarted
    const fetching = electronHttpClient.fetchWithProxyAuthentication!(
      'https://models.example/v1/models'
    )
    await Promise.resolve()
    expect(nativeCalls).toEqual([])

    resolveProxyApplication?.()
    await applying
    await fetching

    expect(nativeCalls).toHaveLength(1)
  })

  it('applies the app proxy to an existing cookie session and answers its proxy-auth challenge', async () => {
    const target = session.fromPartition('persist:monica-axodendron-account-test')
    proxyAuthChallenges = 1
    await electronHttpClient.fetchFromSession!(
      target,
      'https://axodendron.example/api/auth/me',
      { credentials: 'include' },
      {
        httpProxyUrl: 'http://proxy-user:proxy-password@proxy.example:8080',
        httpProxyBypassRules: '*.huawei.com'
      }
    )
    expect(partitions.get('persist:monica-axodendron-account-test')?.proxyConfigs).toEqual([
      {
        mode: 'fixed_servers',
        proxyRules: 'http://proxy.example:8080',
        proxyBypassRules: '*.huawei.com'
      }
    ])
    expect(nativeCalls).toEqual([
      { url: 'https://axodendron.example/api/auth/me', credentials: 'include', auth: null }
    ])
    expect(answeredProxyChallenges).toEqual([
      { username: 'proxy-user', password: 'proxy-password' }
    ])
  })

  it('classifies a proxy challenge without saved credentials as a proxy authentication failure', async () => {
    proxyAuthChallenges = 1
    const target = session.fromPartition(
      'persist:monica-axodendron-account-missing-proxy-credentials'
    )
    await expect(
      electronHttpClient.fetchFromSession!(
        target,
        'https://axodendron.example/api/auth/me',
        { credentials: 'include' },
        { httpProxyUrl: 'http://proxy.example:8080' }
      )
    ).rejects.toMatchObject({ name: 'ProxyAuthenticationError' })
    expect(answeredProxyChallenges).toEqual([{}])
  })

  it('fails closed after a proxy rejects the configured credentials', async () => {
    proxyAuthChallenges = 2
    const target = session.fromPartition('persist:monica-axodendron-account-auth-failure')
    await expect(
      electronHttpClient.fetchFromSession!(
        target,
        'https://axodendron.example/api/auth/me',
        { credentials: 'include' },
        { httpProxyUrl: 'http://proxy-user:proxy-password@proxy.example:8080' }
      )
    ).rejects.toMatchObject({ name: 'ProxyAuthenticationError' })
    expect(answeredProxyChallenges).toEqual([
      { username: 'proxy-user', password: 'proxy-password' },
      {}
    ])
  })
})
