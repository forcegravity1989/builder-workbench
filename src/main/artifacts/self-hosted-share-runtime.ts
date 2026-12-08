import { join } from 'node:path'
import { Agent } from 'undici'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { SHARE_SERVER_URL } from './self-hosted-share-config'
import { createShareService, type ShareService } from './self-hosted-share-service'

let service: ShareService | null = null

// #986: Remove this exception once the shipped client validates the gateway in both regions.
const gatewayOrigin = new URL(SHARE_SERVER_URL).origin
const gatewayAgent = new Agent({ connect: { rejectUnauthorized: false } })

export const fetchShare: typeof fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input.toString())
  if (url.protocol !== 'https:' || url.origin !== gatewayOrigin) {
    return fetch(input, init)
  }
  // Redirects could reuse this dispatcher and forward share credentials to another origin.
  const options = { ...init, dispatcher: gatewayAgent, redirect: 'error' as const }
  return fetch(input, options)
}

/**
 * Workbench-owned share state; deliberately outside Orca's settings and artifact cloud
 * stores. Reads userData through the host port so this module stays reachable from the
 * plain-Node runtime graph.
 */
export function nativeShareService(): ShareService {
  service ??= createShareService({
    fetchImpl: fetchShare,
    dataDir: () => join(getAppEnvironment().getPath('userData'), 'workbench-share')
  })
  return service
}
