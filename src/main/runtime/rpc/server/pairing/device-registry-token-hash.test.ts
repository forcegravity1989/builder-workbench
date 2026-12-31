import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../../../shared/file-write/windows-transient-lock-removal'
import {
  _resetSecretStoreForTests,
  setSecretStore
} from '../../../../../shared/secure-storage/secret-store'
import * as secureFile from '../../../../../shared/secure-storage/secure-file'
import { classifyE2EEAuth } from '../../mobile/e2ee/mobile-e2ee-auth-validation'
import { devicePrincipalOf, fingerprintAuthenticatedPairingCredential } from './device-principal'
import { DeviceRegistry } from './device-registry'
import { hashPairingToken, MAX_PAIRING_TOKEN_LENGTH } from './device-token-hash'
import { DEVICE_REGISTRY_FILENAME } from './mobile-pairing-files'

const REPLACEMENT_TOKEN = '1'.repeat(48)

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orca-device-token-hash-'))
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  _resetSecretStoreForTests()
  removeTreeSync(dir)
})

function readRawRegistry(): string {
  return readFileSync(join(dir, DEVICE_REGISTRY_FILENAME), 'utf8')
}

function installWorkbenchSecretStore(): void {
  vi.stubEnv('ORCA_PRODUCT_NAME', 'Workbench')
  setSecretStore({
    isEncryptionAvailable: () => true,
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' }),
    encryptString: (token) => Buffer.from(Buffer.from(token).toReversed()),
    decryptString: (sealed) => Buffer.from(sealed.toReversed()).toString()
  })
}

