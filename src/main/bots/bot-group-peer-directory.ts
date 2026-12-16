import type { BotGroupPeersSnapshot } from '../../shared/bots/bot-group-cross-host'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { listEnvironments } from '../../shared/remote-runtime/host-store/runtime-environment-store'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { fingerprintOrchestrationPeer } from '../runtime/orchestration/federation/environment-transport'
import { loadOrCreateE2EEKeypair } from '../runtime/rpc/server/pairing/e2ee-keypair'

function readOwnPeerFingerprint(userDataPath: string): string | null {
  try {
    return fingerprintOrchestrationPeer(loadOrCreateE2EEKeypair(userDataPath).publicKeyB64)
  } catch {
    return null
  }
}

/**
 * Publishes this host's own routing identity and the identities of every paired server it can
 * route peer mail to (public-key SHA-256 fingerprints and runtimeIds only — never secrets).
 */
export async function readBotGroupPeersSnapshot(
  runtime: Pick<OrcaRuntimeService, 'getRuntimeId' | 'readMachineName'>
): Promise<BotGroupPeersSnapshot> {
  const userDataPath = getAppEnvironment().getPath('userData')
  const environments = await listEnvironments(userDataPath).catch(() => [])
  return {
    self: {
      runtimeId: runtime.getRuntimeId(),
      peerFingerprint: readOwnPeerFingerprint(userDataPath),
      machineName: runtime.readMachineName()
    },
    peers: environments.map((env) => ({
      environmentId: env.id,
      name: env.name,
      runtimeId: env.runtimeId ?? null,
      peerFingerprints: [
        ...new Set<string>(
          env.endpoints
            .map((ep) => ep.publicKeyB64)
            .filter((key): key is string => typeof key === 'string' && key.length > 0)
            .map((key) => fingerprintOrchestrationPeer(key))
        )
      ]
    }))
  }
}
