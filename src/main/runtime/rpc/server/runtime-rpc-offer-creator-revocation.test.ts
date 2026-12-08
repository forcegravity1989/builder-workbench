// A paired client with a terminal can run `orca pair`; revoking that client must take the link it minted.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parsePairingCode } from '../../../../shared/remote-runtime/pairing/pairing'
import { OrcaRuntimeService } from '../../orca-runtime'
import { OrcaRuntimeRpcServer } from './runtime-rpc'

describe('revoking a paired client', () => {
  it('revokes the links minted from its terminal, used or not, and keeps the owner’s', async () => {
    const userDataPath = mkdtempSync(join(tmpdir(), 'orca-offer-creator-revoke-'))
    const server = new OrcaRuntimeRpcServer({
      runtime: new OrcaRuntimeService(),
      userDataPath,
      enableWebSocket: true,
      wsPort: 0
    })
    await server.start()
    try {
      const offer = (args: { name: string; createdByDeviceId?: string; artifactShare?: true }) => {
        const made = server.createPairingOffer({ address: '127.0.0.1', scope: 'runtime', ...args })
        if (!made.available) {
          throw new Error('WebSocket pairing unavailable')
        }
        return { deviceId: made.deviceId, token: parsePairingCode(made.pairingUrl)!.deviceToken }
      }
      const registry = server.getDeviceRegistry()!
      const teammate = offer({ name: 'Teammate' })
      registry.updateLastSeen(teammate.deviceId)
      const minted = offer({ name: 'Minted', createdByDeviceId: teammate.deviceId })
      registry.updateLastSeen(minted.deviceId)
      const unscanned = offer({ name: 'Unscanned', createdByDeviceId: teammate.deviceId })
      const owners = offer({ name: 'Owner' })
      const artifact = offer({ name: 'Artifact', artifactShare: true })
      const secondArtifact = offer({ name: 'Another artifact', artifactShare: true })

      // The owner's request never reuses a link the teammate minted.
      expect(unscanned.deviceId).not.toBe(owners.deviceId)
      expect(server.revokeRuntimeAccess(teammate.deviceId)).toBe(true)

      expect(registry.validateToken(minted.token)).toBeNull()
      expect(registry.validateToken(unscanned.token)).toBeNull()
      expect(registry.validateToken(owners.token)?.deviceId).toBe(owners.deviceId)
      expect(registry.getDevice(owners.deviceId)?.ticket).toBe(true)
      expect(artifact.deviceId).not.toBe(secondArtifact.deviceId)
      const firstBrowser = registry.forkDeviceKey(
        artifact.deviceId,
        Buffer.alloc(32, 1).toString('base64'),
        'First browser'
      )
      const secondBrowser = registry.forkDeviceKey(
        artifact.deviceId,
        Buffer.alloc(32, 2).toString('base64'),
        'Second browser'
      )
      registry.retireForkedTicket(firstBrowser.deviceId)
      registry.retireForkedTicket(secondBrowser.deviceId)
      expect(registry.validateToken(artifact.token)?.deviceId).toBe(artifact.deviceId)
      expect(registry.lookupDeviceKey(firstBrowser.deviceId).kind).toBe('found')
      expect(registry.lookupDeviceKey(secondBrowser.deviceId).kind).toBe('found')

      server.renewArtifactWorkspaceAccess(artifact.deviceId, Date.now() - 1)
      expect(registry.validateToken(artifact.token)).toBeNull()
      expect(registry.lookupDeviceKey(firstBrowser.deviceId).kind).toBe('refused')
      expect(server.revokeRuntimeAccess(artifact.deviceId)).toBe(true)
      expect(registry.lookupDeviceKey(secondBrowser.deviceId).kind).toBe('unknown')
      expect(registry.validateToken(secondArtifact.token)?.deviceId).toBe(secondArtifact.deviceId)
    } finally {
      await server.stop()
      rmSync(userDataPath, { recursive: true, force: true })
    }
  })
})
