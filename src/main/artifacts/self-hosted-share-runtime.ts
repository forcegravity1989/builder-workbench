import { join } from 'node:path'
import { Agent } from 'undici'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { createShareService, type ShareService } from './self-hosted-share-service'

let service: ShareService | null = null

// The internal gateway is replacing its certificate. Keep this exception scoped to its origin.
const gatewayOrigin = 'https://ai.maas.gts.huawei.com'
const gatewayAgent = new Agent({ connect: { rejectUnauthorized: false } })

const fetchShare: typeof fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input.toString())
  if (url.origin !== gatewayOrigin) {
    return fetch(input, init)
  }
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
    // Project requests and their enrollment use the platform trust store.
    projectFetchImpl: (input, init) =>
      fetch(input, { ...init, credentials: 'omit', redirect: 'error' }),
    dataDir: () => join(getAppEnvironment().getPath('userData'), 'workbench-share')
  })
  return service
}
