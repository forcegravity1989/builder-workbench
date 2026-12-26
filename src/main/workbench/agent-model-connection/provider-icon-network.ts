import type { ClientRequestArgs } from 'node:http'
import { Agent } from 'node:https'
import type { Duplex } from 'node:stream'
import {
  normalizeProxyBypassRules,
  normalizeProxyUrl,
  type NetworkProxySettings
} from '../../../shared/network/network-proxy'
import { matchesProxyBypassRules } from '../../../shared/network/proxy-bypass-rules'
import {
  invokeConnectError,
  openHttpConnectTunnel,
  unbracketHost
} from '../../../shared/network/websocket/http-connect-tunnel'
import { guardedLookup } from '../../link-preview/link-preview-address-guard'
import type { LinkPreviewResourceRequest } from '../../link-preview/link-preview-page-fetch'

class ProviderIconProxyAgent extends Agent {
  constructor(
    private readonly proxyUrl: URL,
    private readonly target: { host: string; port: number },
    private readonly signal: AbortSignal
  ) {
    super({ keepAlive: false, maxCachedSessions: 0 })
  }

  override createConnection(
    _options: ClientRequestArgs,
    callback?: (error: Error | null, stream: Duplex) => void
  ): undefined {
    if (!callback) {
      return undefined
    }
    const { host, port } = this.target
    guardedLookup(host, { all: false }, (error, address) => {
      if (error || typeof address !== 'string') {
        invokeConnectError(callback, error ?? new Error('No validated icon address'))
        return
      }
      // Pin the CONNECT destination to the checked IP; keep the original hostname for SNI and TLS verification.
      openHttpConnectTunnel(
        {
          proxyUrl: this.proxyUrl,
          isSecure: true,
          targetHost: address,
          targetPort: port,
          options: { servername: host },
          signal: this.signal
        },
        callback
      )
    })
    return undefined
  }
}

export function createProviderIconAgentSelector(
  settings: NetworkProxySettings
): NonNullable<LinkPreviewResourceRequest['httpsAgent']> {
  const normalized = normalizeProxyUrl(settings.httpProxyUrl)
  if (!normalized.ok) {
    return () => null
  }
  if (!normalized.value) {
    return () => false
  }
  const proxyUrl = new URL(normalized.value)
  const bypass = normalizeProxyBypassRules(settings.httpProxyBypassRules)
  return (url, signal) => {
    const target = { host: unbracketHost(url.hostname), port: Number(url.port || 443) }
    if (matchesProxyBypassRules(target, bypass, 'chromium', 'https')) {
      return false
    }
    return proxyUrl.protocol === 'http:' || proxyUrl.protocol === 'https:'
      ? new ProviderIconProxyAgent(proxyUrl, target, signal)
      : null
  }
}