describe('hashed bearer tokens in orca-devices.json', () => {
  it('reuses a durable team link after first use and restart across groups, never after removal', () => {
    installWorkbenchSecretStore()
    const registry = new DeviceRegistry(dir)
    const options = {
      accessMode: 'team-read' as const,
      teamBinding: { teamGroupId: 'a', memberId: 'owner' }
    }
    const other = { ...options, teamBinding: { teamGroupId: 'b', memberId: 'OWNER' } }
    const first = registry.getOrCreatePendingDevice('Team', 'runtime', 'network', [], options)
    registry.setPairingEndpoint(first.deviceId, 'ws://10.0.0.1:6768')
    registry.rotatePendingDevice('Personal', 'runtime')
    expect(registry.getOrCreatePendingDevice('Team', 'runtime', 'network', [], other).token).toBe(
      first.token
    )
    registry.updateLastSeen(first.deviceId)
    const restarted = new DeviceRegistry(dir)
    const reuse = () => restarted.getOrCreatePendingDevice('Team', 'runtime', 'network', [], other)
    expect(reuse()).toMatchObject({
      deviceId: first.deviceId,
      token: first.token,
      teamBinding: options.teamBinding,
      lastSeenAt: expect.any(Number)
    })
    restarted.setPairingEndpoint(first.deviceId, 'ws://10.0.0.2:6768')
    expect(reuse().pairingEndpoint).toBe('ws://10.0.0.2:6768')
    expect(reuse().lastSeenAt).toBeGreaterThan(0)
    const second = restarted.addDevice('Old', 'runtime', 'network', [], other)
    expect(reuse).toThrow()
    expect(
      restarted.getOrCreatePendingDevice('Team', 'runtime', 'network', [], {
        ...other,
        teamLinkDeviceId: first.deviceId
      }).token
    ).toBe(first.token)
    restarted.removeDevice(first.deviceId)
    expect(() =>
      restarted.getOrCreatePendingDevice('Team', 'runtime', 'network', [], {
        ...other,
        teamLinkDeviceId: first.deviceId
      })
    ).toThrow()
    expect(reuse().token).toBe(second.token)
  })

  it('keeps grants on their own link and forgets a removed member', () => {
    installWorkbenchSecretStore()
    const registry = new DeviceRegistry(dir)
    const link = (memberId: string) =>
      registry.addDevice('Team', 'runtime', 'network', [], {
        accessMode: 'team-read',
        teamBinding: { teamGroupId: 'a', memberId }
      })
    const first = link('owner')
    const visitor = { memberId: 'guest', name: 'Guest' }
    const child = registry.resolveMemberDevice(first, visitor)
    expect(registry.setAccessMode(child.deviceId, 'full')).toBe(true)
    for (const other of [link('owner'), link('another')]) {
      expect(registry.resolveMemberDevice(other, visitor)).toMatchObject({
        parentDeviceId: other.deviceId,
        accessMode: 'team-read'
      })
    }
    expect(registry.resolveMemberDevice(first, { ...visitor, memberId: 'GUEST' })).toMatchObject({
      deviceId: child.deviceId,
      accessMode: 'full'
    })
    expect(registry.resolveMemberDevice(first, { ...visitor, memberId: ' ' }).deviceId).toBe(
      first.deviceId
    )
    registry.removeDevice(child.deviceId)
    expect(registry.resolveMemberDevice(first, visitor).accessMode).toBe('team-read')
  })

  it('stores only SHA-256 hashes on disk while authenticating across restarts', () => {
    const registry = new DeviceRegistry(dir)
    const paired = registry.addDevice('Phone', 'mobile')
    const unscanned = registry.addDevice('Printed QR', 'runtime')
    registry.updateLastSeen(paired.deviceId)

    // Paired devices drop their plaintext token from memory too.
    expect(registry.getSessionToken(paired.deviceId)).toBeUndefined()
    // Pending offers remain reusable in memory during the same session.
    expect(registry.getSessionToken(unscanned.deviceId)).toBe(unscanned.token)

    // Exchanging a ticket stores only exchangeTokenHash, never plaintext.
    registry.exchangePairingTicket(paired.deviceId, paired.token, REPLACEMENT_TOKEN)

    const rawBeforeRestart = readRawRegistry()
    expect(rawBeforeRestart).not.toContain(paired.token)
    expect(rawBeforeRestart).not.toContain(unscanned.token)
    expect(rawBeforeRestart).not.toContain(REPLACEMENT_TOKEN)
    expect(rawBeforeRestart).not.toContain('"token":')
    expect(rawBeforeRestart).not.toContain('"exchangeToken":')

    // After restart, both the unscanned pre-restart QR and the exchanged replacement authenticate.
    const reloaded = new DeviceRegistry(dir)
    expect(reloaded.validateToken(unscanned.token)?.deviceId).toBe(unscanned.deviceId)

    const promoted = reloaded.validateToken(REPLACEMENT_TOKEN)
    expect(promoted?.deviceId).toBe(paired.deviceId)
    expect(devicePrincipalOf(promoted!, REPLACEMENT_TOKEN).callerFingerprint).toBe(
      fingerprintAuthenticatedPairingCredential(paired.token)
    )
    expect(reloaded.validateToken(paired.token)).toBeNull()
    expect(readRawRegistry()).not.toContain(REPLACEMENT_TOKEN)
  })

  it('recalls a sealed Monica runtime link after first sighting and restart, until revoked', () => {
    installWorkbenchSecretStore()
    const registry = new DeviceRegistry(dir)
    const offer = registry.getOrCreatePendingDevice('Desktop', 'runtime')
    const hostDescriptor = { installationId: '12345678-1234-4123-8123-123456789abc' }
    registry.setPairingEndpoint(offer.deviceId, 'wss://desktop.example', hostDescriptor)

    const restartedPending = new DeviceRegistry(dir)
    expect(restartedPending.getOrCreatePendingDevice('Desktop', 'runtime').deviceId).toBe(
      offer.deviceId
    )
    restartedPending.updateLastSeen(offer.deviceId)
    expect(restartedPending.getSessionToken(offer.deviceId)).toBeUndefined()
    expect(restartedPending.getWorkbenchRuntimeLink(offer.deviceId)?.token).toBe(offer.token)
    expect(readRawRegistry()).not.toContain(offer.token)

    const restartedPaired = new DeviceRegistry(dir)
    expect(restartedPaired.getWorkbenchRuntimeLink(offer.deviceId)).toMatchObject({
      token: offer.token,
      pairingEndpoint: 'wss://desktop.example',
      pairingHostDescriptor: hostDescriptor
    })
    expect(restartedPaired.removeDevice(offer.deviceId)).toBe(true)
    expect(restartedPending.getWorkbenchRuntimeLink(offer.deviceId)).toBeNull()
    expect(new DeviceRegistry(dir).validateToken(offer.token)).toBeNull()
  })

  it('migrates a legacy Monica bearer and recalls it from sealed storage after restart', () => {
    installWorkbenchSecretStore()
    const deviceId = 'legacy-desktop'
    const token = 'legacy-runtime-bearer'
    const pairingEndpoint = 'wss://desktop.example'
    writeFileSync(
      join(dir, DEVICE_REGISTRY_FILENAME),
      JSON.stringify([
        {
          deviceId,
          pairingEndpoint,
          scope: 'runtime',
          token,
          pairedAt: 1000,
          lastSeenAt: 2000
        }
      ])
    )

    new DeviceRegistry(dir)
    const raw = readRawRegistry()
    expect(raw).not.toContain(token)
    expect(raw).not.toContain('"token":')
    expect(JSON.parse(raw)).toMatchObject([
      {
        deviceId,
        pairingEndpoint,
        tokenHash: hashPairingToken(token),
        sealedWorkbenchPairingToken: expect.any(String)
      }
    ])

    const restarted = new DeviceRegistry(dir)
    expect(restarted.getSessionToken(deviceId)).toBeUndefined()
    expect(restarted.getWorkbenchRuntimeLink(deviceId)).toMatchObject({
      deviceId,
      pairingEndpoint,
      token
    })
    expect(restarted.validateToken(token)?.deviceId).toBe(deviceId)
  })

  it('recalls an unscanned Monica offer only until its expiry, including after restart', () => {
    installWorkbenchSecretStore()
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    const offerTtlMs = 60_000
    const registry = new DeviceRegistry(dir)
    const offer = registry.getOrCreatePendingDevice('Desktop', 'runtime', 'network', [], {
      offerTtlMs
    })

    const restarted = new DeviceRegistry(dir)
    expect(restarted.getSessionToken(offer.deviceId)).toBeUndefined()
    expect(offer.offerExpiresAt).toBe(now + offerTtlMs)
    clock.mockReturnValue(now + offerTtlMs - 1)
    expect(restarted.getWorkbenchRuntimeLink(offer.deviceId)?.token).toBe(offer.token)

    clock.mockReturnValue(now + offerTtlMs)
    expect(restarted.getWorkbenchRuntimeLink(offer.deviceId)).toBeNull()
    expect(restarted.validateToken(offer.token)).toBeNull()
  })

  it('verifies sealed recovery before replacing a legacy Monica plaintext row', () => {
    vi.stubEnv('ORCA_PRODUCT_NAME', 'Workbench')
    const legacyToken = 'legacy-runtime-bearer'
    writeFileSync(
      join(dir, DEVICE_REGISTRY_FILENAME),
      JSON.stringify([
        {
          deviceId: 'legacy-desktop',
          scope: 'runtime',
          token: legacyToken,
          pairedAt: 1000,
          lastSeenAt: 2000
        },
        {
          deviceId: 'old-phone',
          scope: 'mobile',
          token: 'legacy-mobile-bearer',
          pairedAt: 1000,
          lastSeenAt: 2000
        }
      ])
    )
    setSecretStore({
      isEncryptionAvailable: () => true,
      describeProtectionGap: () => null,
      describeSealing: () => ({ kind: 'os-keychain' }),
      encryptString: () => Buffer.from('sealed'),
      decryptString: () => 'wrong-token'
    })
    const legacy = new DeviceRegistry(dir)
    expect(readRawRegistry()).toContain(legacyToken)
    expect(legacy.getWorkbenchRuntimeLink('legacy-desktop')?.token).toBe(legacyToken)
    expect(legacy.removeDevice('old-phone')).toBe(true)
    expect(new DeviceRegistry(dir).validateToken('legacy-mobile-bearer')).toBeNull()
    expect(() => legacy.getOrCreatePendingDevice('Desktop', 'runtime')).toThrow()
    expect(JSON.parse(readRawRegistry())).toHaveLength(1)
  })

  it('migrates legacy plaintext rows on startup without breaking existing pairings', () => {
    const legacyToken = 'legacy-paired-device-token-0123456789abcdef'
    const legacyExchange = 'a'.repeat(48)
    const path = join(dir, DEVICE_REGISTRY_FILENAME)
    writeFileSync(
      path,
      JSON.stringify([
        {
          deviceId: 'legacy-phone',
          name: 'Old iPhone',
          token: legacyToken,
          scope: 'mobile',
          pairedAt: 1000,
          lastSeenAt: 2000
        },
        {
          deviceId: 'legacy-exchanging',
          name: 'Old Desktop',
          token: 'b'.repeat(48),
          exchangeToken: legacyExchange,
          ticket: true,
          ticketFirstSeenAt: 2000,
          scope: 'runtime',
          pairedAt: 1000,
          lastSeenAt: 2000
        }
      ])
    )

    const registry = new DeviceRegistry(dir)

    // Disk file is migrated in place so no plaintext bearer tokens remain at rest.
    const raw = readRawRegistry()
    expect(raw).not.toContain(legacyToken)
    expect(raw).not.toContain(legacyExchange)
    expect(raw).not.toContain('"token":')
    expect(raw).not.toContain('"exchangeToken":')

    // Existing paired phone still authenticates with the exact same callerFingerprint.
    const phone = registry.validateToken(legacyToken)
    expect(phone?.deviceId).toBe('legacy-phone')
    expect(devicePrincipalOf(phone!, legacyToken).callerFingerprint).toBe(
      fingerprintAuthenticatedPairingCredential(legacyToken)
    )

    // Pending legacy exchange still promotes cleanly.
    const desktop = registry.validateToken(legacyExchange)
    expect(desktop?.deviceId).toBe('legacy-exchanging')
    expect(registry.validateToken('b'.repeat(48))).toBeNull()
  })

  it('preserves delegated phone callerFingerprint across host restarts without plaintext tokens', () => {
    const registry = new DeviceRegistry(dir)
    const desktop = registry.addDevice('Desktop', 'runtime')
    registry.updateLastSeen(desktop.deviceId)

    const [first] = registry.upsertDelegatedMobileDevices(desktop, [
      { phoneKey: 'phone-1', name: 'Pixel' }
    ])
    const [second] = registry.upsertDelegatedMobileDevices(desktop, [
      { phoneKey: 'phone-1', name: 'Pixel' }
    ])

    expect(first?.token).toBeDefined()
    expect(second?.token).toBe(first?.token)
    expect(second?.credentialRevision).toBeUndefined()
    expect(readRawRegistry()).not.toContain(first!.token)
    expect(registry.validateToken(first!.token)?.deviceId).toBe(first!.deviceId)
    const originalFingerprint = fingerprintAuthenticatedPairingCredential(first!.token)

    // After a host restart, the delegated row rotates its token while preserving callerFingerprint.
    const afterFirstRestart = new DeviceRegistry(dir)
    const [third] = afterFirstRestart.upsertDelegatedMobileDevices(desktop, [
      { phoneKey: 'phone-1', name: 'Pixel' }
    ])
    expect(third?.deviceId).toBe(first?.deviceId)
    expect(third?.token).not.toBe(first?.token)
    expect(third?.credentialRevision).toBe(1)
    expect(devicePrincipalOf(third!, third!.token).callerFingerprint).toBe(originalFingerprint)
    expect(readRawRegistry()).not.toContain(third!.token)

    // A second restart still preserves the exact original callerFingerprint.
    const afterSecondRestart = new DeviceRegistry(dir)
    const [fourth] = afterSecondRestart.upsertDelegatedMobileDevices(desktop, [
      { phoneKey: 'phone-1', name: 'Pixel' }
    ])
    expect(fourth?.deviceId).toBe(first?.deviceId)
    expect(fourth?.credentialRevision).toBe(2)
    expect(devicePrincipalOf(fourth!, fourth!.token).callerFingerprint).toBe(originalFingerprint)
    expect(afterSecondRestart.validateToken(fourth!.token)?.deviceId).toBe(first!.deviceId)
  })

  it('replaces unreusable pre-restart pending offers instead of accumulating across serve restarts', () => {
    vi.stubEnv('ORCA_PRODUCT_NAME', 'Workbench')
    const firstBoot = new DeviceRegistry(dir)
    const offer1 = firstBoot.getOrCreatePendingDevice('Headless', 'runtime', 'this-computer', [], {
      headlessOffer: true
    })
    const advertised = firstBoot.getOrCreatePendingDevice('Headless', 'runtime', 'network', [], {
      headlessOffer: true
    })
    expect(advertised.deviceId).toBe(offer1.deviceId)
    expect(advertised.pairingReach).toBe('network')
    expect(firstBoot.listPendingDevices('runtime')).toHaveLength(1)
    expect(readRawRegistry()).not.toContain(offer1.token)
    expect(readRawRegistry()).not.toContain('sealedWorkbenchPairingToken')
    expect(firstBoot.validateToken(offer1.token)?.deviceId).toBe(offer1.deviceId)

    const secondBoot = new DeviceRegistry(dir)
    const offer2 = secondBoot.getOrCreatePendingDevice('Headless', 'runtime', 'network', [], {
      headlessOffer: true
    })
    expect(offer2.deviceId).not.toBe(offer1.deviceId)
    expect(secondBoot.listPendingDevices('runtime')).toHaveLength(1)
    expect(secondBoot.validateToken(offer1.token)).toBeNull()
    expect(secondBoot.validateToken(offer2.token)?.deviceId).toBe(offer2.deviceId)

    const thirdBoot = new DeviceRegistry(dir)
    const offer3 = thirdBoot.getOrCreatePendingDevice('Headless', 'runtime', 'network', [], {
      headlessOffer: true
    })
    expect(thirdBoot.listPendingDevices('runtime')).toHaveLength(1)
    expect(thirdBoot.validateToken(offer3.token)?.deviceId).toBe(offer3.deviceId)
  })

  it('keeps orca-devices.json intact when startup hash migration fails on a partially corrupt registry', () => {
    const legacyToken = 'legacy-paired-phone-token-0123456789abcdef'
    writeFileSync(
      join(dir, DEVICE_REGISTRY_FILENAME),
      JSON.stringify([
        {
          deviceId: 'legacy-phone',
          name: 'iPhone',
          token: legacyToken,
          scope: 'mobile',
          pairedAt: 1000,
          lastSeenAt: 2000
        },
        { deviceId: 'corrupt-row', bogus: true }
      ])
    )
    vi.spyOn(secureFile, 'writeDurableSecureJsonFile').mockImplementationOnce(() => {
      throw new Error('disk full')
    })

    const firstBoot = new DeviceRegistry(dir)
    expect(firstBoot.validateToken(legacyToken)?.deviceId).toBe('legacy-phone')
    expect(
      readdirSync(dir).some((name) => name.startsWith(`${DEVICE_REGISTRY_FILENAME}.corrupt-`))
    ).toBe(true)

    // Restarting after the interrupted startup write must still load and authenticate the phone, then migrate cleanly.
    const nextBoot = new DeviceRegistry(dir)
    expect(nextBoot.validateToken(legacyToken)?.deviceId).toBe('legacy-phone')
    const raw = readRawRegistry()
    expect(raw).not.toContain(legacyToken)
    expect(raw).not.toContain('"token":')
  })

  it('rejects oversized bearer token candidates at the E2EE auth and registry boundaries', () => {
    const oversized = 'x'.repeat(MAX_PAIRING_TOKEN_LENGTH + 1)
    expect(
      classifyE2EEAuth(JSON.stringify({ type: 'e2ee_auth', deviceToken: oversized }), null)
    ).toEqual({ kind: 'invalid' })
    expect(
      classifyE2EEAuth(
        JSON.stringify({
          type: 'e2ee_auth',
          v: 2,
          transcriptHashB64: 'hash',
          deviceToken: oversized
        }),
        { transcriptHashB64: 'hash' }
      )
    ).toEqual({ kind: 'invalid' })

    const registry = new DeviceRegistry(dir)
    const device = registry.addDevice('Phone', 'mobile')
    expect(registry.validateToken(oversized)).toBeNull()
    expect(registry.validateToken(device.token)?.deviceId).toBe(device.deviceId)
  })
})
