import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'

const verifiedNpmShim = new Map([
  ['claude.ps1', 'b5f3d62824ffd02d9e9ca8786868f4d1233d78a68a199d8e91d3cd3a9a11b4f7'],
  ['claude.cmd', '542d9d1ddde28df8887d15e13c583b0243589dd30a6f5ecc5dc844c344af1412']
])

async function nativeClaudeExecutable(command: string): Promise<string | null> {
  if (!isAbsolute(command)) {
    return null
  }
  const name = basename(command).toLowerCase()
  const info = await lstat(command)
  if (!info.isFile()) {
    return null
  }
  if (name === 'claude.exe') {
    return command
  }
  const hash = verifiedNpmShim.get(name)
  if (!hash || info.size > 4096) {
    return null
  }
  const source = (await readFile(command, 'utf8')).replaceAll('\r\n', '\n')
  if (createHash('sha256').update(source).digest('hex') !== hash) {
    return null
  }
  const exe = join(
    dirname(command),
    'node_modules',
    '@anthropic-ai',
    'claude-code',
    'bin',
    'claude.exe'
  )
  return (await lstat(exe)).isFile() ? exe : null
}

export async function resolveStockWindowsClaude(
  powerShellCommand: string,
  cmdCommand: string
): Promise<{ kind: 'ready'; executable: string } | { kind: 'not-installed' | 'launch-override' }> {
  if (!powerShellCommand && !cmdCommand) {
    return { kind: 'not-installed' }
  }
  const exe = await nativeClaudeExecutable(powerShellCommand)
  const cmdExe = await nativeClaudeExecutable(cmdCommand)
  return exe && cmdExe && relative(exe.toLowerCase(), cmdExe.toLowerCase()) === ''
    ? { kind: 'ready', executable: exe }
    : { kind: 'launch-override' }
}
