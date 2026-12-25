import { expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import { runAxodendronW3Login } from './axodendron-w3-login'

const harness = vi.hoisted(() => {
  const events: string[] = []
  let resolveProxyReady: (() => void) | undefined
  const proxyReady = new Promise<void>((resolve) => {
    resolveProxyReady = resolve
  })
  void proxyReady.then(() => events.push('proxy-ready'))

  let destroyed = false
  const login = {
    isDestroyed: () => destroyed,
    destroy: () => {
      destroyed = true
    },
    once: vi.fn(),
    loadURL: vi.fn(async () => {
      events.push('load-login-page')
      destroyed = true
    }),
    webContents: {
      getURL: () => 'https://w3.huawei.com/',
      executeJavaScriptInIsolatedWorld: vi.fn(async () => false)
    }
  }
  const destination = {
    cookies: { set: vi.fn(async () => {}) },
    clearStorageData: vi.fn(async () => {})
  }
  const registration = {
    ready: proxyReady,
    dispose: vi.fn()
  }

  return {
    events,
    login,
    destination,
    registration,
    resolveProxyReady: () => resolveProxyReady?.(),
    reset: () => {
      events.length = 0
      destroyed = false
    }
  }
})

vi.mock('electron', () => ({
  session: { fromPartition: () => harness.destination }
}))
vi.mock('./axodendron-login-window', () => ({
  W3_SIGN_IN_ORIGINS: new Set(['https://uniportal.huawei.com', 'https://login.huawei.com']),
  configureAxodendronSession: vi.fn(),
  createAxodendronWindow: () => harness.login
}))
vi.mock('./account-proxy-session-registry', () => ({
  registerAccountProxySession: () => {
    harness.events.push('proxy-registered')
    return harness.registration
  }
}))

it('waits for the temporary partition proxy before loading the login page', async () => {
  harness.reset()
  const w3Partition = {
    cookies: {
      get: vi.fn(async () => [
        {
          name: 'sso',
          value: 'session',
          domain: '.huawei.com',
          path: '/',
          secure: true,
          httpOnly: true
        }
      ])
    }
  } as unknown as Session

  const pending = runAxodendronW3Login({
    signal: new AbortController().signal,
    w3Partition,
    readIdentity: async () => undefined
  })

  expect(harness.events).toEqual(['proxy-registered'])
  expect(harness.login.loadURL).not.toHaveBeenCalled()

  harness.resolveProxyReady()
  await expect(pending).resolves.toEqual({ kind: 'cancelled' })

  expect(harness.events.indexOf('proxy-ready')).toBeLessThan(
    harness.events.indexOf('load-login-page')
  )
  expect(harness.registration.dispose).toHaveBeenCalledOnce()
})
