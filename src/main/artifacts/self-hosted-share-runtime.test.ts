import { Agent } from 'undici'
import { expect, it, vi } from 'vitest'
import { SHARE_SERVER_URL } from './self-hosted-share-config'
import { fetchShare } from './self-hosted-share-runtime'

it('scopes the gateway dispatcher to its exact HTTPS origin and preserves the upload options', async () => {
  const request = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response())
  const gateway = new URL(SHARE_SERVER_URL)
  const init: RequestInit = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '[]',
    signal: new AbortController().signal,
    redirect: 'follow'
  }
  try {
    await fetchShare(gateway, init)
    expect(request).toHaveBeenLastCalledWith(gateway, {
      ...init,
      dispatcher: expect.any(Agent),
      redirect: 'error'
    })
    for (const other of [
      `http://${gateway.host}/`,
      `https://${gateway.hostname}:8443/`,
      `https://${gateway.hostname}.example.org/`
    ]) {
      await fetchShare(other, init)
      expect(request).toHaveBeenLastCalledWith(other, init)
    }
  } finally {
    request.mockRestore()
  }
})
