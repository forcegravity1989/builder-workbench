import { describe, expect, it, vi } from 'vitest'
import { ProxyAuthenticationError } from '../../network/electron-proxy-credentials'
import { probeModelEndpoint } from './provider-probe'

const fetchProxy = vi.hoisted(() => vi.fn())

vi.mock('../../network/http-client', () => ({
  getMainHttpClient: () => ({ fetch: fetchProxy })
}))

describe('provider model endpoint proxy authentication', () => {
  it('reports proxy authentication failure without retrying the endpoint request', async () => {
    fetchProxy.mockRejectedValueOnce(new ProxyAuthenticationError())

    const result = await probeModelEndpoint(
      { protocol: 'openai-chat', baseUrl: 'https://models.example/v1' },
      'provider-key'
    )

    expect(result).toEqual({ kind: 'proxy-auth-failed' })
    expect(fetchProxy).toHaveBeenCalledTimes(1)
  })
})
