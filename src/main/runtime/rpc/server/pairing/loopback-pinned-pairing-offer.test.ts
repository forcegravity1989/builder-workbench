// A server pinned to loopback (SSH-managed orcad) must pair phones through Relay without ever widening its bind (STA-2370).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decodePairingOffer } from '../../../../../shared/remote-runtime/pairing/pairing'
import {
  _resetSecretStoreForTests,
  setSecretStore
} from '../../../../../shared/secure-storage/secret-store'
import { OrcaRuntimeService } from '../../../orca-runtime'
import { OrcaRuntimeRpcServer } from '../runtime-rpc'
import { createOwnerPairingOffer, requestRuntimePairingOffer } from './pairing-offer-requests'

const RELAY_HOST_ID = 'relayHostId00001'
const NOW = 1_800_000_000_000
const INVITE_EXPIRES_AT = NOW + 60_000

describe('pairing a loopback-pinned server', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('mints a Relay-only mobile offer and keeps listening on loopback', async () => {
    // Only Date: the offer schema checks invite expiry against now; server timers stay real.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    const userDataPath = mkdtempSync(join(tmpdir(), 'orca-loopback-pinned-pairing-'))
    const server = new OrcaRuntimeRpcServer({
      runtime: new OrcaRuntimeService(),
      userDataPath,
      enableWebSocket: true,
      wsPort: 0,
      pinnedBindHost: '127.0.0.1'
    })
    await server.start()
    server.setMobileRelayPairingProvider({
      createPairingRelay: async (relayDeviceId) => ({
        relay: {
          v: 1,
          directorUrl: 'https://director.example.com',
          cellUrl: 'https://cell.example.com',
          assignmentEpoch: 1,
          relayHostId: RELAY_HOST_ID,
          inviteToken: 'A'.repeat(43),
          e2eeFraming: 2,
          inviteExpiresAt: INVITE_EXPIRES_AT
        },
        binding: {
          relayHostId: RELAY_HOST_ID,
          relayDeviceId,
          ownerIdentityKey: 'owner',
          inviteExpiresAt: INVITE_EXPIRES_AT
        }
      }),
      onDeviceRevokeQueued: () => {},
      getEndpoints: async () => {
        throw new Error('unused')
      },
      provisionRelay: async () => {
        throw new Error('unused')
      }
    })
    const noRouteLookup = async (): Promise<null> => null
    try {
      const relayOffer = await createOwnerPairingOffer(
        server,
        { scope: 'mobile', relay: true },
        noRouteLookup
      )
      // Automatic mode is returned only after the Relay invite was minted and bound.
      expect(relayOffer).toMatchObject({
        available: true,
        endpoint: null,
        connectionMode: 'automatic'
      })

      // Without Relay there is no direct route to advertise, so LAN-only refuses instead of widening.
      const lanOffer = await createOwnerPairingOffer(server, { scope: 'mobile' }, noRouteLookup)
      expect(lanOffer).toMatchObject({ available: false, reason: 'invalid_advertised_endpoint' })

      expect(new URL(server.getWebSocketEndpoint()!).hostname).toBe('127.0.0.1')
    } finally {
      await server.stop()
      rmSync(userDataPath, { recursive: true, force: true })
    }
  })
})

function installWorkbenchSecretStore() {
  vi.stubEnv('ORCA_PRODUCT_NAME', 'Workbench')
  setSecretStore({
    isEncryptionAvailable: () => true,
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' }),
    encryptString: (token) => Buffer.from(Buffer.from(token).toReversed()),
    decryptString: (sealed) => Buffer.from(sealed.toReversed()).toString()
  })
}

it('keeps a team link reachable before first use across restart until revoked', async () => {
  installWorkbenchSecretStore()
  const userDataPath = mkdtempSync(join(tmpdir(), 'monica-team-link-'))
  const newServer = (wsPort = 0, pinnedBindHost?: string) =>
    new OrcaRuntimeRpcServer({
      runtime: new OrcaRuntimeService(),
      userDataPath,
      enableWebSocket: true,
      wsPort,
      pinnedBindHost
    })
  let server = newServer()
  try {
    await server.start()
    const options = { address: '10.0.0.1', reach: 'network' } as const
    const issued = await requestRuntimePairingOffer(server, {
      ...options,
      accessMode: 'team-read',
      teamBinding: { teamGroupId: 'team', memberId: 'owner' }
    })
    if (!issued.available) {
      throw new Error(issued.reason)
    }
    const port = Number(new URL(issued.endpoint).port)
    expect(server.getBoundWebSocketHost()).toBe('0.0.0.0')
    await server.stop()
    server = newServer(port, '127.0.0.1')
    await server.start()
    expect(server.getBoundWebSocketHost()).toBe('127.0.0.1')
    await server.stop()
    server = newServer(port)
    await server.start()
    expect(server.getDeviceRegistry()!.getDevice(issued.deviceId)?.lastSeenAt).toBe(0)
    expect(server.getBoundWebSocketHost()).toBe('0.0.0.0')
    expect(server.getRuntimeAccessLinkUrl(issued.deviceId)).toBe(issued.pairingUrl)
    expect(server.getDeviceRegistry()!.removeDevice(issued.deviceId)).toBe(true)
    expect((await requestRuntimePairingOffer(server, options)).available).toBe(true)
    await server.stop()
    server = newServer(port)
    await server.start()
    expect(server.getBoundWebSocketHost()).toBe('127.0.0.1')
    expect(server.getRuntimeAccessLinkUrl(issued.deviceId)).toBeNull()
  } finally {
    await server.stop()
    rmSync(userDataPath, { recursive: true, force: true })
    _resetSecretStoreForTests()
    vi.unstubAllEnvs()
  }
})

it('recalls the exact issued Monica pairing URL with its descriptor after restart', async () => {
  installWorkbenchSecretStore()
  const userDataPath = mkdtempSync(join(tmpdir(), 'monica-pairing-link-'))
  const newServer = () =>
    new OrcaRuntimeRpcServer({
      runtime: new OrcaRuntimeService(),
      userDataPath,
      enableWebSocket: true,
      wsPort: 0,
      pinnedBindHost: '127.0.0.1'
    })
  let server = newServer()
  try {
    await server.start()
    const issued = server.createPairingOffer({ address: '127.0.0.1', scope: 'runtime' })
    expect(issued.available).toBe(true)
    if (!issued.available) {
      throw new Error('Expected a runtime pairing offer')
    }
    const { publicKeyB64, hostDescriptor } = decodePairingOffer(issued.pairingUrl)
    expect(hostDescriptor).toBeDefined()
    const reference = {
      version: 1,
      deviceId: issued.deviceId,
      endpoint: issued.endpoint,
      publicKeyB64,
      address: '127.0.0.1',
      intent: 'local',
      webClientAvailable: false
    }
    expect(server.restoreRuntimePairingUrl(reference)?.pairingUrl).toBe(issued.pairingUrl)

    await server.stop()
    server = newServer()
    await server.start()
    expect(server.restoreRuntimePairingUrl(reference)?.pairingUrl).toBe(issued.pairingUrl)
    expect(server.getRuntimeAccessLinkUrl(issued.deviceId)).toBe(issued.pairingUrl)
    const modifiedEndpoint = new URL(issued.endpoint)
    modifiedEndpoint.hostname = 'localhost'
    expect(
      server.restoreRuntimePairingUrl({ ...reference, endpoint: modifiedEndpoint.toString() })
    ).toBeNull()
  } finally {
    await server.stop()
    rmSync(userDataPath, { recursive: true, force: true })
    _resetSecretStoreForTests()
    vi.unstubAllEnvs()
  }
})
