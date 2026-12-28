import type { RemoteRuntimeCallerIdentity } from '../../../../shared/remote-runtime-caller-identity'
import { toAuthenticatedDevice } from '../server/pairing/device-principal'
import type { E2EEAuthenticatedDevice } from '../server/mobile-e2ee-authenticated-device'
import type { DeviceKeyResolution } from './e2ee/mobile-e2ee-auth-validation'
import { resolveSocketDeviceKey, type SocketDeviceStores } from './mobile-socket-device-key'
import type { MobileSocketTransportMetadata } from './mobile-socket-wiring'

export function createMobileDeviceAuthResolvers(
  stores: SocketDeviceStores,
  metadata: MobileSocketTransportMetadata
): {
  resolveAuthenticatedDevice: (token: string, caller: RemoteRuntimeCallerIdentity | null) => E2EEAuthenticatedDevice | null
  resolveAuthenticatedDeviceKey: (deviceId: string) => DeviceKeyResolution<E2EEAuthenticatedDevice>
} {
  return {
    resolveAuthenticatedDevice: (token, caller) => {
      const device = stores.registry.validateToken(token)
      if (!device) {
        return null
      }
      // Outer relay authorization cannot choose Orca identity; E2EE resolves the device before readiness.
      if (metadata.transport === 'relay' && metadata.relayDeviceId !== device.deviceId) {
        return null
      }
      const effective = caller ? stores.registry.resolveMemberDevice(device, caller) : device
      return effective.deviceId === device.deviceId
        ? toAuthenticatedDevice(device, token)
        : {
            ...toAuthenticatedDevice(effective, token),
            teamLinkPrincipal: {
              deviceId: device.deviceId,
              credentialRevision: device.credentialRevision ?? 0
            }
          }
    },
    resolveAuthenticatedDeviceKey: (deviceId) => resolveSocketDeviceKey(stores, deviceId, metadata)
  }
}
