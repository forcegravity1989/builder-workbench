import { getSecretStore, hasSecretStore } from '../../../../../shared/secure-storage/secret-store'
import { isWorkbenchProduct } from '../../../../startup/workbench-product'
import { isExpiredPairingOffer, type DeviceEntry } from './device-entry'
import { matchesDeviceToken } from './device-token-hash'

export function isWorkbenchRuntimeLink(device: DeviceEntry): boolean {
  return (
    isWorkbenchProduct() &&
    device.scope === 'runtime' &&
    !device.parentDeviceId &&
    !device.delegatedBrowser &&
    !device.ephemeral &&
    !device.credentialKind &&
    !device.bearerRetired &&
    !isExpiredPairingOffer(device, Date.now())
  )
}

export class WorkbenchPairingProtectionError extends Error {}

function osKeychain() {
  if (!hasSecretStore()) {
    throw new WorkbenchPairingProtectionError('Monica pairing-link protection is unavailable.')
  }
  const store = getSecretStore()
  if (
    store.mockKeychain?.() ||
    !store.isEncryptionAvailable('electron-sync') ||
    store.describeSealing?.().kind !== 'os-keychain'
  ) {
    throw new WorkbenchPairingProtectionError(
      'Monica pairing links require OS-protected credential storage.'
    )
  }
  return store
}

export function protectWorkbenchRuntimeLinkToken(device: DeviceEntry): DeviceEntry {
  if (
    !device.token ||
    !isWorkbenchRuntimeLink(device) ||
    !matchesDeviceToken(device, device.token)
  ) {
    return device
  }
  const store = osKeychain()
  try {
    const sealed = store.encryptString(device.token)
    if (store.decryptString(sealed) === device.token) {
      return { ...device, sealedWorkbenchPairingToken: sealed.toString('base64') }
    }
  } catch (error) {
    throw new WorkbenchPairingProtectionError(
      'Monica could not protect this pairing link with OS credential storage.',
      { cause: error }
    )
  }
  throw new WorkbenchPairingProtectionError(
    'Monica could not verify the pairing link in OS credential storage.'
  )
}

export function readProtectedWorkbenchRuntimeLinkToken(device: DeviceEntry): string | undefined {
  if (!device.sealedWorkbenchPairingToken || !isWorkbenchRuntimeLink(device)) {
    return undefined
  }
  try {
    const token = osKeychain().decryptString(
      Buffer.from(device.sealedWorkbenchPairingToken, 'base64')
    )
    return matchesDeviceToken(device, token) ? token : undefined
  } catch {
    return undefined
  }
}
