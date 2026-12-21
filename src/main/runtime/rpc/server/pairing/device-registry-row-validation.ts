import { RuntimeHostDescriptorSchema } from '../../../../../shared/remote-runtime/host-status/runtime-host-descriptor'
import type { DeviceScope } from '../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { RelayDeviceBinding } from '../../../mobile-cloud-relay/pairing/relay-revoke-outbox'
import type { DeviceEntry, DeviceOrcaAccount } from './device-entry'
import { parseMobilePushRegistration } from '../../../../../shared/notifications/mobile-push-contract'
import { isDevicePublicKeyB64 } from '../../../../../shared/remote-runtime/pairing/device-key-proof'
import { isExchangeDeviceToken } from '../../../../../shared/remote-runtime/pairing/ticket-exchange-contract'
import { RUNTIME_DEVICE_GRANTS, type RuntimeDeviceGrant } from '../../callers/rpc-method-permission'
import { isRecord } from '../../../../../shared/agent-status/child-work/agent-status-child-work-value-guards'
import { NETWORK_SOURCE_CLASSES } from '../../transports/websocket/source-admission/network-source-class'
import { isPairingTokenHash } from './device-token-hash'

const GRANTABLE: ReadonlySet<string> = new Set(RUNTIME_DEVICE_GRANTS)

function isRuntimeDeviceGrant(value: unknown): value is RuntimeDeviceGrant {
  return typeof value === 'string' && GRANTABLE.has(value)
}

export function validGrants(value: unknown, scope: DeviceScope): RuntimeDeviceGrant[] | undefined {
  if (scope !== 'runtime' || !Array.isArray(value)) {
    return undefined
  }
  const grants = [...new Set(value.filter(isRuntimeDeviceGrant))].sort()
  return grants.length > 0 ? grants : undefined
}

export function validRelayBinding(
  value: unknown,
  deviceId: string
): RelayDeviceBinding | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  return value.relayDeviceId === deviceId &&
    typeof value.relayHostId === 'string' &&
    typeof value.ownerIdentityKey === 'string'
    ? {
        relayHostId: value.relayHostId,
        relayDeviceId: deviceId,
        ownerIdentityKey: value.ownerIdentityKey,
        ...(typeof value.inviteExpiresAt === 'number' && Number.isFinite(value.inviteExpiresAt)
          ? { inviteExpiresAt: value.inviteExpiresAt }
          : {})
      }
    : undefined
}

function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** Null for a row without a usable identity; the caller must treat the registry as doubtful. */
function validOrcaAccount(value: unknown): DeviceOrcaAccount | undefined {
  return typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    'name' in value &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.name === 'string'
    ? {
        id: value.id,
        name: value.name,
        ...('computer' in value && typeof value.computer === 'string' && value.computer
          ? { computer: value.computer }
          : {})
      }
    : undefined
}

