import type { W3CdpClient } from './w3-system-chrome-session-source'

export type W3ChromeProxy = {
  proxyRules: string
  proxyBypassRules?: string
  credentials?: { username: string; password: string }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function systemChromeProxyArguments(proxy?: W3ChromeProxy): string[] {
  return proxy
    ? [
        `--proxy-server=${proxy.proxyRules}`,
        ...(proxy.proxyBypassRules ? [`--proxy-bypass-list=${proxy.proxyBypassRules}`] : [])
      ]
    : []
}

export function systemChromeProxyAuthResponse(
  credentials: W3ChromeProxy['credentials'],
  alreadyChallenged: boolean
): {
  authChallengeResponse:
    | { response: 'ProvideCredentials'; username: string; password: string }
    | { response: 'CancelAuth' }
  failed: boolean
} {
  return credentials && !alreadyChallenged
    ? {
        authChallengeResponse: {
          response: 'ProvideCredentials',
          username: credentials.username,
          password: credentials.password
        },
        failed: false
      }
    : { authChallengeResponse: { response: 'CancelAuth' }, failed: true }
}

export function installSystemChromeProxyAuthentication(
  client: W3CdpClient,
  proxy?: W3ChromeProxy
) {
  let failed = false
  let notifyFailure: (() => void) | undefined
  const failure = new Promise<void>((resolve) => {
    notifyFailure = resolve
  })
  const challengedRequests = new Set<string>()
  const unlistenRequestPaused = client.on('Fetch.requestPaused', (params) => {
    const requestId = typeof params.requestId === 'string' ? params.requestId : undefined
    if (!requestId) {
      return
    }
    void client.send('Fetch.continueRequest', { requestId }).catch(() => undefined)
  })
  const unlisten = client.on('Fetch.authRequired', (params) => {
    const requestId = typeof params.requestId === 'string' ? params.requestId : undefined
    const challenge = isRecord(params.authChallenge) ? params.authChallenge : undefined
    if (!requestId || challenge?.source !== 'Proxy') {
      if (challenge?.source === 'Proxy') {
        failed = true
        notifyFailure?.()
        return
      }
      if (requestId) {
        void client
          .send('Fetch.continueWithAuth', {
            requestId,
            authChallengeResponse: { response: 'Default' }
          })
          .catch(() => undefined)
      }
      return
    }
    const alreadyChallenged = challengedRequests.has(requestId)
    challengedRequests.add(requestId)
    const answer = systemChromeProxyAuthResponse(proxy?.credentials, alreadyChallenged)
    if (answer.failed) {
      failed = true
      notifyFailure?.()
    }
    void client
      .send('Fetch.continueWithAuth', {
        requestId,
        authChallengeResponse: answer.authChallengeResponse
      })
      .catch(() => {
        failed = true
        notifyFailure?.()
      })
  })
  const enable = client.send('Fetch.enable', { handleAuthRequests: true })
  return {
    enable,
    failure,
    failed: () => failed,
    dispose: () => {
      unlistenRequestPaused()
      unlisten()
    }
  }
}

