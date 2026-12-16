import { lstatSync, statSync } from 'node:fs'
import { win32 } from 'node:path'
import { isBareWindowsExecutable } from '@orca/process-host/windows-path-executable'
import { isWindowsBatchScript } from '../../../../shared/shell/launch/windows-batch-spawn'
import { resolveWindowsCommand } from '../../../windows/windows-command-paths'
import { resolveCommand } from '../host-routing/wsl-command-resolution'
import { execFileCapture } from './exec-file-capture'
import { spawnCommandCapture, type CommandExecOptions } from './spawn-command-capture'

function isExistingFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile()
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return false
    }
    // Store app aliases are reparse points libuv launches but stat cannot follow.
    try {
      return !lstatSync(filePath).isDirectory()
    } catch {
      return false
    }
  }
}

function resolveAbsoluteWindowsPathEnv(env: NodeJS.ProcessEnv | undefined): NodeJS.ProcessEnv {
  const source = env ?? process.env
  const pathKey = Object.keys(source).find(
    (key) => key.toLowerCase() === 'path' && source[key] !== undefined
  )
  const fallbackKey =
    pathKey || source === process.env
      ? undefined
      : Object.keys(process.env).find(
          (key) => key.toLowerCase() === 'path' && process.env[key] !== undefined
        )
  const rawPath = (pathKey ? source[pathKey] : fallbackKey ? process.env[fallbackKey] : '') ?? ''
  const absolutePath = rawPath
    .split(';')
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter((entry) => entry.length > 0 && win32.isAbsolute(entry))
    .join(';')
  return { PATH: absolutePath }
}

function resolveLocalWindowsBinary(
  command: string,
  resolvedBinary: string,
  env: NodeJS.ProcessEnv | undefined
): string {
  if (
    process.platform !== 'win32' ||
    isExistingFile(resolvedBinary) ||
    !isBareWindowsExecutable(command)
  ) {
    return resolvedBinary
  }
  const candidate = resolveWindowsCommand(command, resolveAbsoluteWindowsPathEnv(env))
  if (
    candidate !== command &&
    win32.isAbsolute(candidate) &&
    isWindowsBatchScript(candidate) &&
    isExistingFile(candidate)
  ) {
    return candidate
  }
  return resolvedBinary
}

/** WSL-aware execution for a fixed binary and argv; never pass shell fragments. */
export async function commandExecFileAsync(
  command: string,
  args: string[],
  options: CommandExecOptions = {}
): Promise<{ stdout: string; stderr: string }> {
  const { wslDistro, ...execOptions } = options
  const resolved = resolveCommand(command, args, options.cwd, wslDistro, { env: options.env })
  const binary =
    resolved.wsl === null
      ? resolveLocalWindowsBinary(command, resolved.binary, options.env)
      : resolved.binary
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