export function normalizeLoadedDeviceRow(device: unknown): DeviceEntry | null {
  if (
    !isRecord(device) ||
    typeof device.deviceId !== 'string' ||
    !device.deviceId ||
    !isTimestamp(device.pairedAt) ||
    !isTimestamp(device.lastSeenAt)
  ) {
    return null
  }
  return {
    ...device,
    deviceId: device.deviceId,
    name: typeof device.name === 'string' ? device.name : '',
    accessMode:
      device.accessMode === 'team-read' || device.accessMode === 'full'
        ? device.accessMode
        : undefined,
    avatar:
      typeof device.avatar === 'string' && device.avatar.length <= 4096 ? device.avatar : undefined,
    pairingEndpoint:
      typeof device.pairingEndpoint === 'string' && device.pairingEndpoint.length <= 4096
        ? device.pairingEndpoint
        : undefined,
    pairingHostDescriptor: RuntimeHostDescriptorSchema.safeParse(device.pairingHostDescriptor).data,
    sealedWorkbenchPairingToken:
      typeof device.sealedWorkbenchPairingToken === 'string' &&
      device.sealedWorkbenchPairingToken.length <= 4096
        ? device.sealedWorkbenchPairingToken
        : undefined,
    teamBinding:
      isRecord(device.teamBinding) &&
      typeof device.teamBinding.teamGroupId === 'string' &&
      device.teamBinding.teamGroupId.length > 0 &&
      typeof device.teamBinding.memberId === 'string' &&
      device.teamBinding.memberId.length > 0
        ? { teamGroupId: device.teamBinding.teamGroupId, memberId: device.teamBinding.memberId }
        : undefined,
    // Why: a non-string bearer can never match, so the row stays listed but inert.
    token: typeof device.token === 'string' ? device.token : undefined,
    tokenHash: isPairingTokenHash(device.tokenHash) ? device.tokenHash : undefined,
    pairedAt: device.pairedAt,
    lastSeenAt: device.lastSeenAt,
    lastSourceClass: NETWORK_SOURCE_CLASSES.find((value) => value === device.lastSourceClass),
    // Legacy registries held phones only; missing scope must not grant CLI powers.
    scope: device.scope === 'runtime' ? 'runtime' : 'mobile',
    grants: validGrants(device.grants, device.scope === 'runtime' ? 'runtime' : 'mobile'),
    relayBinding: validRelayBinding(device.relayBinding, device.deviceId),
    mobilePairingConnectionMode:
      device.mobilePairingConnectionMode === 'local-only' ? 'local-only' : 'automatic',
    // Older grants reached the network; preserve all-interface binding on reconnect.
    pairingReach:
      device.pairingReach === 'this-computer' || device.pairingReach === 'relay'
        ? device.pairingReach
        : 'network',
    // Bad push metadata must not fail registry load and strand all devices.
    pushRegistration: parseMobilePushRegistration(device.pushRegistration),
    hasRegisteredOwnPush: device.hasRegisteredOwnPush === true ? true : undefined,
    projectDeviceHash:
      typeof device.projectDeviceHash === 'string' &&
      /^[a-f0-9]{64}$/.test(device.projectDeviceHash)
        ? device.projectDeviceHash
        : undefined,
    parentDeviceId: typeof device.parentDeviceId === 'string' ? device.parentDeviceId : undefined,
    delegatedBrowser: device.delegatedBrowser === true ? true : undefined,
    orcaAccount: validOrcaAccount(device.orcaAccount),
    phoneKey: typeof device.phoneKey === 'string' ? device.phoneKey : undefined,
    credentialRevision:
      typeof device.credentialRevision === 'number' &&
      Number.isSafeInteger(device.credentialRevision) &&
      device.credentialRevision > 0
        ? device.credentialRevision
        : undefined,
    callerFingerprint:
      typeof device.callerFingerprint === 'string' && device.callerFingerprint.length > 0
        ? device.callerFingerprint
        : undefined,
    // Unreadable expiry fails open to today's never-expiring offer.
    offerExpiresAt: isTimestamp(device.offerExpiresAt) ? device.offerExpiresAt : undefined,
    ticket: device.ticket === true ? true : undefined,
    bearerRetired: device.bearerRetired === true ? true : undefined,
    exchangeToken: isExchangeDeviceToken(device.exchangeToken) ? device.exchangeToken : undefined,
    exchangeTokenHash: isPairingTokenHash(device.exchangeTokenHash)
      ? device.exchangeTokenHash
      : undefined,
    ticketFirstSeenAt: isTimestamp(device.ticketFirstSeenAt) ? device.ticketFirstSeenAt : undefined,
    servesSessionBrowsers: device.servesSessionBrowsers === true ? true : undefined,
    createdByDeviceId:
      typeof device.createdByDeviceId === 'string' ? device.createdByDeviceId : undefined,
    originClientInstanceId:
      typeof device.originClientInstanceId === 'string' ? device.originClientInstanceId : undefined,
    ...validDeviceKeyFields(device)
  }
}

// Malformed keyed rows stay keyed and unauthenticatable; never fall back to bearer auth.
function validDeviceKeyFields(
  device: Record<string, unknown>
): Pick<DeviceEntry, 'credentialKind' | 'devicePublicKeyB64' | 'forkedFrom' | 'ephemeral'> {
  if (device.credentialKind !== 'device-key') {
    return {
      credentialKind: undefined,
      devicePublicKeyB64: undefined,
      forkedFrom: undefined,
      ephemeral: undefined
    }
  }
  return {
    credentialKind: 'device-key',
    devicePublicKeyB64: isDevicePublicKeyB64(device.devicePublicKeyB64)
      ? device.devicePublicKeyB64
      : undefined,
    forkedFrom: typeof device.forkedFrom === 'string' ? device.forkedFrom : undefined,
    ephemeral: device.ephemeral === true ? true : undefined
  }
}
