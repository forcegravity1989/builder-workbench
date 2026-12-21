import {
  MIN_COMPATIBLE_RUNTIME_CLIENT_VERSION,
  RUNTIME_PROTOCOL_VERSION
} from '../../../shared/remote-runtime/protocol/protocol-version'

// Pairing verifies the wire contract before saving a host. A team link has no desktop graph.
export function projectStatus(runtimeId: string) {
  return {
    runtimeId,
    deviceScope: 'runtime',
    accessMode: 'team-read',
    rendererGraphEpoch: 0,
    graphStatus: 'unavailable',
    authoritativeWindowId: null,
    liveTabCount: 0,
    liveLeafCount: 0,
    capabilities: [],
    runtimeProtocolVersion: RUNTIME_PROTOCOL_VERSION,
    minCompatibleRuntimeClientVersion: MIN_COMPATIBLE_RUNTIME_CLIENT_VERSION
  }
}
