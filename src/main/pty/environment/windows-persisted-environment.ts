import {
  loadWindowsNativeRegistry,
  WINDOWS_REG_EXPAND_SZ,
  WINDOWS_REG_SZ
} from '../../windows/windows-native-registry'
import { MACHINE_ENVIRONMENT_KEY, USER_ENVIRONMENT_KEY } from './windows-path-registry-reader'
import {
  deleteEnvironmentVariables,
  overlayWindowsEnvironment
} from '../../../shared/shell/launch/environment-overlay'
import { stripInheritedAgentSessionEnv } from '../../../shared/agent-launch/startup/parent-agent-session-env'

type SavedValue = { value: string; expand: boolean }
type SavedEnvironment = Map<string, SavedValue>

function readSavedEnvironment(): SavedEnvironment | null {
  try {
    const registry = loadWindowsNativeRegistry()
    const machine = registry.getRegistryKey(registry.HK.LM, MACHINE_ENVIRONMENT_KEY)
    const user = registry.getRegistryKey(registry.HK.CU, USER_ENVIRONMENT_KEY, true)
    if (!machine || !user) {
      return null
    }
    const saved: SavedEnvironment = new Map()
    for (const scope of [machine, user]) {
      for (const [key, entry] of Object.entries(scope)) {
        const name = key.toUpperCase()
        // PATH has its own machine/user merge and preserves entries added by launchers.
        if (!name || name === 'PATH' || name.includes('=') || typeof entry?.value !== 'string') {
          continue
        }
        if (entry.type === WINDOWS_REG_SZ || entry.type === WINDOWS_REG_EXPAND_SZ) {
          saved.set(name, { value: entry.value, expand: entry.type === WINDOWS_REG_EXPAND_SZ })
        }
      }
    }
    return saved
  } catch {
    return null
  }
}

// Remember names before the first launch so removing a saved value can mask the stale
// inherited copy. An unrelated variable injected by the parent remains available.
const observedNames = new Set(process.platform === 'win32' ? readSavedEnvironment()?.keys() : [])

export type WindowsLaunchEnvironment = {
  env: Record<string, string>
  removed: Set<string>
}

export function readWindowsLaunchEnvironment(): WindowsLaunchEnvironment | null {
  if (process.platform !== 'win32') {
    return null
  }
  const saved = readSavedEnvironment()
  if (!saved) {
    return null
  }
  const removed = new Set([...observedNames].filter((name) => !saved.has(name)))
  const resolve = (name: string, chain: ReadonlySet<string>): string | undefined => {
    if (removed.has(name) || chain.has(name) || chain.size >= 32) {
      return undefined
    }
    const entry = saved.get(name)
    if (!entry) {
      return process.env[name]
    }
    if (!entry.expand) {
      return entry.value
    }
    const seen = new Set([...chain, name])
    return entry.value.replace(
      /%([^%]+)%/g,
      (match, reference: string) => resolve(reference.toUpperCase(), seen) ?? match
    )
  }
  const env = Object.fromEntries(
    [...saved].map(([name, entry]) => {
      observedNames.add(name)
      return [name, resolve(name, new Set()) ?? entry.value]
    })
  )
  stripInheritedAgentSessionEnv(env, { platform: 'win32' })
  return { env, removed }
}

export function applyWindowsLaunchEnvironment(
  base: Record<string, string>,
  saved: WindowsLaunchEnvironment | null,
  explicit?: Record<string, string>
): Record<string, string> {
  if (!saved) {
    return base
  }
  const env = overlayWindowsEnvironment(base, saved.env)
  deleteEnvironmentVariables(env, saved.removed, 'win32')
  return explicit ? overlayWindowsEnvironment(env, explicit) : env
}
