import type { Session } from 'electron'
import { readNetworkProxySettings } from '../browser/network/execution-routes/browser-network-proxy-settings-source'
import { getMainHttpClient } from '../network/http-client'
import { ProxyAuthenticationError } from '../network/electron-proxy-credentials'
import { getW3AccountConfig } from './w3-account-config'
import { checkW3AccountIdentity } from './w3-account-identity'

export async function readW3LinkSubject(
  owner: Session,
  signal: AbortSignal
): Promise<string | undefined> {
  const config = getW3AccountConfig()
  if (!config.configured || config.accountApiOrigin !== 'https://w3.huawei.com' || signal.aborted) {
    return undefined
  }
  const result = await checkW3AccountIdentity(
    async (_partition, url, init) => {
      const client = getMainHttpClient()
      if (!client.fetchFromSession) {
        return { status: 0, networkError: true, url, text: async () => '' }
      }
      let response: Response
      try {
        response = await client.fetchFromSession(
          owner,
          url,
          {
            ...init,
            cache: 'no-store',
            signal: init.signal ? AbortSignal.any([init.signal, signal]) : signal
          },
          readNetworkProxySettings() ?? {}
        )
      } catch (error) {
        return {
          status: 0,
          networkError: true,
          proxyAuthenticationFailed: error instanceof ProxyAuthenticationError,
          url,
          text: async () => ''
        }
      }
      return { status: response.status, url: response.url, text: () => response.text() }
    },
    config,
    '',
    8000
  )
  if (result.state === 'proxy-auth-failed') {
    throw new ProxyAuthenticationError()
  }
  return !signal.aborted && result.state === 'authenticated' ? result.subject : undefined
}
