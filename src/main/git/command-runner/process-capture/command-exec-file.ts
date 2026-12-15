import { existsSync } from 'node:fs'
import { win32 } from 'node:path'
import { isWindowsBatchScript } from '../../../../shared/shell/launch/windows-batch-spawn'
import { resolveWindowsCommand } from '../../../windows/windows-command-paths'
import { resolveCommand } from '../host-routing/wsl-command-resolution'
import { execFileCapture } from './exec-file-capture'
import { spawnCommandCapture, type CommandExecOptions } from './spawn-command-capture'

function hasPathSeparator(command: string): boolean {
  return command.includes('/') || command.includes('\\')
}

function isBareExtensionlessCommand(command: string): boolean {
  return !hasPathSeparator(command) && !/\.[A-Za-z0-9]+$/.test(command)
}

// Why (BW #1102): upstream v1.4.287 resolves bare local names with .com/.exe
// candidates only (libuv never spawns .cmd, and a bare name would search cwd
// first). npm-global CLIs that ship only a .cmd shim (codehub-cli) therefore
// landed on the System32 fallback and failed with ENOENT even though the shim
// was on PATH. Fall back to the BW PATH walk (.cmd → .exe → .bat) only when
// the upstream resolution missed, and adopt it only when it found an absolute
// path — the never-spawn-a-bare-name guarantee stays intact.
function resolveLocalWindowsBinary(
  command: string,
  upstreamBinary: string,
  env?: NodeJS.ProcessEnv
): string {
  if (process.platform !== 'win32' || !isBareExtensionlessCommand(command)) {
    return upstreamBinary
  }
  if (existsSync(upstreamBinary)) {
    return upstreamBinary
  }
  const shim = resolveWindowsCommand(command, env)
  // 判据必须是绝对路径而非「含分隔符」：相对 PATH 条目 join 后同样含分隔符，
  // 采纳即绕回上游专门加固的 cwd 劫持面。
  return win32.isAbsolute(shim) ? shim : upstreamBinary
}

/** WSL-aware execution for a fixed binary and argv; never pass shell fragments. */
export async function commandExecFileAsync(
  command: string,
  args: string[],
  options: CommandExecOptions = {}
): Promise<{ stdout: string; stderr: string }> {
  const { wslDistro, ...execOptions } = options
  const resolved = resolveCommand(command, args, options.cwd, wslDistro)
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
