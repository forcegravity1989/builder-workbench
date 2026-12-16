import { removeAppImageRuntimeEnv } from '../pty/shell-startup/appimage-terminal-env'
import {
  deleteEnvironmentVariables,
  overlayWindowsEnvironment
} from '../../shared/shell/launch/environment-overlay'

export type ProviderProcessLaunch = {
  command: string
  args: string[]
  /** Workspace directory used by the provider process itself. */
  cwd?: string
  /** Overlay on the inherited environment. */
  env?: Record<string, string>
  /** Keys stripped after the overlay. */
  envToDelete?: readonly string[]
}

export function resolveProviderChildEnv(
  launch: Pick<ProviderProcessLaunch, 'env' | 'envToDelete'>,
  baseEnv: NodeJS.ProcessEnv
): NodeJS.ProcessEnv {
  const childEnv =
    process.platform === 'win32'
      ? overlayWindowsEnvironment(baseEnv, launch.env)
      : { ...baseEnv, ...launch.env }
  removeAppImageRuntimeEnv(childEnv)
  deleteEnvironmentVariables(childEnv, launch.envToDelete ?? [])
  return childEnv
}
