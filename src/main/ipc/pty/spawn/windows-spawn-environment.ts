import {
  applyWindowsLaunchEnvironment,
  readWindowsLaunchEnvironment
} from '../../../pty/environment/windows-persisted-environment'
import { deleteEnvironmentVariables } from '../../../../shared/shell/launch/environment-overlay'

export function prepareWindowsPtyEnvironment(
  explicitEnv: Record<string, string> | undefined,
  envToDelete: string[]
): Record<string, string> | undefined {
  const saved = readWindowsLaunchEnvironment()
  if (!saved) {
    return explicitEnv
  }
  const env = applyWindowsLaunchEnvironment({}, saved, explicitEnv)
  const supplied = new Set(Object.keys(explicitEnv ?? {}).map((key) => key.toUpperCase()))
  const removed = [...saved.removed].filter((name) => !supplied.has(name))
  // A live daemon from the previous version only deletes exact keys.
  envToDelete.push(...removed)
  deleteEnvironmentVariables(env, envToDelete, 'win32')
  for (const key of Object.keys(process.env)) {
    const name = key.toUpperCase()
    if (supplied.has(name)) {
      continue
    }
    if (saved.removed.has(name) && key !== name) {
      envToDelete.push(key)
    }
    // Match the spelling inherited by a daemon started from the same environment.
    if (key !== name && Object.hasOwn(env, name)) {
      env[key] = env[name]
      delete env[name]
    }
  }
  return env
}
