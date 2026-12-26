import { expect, it } from 'vitest'
import type { W3AccountConfig } from './w3-account-config'
import { checkW3AccountIdentity, parseW3AccountResponse } from './w3-account-identity'

const CONFIG = {
  configured: true,
  loginUrl: 'https://w3.huawei.com/next/indexa.html',
  accountApiUrl: 'https://w3.huawei.com/account',
  loginTimeoutMs: 120_000,
  loginOrigin: 'https://w3.huawei.com',
  accountApiOrigin: 'https://w3.huawei.com',
  shortcutUrl: 'https://w3.huawei.com/next/index_zh.html',
  shortcutHost: 'w3.huawei.com'
} satisfies W3AccountConfig

it('requires an account identity and keeps its comparison field separate from display data', () => {
  const body = JSON.stringify({
    employeeNumber: '111222',
    displayName: ['en=Alice', 'cn=张三'],
    token: 'private'
  })
  expect(parseW3AccountResponse(200, body)).toEqual({
    state: 'authenticated',
    identity: { displayName: '张三', employeeNo: '111222' }
  })
  expect(parseW3AccountResponse(421, body)).toEqual({ state: 'unauthenticated' })
  expect(parseW3AccountResponse(200, '{}')).toEqual({ state: 'parse-failed' })
  expect(parseW3AccountResponse(200, JSON.stringify({ uid: 'u1' }))).toEqual({
    state: 'authenticated',
    identity: null,
    subject: 'u1'
  })
})

it('stops an in-flight identity check when the caller aborts', async () => {
  const abort = new AbortController()
  const pending = checkW3AccountIdentity(
    (_partition, _url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
          once: true
        })
      }),
    CONFIG,
    'persist:w3-account',
    30_000,
    abort.signal
  )
  await new Promise((resolve) => setImmediate(resolve))
  abort.abort()
  expect(await pending).toEqual({ state: 'unavailable' })
})

it('returns a proxy-authentication failure instead of treating it as a transient network blip', async () => {
  expect(
    await checkW3AccountIdentity(
      async (_partition, url) => ({
        status: 0,
        url,
        networkError: true,
        proxyAuthenticationFailed: true,
        text: async () => ''
      }),
      CONFIG,
      'persist:w3-account',
      8000
    )
  ).toEqual({ state: 'proxy-auth-failed' })
})
