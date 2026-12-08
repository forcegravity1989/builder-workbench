import { join } from 'node:path'
import { Agent } from 'undici'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  createShareService,
  type ShareService,
  type ShareWorkspacePairing
} from './self-hosted-share-service'
import { requestRuntimePairingOffer } from '../runtime/rpc/server/pairing/pairing-offer-requests'
import type { OrcaRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'
import { classifyRemotePairingHostname } from '../../shared/remote-runtime/pairing/remote-pairing-address'
import { ShareServiceError } from './self-hosted-share-client'

let service: ShareService | null = null
let workspacePairing: ShareWorkspacePairing | undefined

export function installShareWorkspacePairing(server: OrcaRuntimeRpcServer): void {
  workspacePairing = {
    async create(name, expiresAt) {
      const offer = await requestRuntimePairingOffer(server, {
        name,
        artifactShare: true,
        artifactShareExpiresAt: expiresAt
      })
      if (!offer.available) {
        throw new ShareServiceError('workspace-unavailable', 'No shareable workspace address')
      }
      if (classifyRemotePairingHostname(new URL(offer.endpoint).hostname) !== 'lan') {
        server.revokeRuntimeAccess(offer.deviceId)
        throw new ShareServiceError(
          'workspace-unavailable',
          'No local network address for the shared workspace'
        )
      }
      return { pairingUrl: offer.pairingUrl, deviceId: offer.deviceId }
    },
    revoke: (deviceId) => {
      const registry = server.getDeviceRegistry()
      if (!registry) {
        throw new ShareServiceError('workspace-unavailable', 'Shared workspace host is unavailable')
      }
      if (registry.getDevice(deviceId) && !server.revokeRuntimeAccess(deviceId)) {
        throw new ShareServiceError('workspace-unavailable', 'Unable to revoke shared workspace')
      }
    },
    renew: (deviceId, expiresAt) => server.renewArtifactWorkspaceAccess(deviceId, expiresAt)
  }
}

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
    workspaceFetchImpl: (input, init) => fetch(input, { ...init, redirect: 'error' }),
    get workspacePairing() {
      return workspacePairing
    },
    dataDir: () => join(getAppEnvironment().getPath('userData'), 'workbench-share')
  })
  return service
}
