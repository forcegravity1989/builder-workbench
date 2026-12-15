import { resolveCommandOnLocalPath } from '../../ipc/command-path/command-path-resolver'

export type WindowsNativeLaunch =
  | { kind: 'ready'; executable: string }
  | { kind: 'not-installed' | 'launch-override' | 'shell-override' | 'config-override' | 'unknown' }

export async function resolveWindowsNativeLaunch(
  command: string,
  options: {
    env: NodeJS.ProcessEnv
    cwd: string
    home: string
    isConfigOverride(name: string): boolean
    nativeExecutable(path: string): Promise<string | null>
  }
): Promise<WindowsNativeLaunch> {
  const commandPath = await resolveCommandOnLocalPath(command, options)
  if (!commandPath) {
    return { kind: 'not-installed' }
  }
  const executable = await options.nativeExecutable(commandPath)
  return executable ? { kind: 'ready', executable } : { kind: 'launch-override' }
}
