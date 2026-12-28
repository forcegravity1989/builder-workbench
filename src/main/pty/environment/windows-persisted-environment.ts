import {
  type WindowsNativeRegistryValue,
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

type RegistryScope = Record<string, WindowsNativeRegistryValue | undefined>

// Windows expands machine values before loading the user profile and user overrides.
// Only seed the built-ins available at each stage, never the parent's stale saved values.
export function resolveWindowsSavedEnvironment(
  machine: RegistryScope,
  user: RegistryScope,
  inherited: NodeJS.ProcessEnv,
  volatile: RegistryScope = {},
  previouslySaved?: ReadonlySet<string>
): Map<string, string> {
  const saved = new Map<string, string>()
  const available = new Map<string, string>()
  function seed(names: string[]): void {
    for (const name of names) {
      const value = inherited[name]
      if (value !== undefined) {
        available.set(name, value)
      }
    }
  }
  function load(scope: RegistryScope, existingOnly = false): void {
    for (const type of [WINDOWS_REG_SZ, WINDOWS_REG_EXPAND_SZ]) {
      const phase = new Map<string, string>()
      for (const [key, entry] of Object.entries(scope)) {
        if (entry?.type !== type || typeof entry.value !== 'string' || !key || key.includes('=')) {
          continue
        }
        const value =
          type === WINDOWS_REG_SZ
            ? entry.value
            : entry.value.replace(
                /%([^%]+)%/g,
                (match, reference: string) => available.get(reference.toUpperCase()) ?? match
              )
        phase.set(key.toUpperCase(), value)
      }
      for (const [name, value] of phase) {
        available.set(name, value)
        // PATH can be referenced by user variables but has its own launch-time merge.
        if (name !== 'PATH' && (!existingOnly || saved.has(name) || previouslySaved?.has(name))) {
          saved.set(name, value)
        }
      }
    }
  }
  seed(['ALLUSERSPROFILE', 'PROGRAMDATA', 'PUBLIC', 'SYSTEMDRIVE', 'SYSTEMROOT'])
  load(machine)
  seed([
    'APPDATA',
    'COMPUTERNAME',
    'LOCALAPPDATA',
    'PROGRAMFILES',
    'PROGRAMFILES(X86)',
    'PROGRAMW6432',
    'COMMONPROGRAMFILES',
    'COMMONPROGRAMFILES(X86)',
    'COMMONPROGRAMW6432',
    'USERPROFILE'
  ])
  load(user)
  // Login values such as USERNAME override saved defaults (SYSTEM) for this user.
  // Leave unrelated session-only names under the control of the launching process.
  load(volatile, true)
  return saved
}

function readSavedEnvironment(previouslySaved?: ReadonlySet<string>): Map<string, string> | null {
  try {
    const registry = loadWindowsNativeRegistry()
    const machine = registry.getRegistryKey(registry.HK.LM, MACHINE_ENVIRONMENT_KEY)
    const user = registry.getRegistryKey(registry.HK.CU, USER_ENVIRONMENT_KEY, true)
    const volatile = registry.getRegistryKey(registry.HK.CU, 'Volatile Environment', true)
    return machine && user && volatile
      ? resolveWindowsSavedEnvironment(machine, user, process.env, volatile, previouslySaved)
      : null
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
  const saved = readSavedEnvironment(observedNames)
  if (!saved) {
    return null
  }
  const removed = new Set([...observedNames].filter((name) => !saved.has(name)))
  for (const name of saved.keys()) {
    observedNames.add(name)
  }
  const env = Object.fromEntries(saved)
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
