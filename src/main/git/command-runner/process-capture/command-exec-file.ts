import { stat } from 'node:fs/promises'
import {
  isBareWindowsExecutable,
  resolveWindowsPathExecutable
} from '@orca/process-host/windows-path-executable'
import { isWindowsBatchScript } from '../../../../shared/shell/launch/windows-batch-spawn'
import { resolveCommand, type ResolvedCommand } from '../host-routing/wsl-command-resolution'
import { execFileCapture } from './exec-file-capture'
import { spawnCommandCapture, type CommandExecOptions } from './spawn-command-capture'

const WINDOWS_NATIVE_EXECUTABLE_EXT = /\.(com|exe)$/i
const WINDOWS_KNOWN_EXECUTABLE_EXT = /\.(com|exe|cmd|bat)$/i
const WINDOWS_SHIM_EXTENSIONS = ['.cmd', '.bat'] as const

async function isExistingFile(filePath: string): Promise<boolean> {
  return stat(filePath).then(
    (info) => info.isFile(),
    () => false
  )
}

async function resolveWindowsBinary(
  command: string,
  resolved: ResolvedCommand,
  env?: NodeJS.ProcessEnv
): Promise<string> {
  if (
    process.platform !== 'win32' ||
    resolved.wsl !== null ||
    !isBareWindowsExecutable(command) ||
    WINDOWS_KNOWN_EXECUTABLE_EXT.test(command) ||
    WINDOWS_NATIVE_EXECUTABLE_EXT.test(resolved.binary)
  ) {
    return resolved.binary
  }
  for (const ext of WINDOWS_SHIM_EXTENSIONS) {
    const candidate = resolveWindowsPathExecutable(`${command}${ext}`, env)
    if (await isExistingFile(candidate)) {
      return candidate
    }
  }
  return resolved.binary
}

/** WSL-aware execution for a fixed binary and argv; never pass shell fragments. */
export async function commandExecFileAsync(
  command: string,
  args: string[],
  options: CommandExecOptions = {}
): Promise<{ stdout: string; stderr: string }> {
  const { wslDistro, ...execOptions } = options
  const resolved = resolveCommand(command, args, options.cwd, wslDistro, { env: options.env })
  const binary = await resolveWindowsBinary(command, resolved, options.env)
  if (isWindowsBatchScript(binary)) {
    return spawnCommandCapture(binary, resolved.args, {
      ...execOptions,
      cwd: resolved.cwd
    })
  }
  const { stdout, stderr } = await execFileCapture(binary, resolved.args, {
    cwd: resolved.cwd,
    encoding: execOptions.encoding ?? 'utf-8',
    maxBuffer: execOptions.maxBuffer,
    timeout: execOptions.timeout,
    env: execOptions.env,
    stdin: execOptions.stdin,
    signal: execOptions.signal
  })
  return { stdout: stdout as string, stderr: stderr as string }
}
