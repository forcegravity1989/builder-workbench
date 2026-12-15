import { lstat, realpath } from 'node:fs/promises'
import { basename } from 'node:path'
import { resolveCommandOnLocalPath } from '../../ipc/command-path/command-path-resolver'
import { isStockPosixExecutable } from './posix-native-executable'

export type PosixNativeLaunch =
  | { kind: 'ready'; executable: string }
  | {
      kind:
        | 'not-installed'
        | 'config-override'
        | 'launch-override'
        | 'shell-override'
        | 'session-environment'
    }

export async function resolvePosixNativeLaunch(
  command: string,
  options: {
    env: NodeJS.ProcessEnv
    cwd: string
    home: string
    shellPath?: string
    isConfigOverride(name: string): boolean
  }
): Promise<PosixNativeLaunch> {
  const name = basename(command)
  if (!/^(?:claude|opencode2?|dsh(?:-tui)?|dst|node)$/u.test(name)) {
    return { kind: 'launch-override' }
  }
  const found = await resolveCommandOnLocalPath(command, options)
  if (!found) {
    return { kind: 'not-installed' }
  }
  const executable = await realpath(found)
  const info = await lstat(executable)
  if (
    !info.isFile() ||
    (info.mode & 0o111) === 0 ||
    !(await isStockPosixExecutable(executable, name))
  ) {
    return { kind: 'launch-override' }
  }
  return { kind: 'ready', executable }
}
