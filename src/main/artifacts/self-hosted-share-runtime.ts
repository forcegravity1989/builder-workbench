import { join } from 'node:path'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { createShareEndpointStore, type ShareEndpoint } from './self-hosted-share-endpoint'
import { createShareService, type ShareService } from './self-hosted-share-service'

let service: ShareService | null = null
let endpointStore: ReturnType<typeof createShareEndpointStore> | null = null

function shareDataDir(): string {
  return join(getAppEnvironment().getPath('userData'), 'workbench-share')
}

/**
 * Workbench-owned share state; deliberately outside Orca's settings and artifact cloud
 * stores. Reads userData through the host port so this module stays reachable from the
 * plain-Node runtime graph.
 *
 * The endpoint is resolved per share from the Workbench-owned override file, so repointing
 * sharing at a team's self-hosted server from Settings takes effect without a restart.
 */
export function nativeShareService(): ShareService {
  service ??= createShareService({
    dataDir: shareDataDir,
    resolveEndpoint: () => readShareEndpoint()
  })
  return service
}

function shareEndpointStore(): ReturnType<typeof createShareEndpointStore> {
  endpointStore ??= createShareEndpointStore({ dataDir: shareDataDir })
  return endpointStore
}

/** The endpoint the next share will use: the operator override, or the compiled default. */
export function readShareEndpoint(): Promise<ShareEndpoint> {
  return shareEndpointStore().read()
}

/**
 * Persists a validated override (or the default) and drops the cached service so the next share
 * builds its client against the new address. The device token file is untouched; a token the new
 * server does not recognize self-heals through the existing re-enroll path.
 */
export async function saveShareEndpoint(endpoint: ShareEndpoint): Promise<void> {
  await shareEndpointStore().save(endpoint)
  service = null
}
