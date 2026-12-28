import { isDeepStrictEqual } from 'node:util'
import type { AppliedConnection } from './connection-journal'
import {
  captureCopilotRegistryTables,
  copilotRegistryPath,
  matchesCopilotRegistry,
  planCopilotRegistry,
  type CopilotRegistration
} from './copilot-registry'
import { MAX_NATIVE_CONFIG_BYTES, readPrivateRegularFile } from './native-config'
import { hasCanonicalPath } from './native-credential'
import { ModelConnectionFailure } from './native-transaction'

export async function readCopilotRegistry(path: string): Promise<string | null> {
  if (!(await hasCanonicalPath(path))) {
    throw new ModelConnectionFailure('conflict', { path })
  }
  return readPrivateRegularFile(path)
}

export async function planCopilotConnection(
  settingsPath: string,
  registration: CopilotRegistration | null,
  previous: AppliedConnection | undefined
) {
  const path = copilotRegistryPath(settingsPath)
  if (previous && !previous.registry) {
    throw new ModelConnectionFailure('conflict', { path })
  }
  const before = await readCopilotRegistry(path)
  const owned = previous?.registry
  const reused = owned && isDeepStrictEqual(registration, owned.registration)
  let registry
  try {
    if (reused) {
      if (owned.path !== path || !matchesCopilotRegistry(before, owned.registration)) {
        throw new Error('Copilot registry ownership changed')
      }
      registry = { path, before, bridge: before, after: before }
    } else {
      registry = planCopilotRegistry(path, before, registration, owned)
    }
  } catch {
    throw new ModelConnectionFailure('conflict', { path })
  }
  if (
    [registry.bridge, registry.after].some(
      (text) => text !== null && Buffer.byteLength(text) > MAX_NATIVE_CONFIG_BYTES
    )
  ) {
    throw new ModelConnectionFailure('unknown', { path })
  }
  return {
    registry,
    appliedRegistry: registration
      ? {
          path,
          registration,
          created: owned?.created ?? before === null,
          originalTables: owned?.originalTables ?? captureCopilotRegistryTables(before)
        }
      : undefined
  }
}
