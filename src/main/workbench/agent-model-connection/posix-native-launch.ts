import { lstat, realpath } from 'node:fs/promises'
import { basename, isAbsolute } from 'node:path'
import { runProcess } from '@orca/process-host'
import { resolveCommandOnLocalPath } from '../../ipc/command-path/command-path-resolver'
import { captureLoginShellEnvironment } from '../../startup/shell-environment/login-shell-environment'
import { resolveProfileLoadingShell } from '../../startup/shell-environment/hydrate-shell-path'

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
  if (!info.isFile() || (info.mode & 0o111) === 0) {
    return { kind: 'launch-override' }
  }
  const captured = await captureLoginShellEnvironment({
    env: options.env,
    startedAfter: Date.now()
  })
  if (captured.status !== 'captured') {
    return { kind: 'session-environment' }
  }
  const relevant = new Set([...Object.keys(options.env), ...Object.keys(captured.env)])
  for (const key of relevant) {
    if (
      (key === 'HOME' ||
        ['NODE_OPTIONS', 'NODE_PATH', 'ENV', 'BASH_ENV', 'ZDOTDIR'].includes(key) ||
        options.isConfigOverride(key)) &&
      options.env[key] !== captured.env[key]
    ) {
      return { kind: 'config-override' }
    }
  }
  if (captured.env.HOME !== options.home) {
    return { kind: 'config-override' }
  }
  const external = await resolveCommandOnLocalPath(command, { ...options, env: captured.env })
  if (!external || (await realpath(external)) !== executable) {
    return { kind: 'launch-override' }
  }
  if (!isAbsolute(command)) {
    const shell = resolveProfileLoadingShell()
    if (!shell) {
      return { kind: 'shell-override' }
    }
    const result = await runProcess({
      program: shell,
      args: ['-ilc', `command -v ${name}`],
      cwd: options.cwd,
      env: options.env,
      timeoutMs: 5_000,
      maxOutputBytes: 4096
    })
    const path = result.stdout.trim()
    if (result.code !== 0 || result.timedOut || result.outputTruncated || !isAbsolute(path)) {
      return { kind: 'shell-override' }
    }
    if ((await realpath(path)) !== executable) {
      return { kind: 'launch-override' }
    }
  }
  return { kind: 'ready', executable }
}
