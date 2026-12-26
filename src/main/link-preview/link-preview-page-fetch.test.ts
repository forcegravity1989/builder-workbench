import { EventEmitter } from 'node:events'
import type * as NodeHttps from 'node:https'
import { PassThrough } from 'node:stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createProviderIconAgentSelector } from '../workbench/agent-model-connection/provider-icon-network'
import {
  fetchLinkPreviewResource,
  type LinkPreviewResourceRequest
} from './link-preview-page-fetch'

const { httpGet, httpsGet } = vi.hoisted(() => ({ httpGet: vi.fn(), httpsGet: vi.fn() }))
vi.mock('node:http', () => ({ default: { get: httpGet } }))
vi.mock('node:https', async (importOriginal) => ({
  ...(await importOriginal<typeof NodeHttps>()),
  default: { get: httpsGet }
}))

function respond(statusCode: number, headers: Record<string, string>, body = '') {
  return (_url: URL, _options: unknown, onResponse: (response: PassThrough) => void) => {
    const response = Object.assign(new PassThrough(), { statusCode, headers })
    queueMicrotask(() => {
      onResponse(response)
      response.end(body)
    })
    return new EventEmitter()
  }
}

function fetchHttps(url: string, httpsAgent?: LinkPreviewResourceRequest['httpsAgent']) {
  return fetchLinkPreviewResource(url, {
    kind: 'image',
    mimeTypes: new Set(['image/png']),
    maxBytes: 1024,
    signal: AbortSignal.timeout(1000),
    httpsOnly: true,
    httpsAgent
  })
}

beforeEach(() => {
  httpGet.mockReset()
  httpsGet.mockReset()
})

describe('HTTPS-only image requests', () => {
  it('follows an HTTPS redirect without adding cookies, credentials or referrers', async () => {
    httpsGet
      .mockImplementationOnce(respond(302, { location: 'https://images.example/logo.png' }))
      .mockImplementationOnce(respond(200, { 'content-type': 'image/png' }, 'fixture bytes'))

    const result = await fetchHttps('https://gateway.example/favicon.ico')
    expect(result?.url.href).toBe('https://images.example/logo.png')
    expect(result?.body.toString()).toBe('fixture bytes')
    expect(httpsGet).toHaveBeenCalledTimes(2)
    expect(httpGet).not.toHaveBeenCalled()
    for (const [, options] of httpsGet.mock.calls) {
      expect(Object.keys(options.headers).sort()).toEqual(['accept', 'user-agent'])
    }
  })

  it('does not contact an HTTP target directly or after an HTTPS redirect', async () => {
    httpsGet.mockImplementationOnce(respond(302, { location: 'http://images.example/logo.png' }))
    await expect(fetchHttps('http://images.example/logo.png')).resolves.toBeNull()
    expect(httpsGet).not.toHaveBeenCalled()
    await expect(fetchHttps('https://gateway.example/favicon.ico')).resolves.toBeNull()
    expect(httpsGet).toHaveBeenCalledTimes(1)
    expect(httpGet).not.toHaveBeenCalled()
  })

  it('rechecks saved proxy bypass rules for the scheme and port of each redirect', async () => {
    const route = createProviderIconAgentSelector({
      httpProxyUrl: 'http://proxy.example:3128',
      httpProxyBypassRules: 'http://gateway.example:443;https://images.example'
    })
    httpsGet
      .mockImplementationOnce(respond(302, { location: 'https://images.example:8443/logo.png' }))
      .mockImplementationOnce(respond(200, { 'content-type': 'image/png' }, 'fixture bytes'))

    await expect(fetchHttps('https://gateway.example/favicon.ico', route)).resolves.not.toBeNull()
    expect(httpsGet).toHaveBeenNthCalledWith(
      1,
      new URL('https://gateway.example/favicon.ico'),
      expect.objectContaining({ agent: expect.objectContaining({ protocol: 'https:' }) }),
      expect.any(Function)
    )
    expect(httpsGet).toHaveBeenNthCalledWith(
      2,
      new URL('https://images.example:8443/logo.png'),
      expect.objectContaining({ agent: false }),
      expect.any(Function)
    )
  })

  it('does not ask the proxy selector to route a private HTTPS redirect', async () => {
    const route = vi.fn(() => false as const)
    httpsGet.mockImplementationOnce(respond(302, { location: 'https://127.0.0.1/logo.png' }))
    await expect(fetchHttps('https://gateway.example/favicon.ico', route)).resolves.toBeNull()
    expect(route).toHaveBeenCalledTimes(1)
    expect(httpsGet).toHaveBeenCalledTimes(1)
  })
})
