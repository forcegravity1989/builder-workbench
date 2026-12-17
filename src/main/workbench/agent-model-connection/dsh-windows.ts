import { createHash } from 'node:crypto'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { resolveCommandOnLocalPath } from '../../ipc/command-path/command-path-resolver'
import { resolveWindowsNativeLaunch, type WindowsNativeLaunch } from './windows-native-launch'

export type DshCommand = 'dsh' | 'dsh-tui' | 'dst'
const shims = {
  dsh: {
    cmd: '7260a2b06b0bea7ec592638641e766b5bdf1b405bb67d55892d79711bfc1e4d3',
    ps1: 'cf5f9145710ff9353b195fbee9e47cde6b3037ca06644616919a92a2ad3456c8',
    entry: 'node_modules/@deepseek-ai/dsh/lib/bin.js'
  },
  tui: {
    cmd: '7f75c43acbb08ecd7506a463dda39fd0ec3900a5281a698fa13e4486822de15c',
    ps1: '37bd8a1bbb57f9d2a0b468c445bc3e006b31eafaef669803388e7b5918a084e2',
    entry: 'node_modules/@deepseek-harness-tui/dsh-tui/bin/dsh-tui.js'
  }
} as const

type Options = {
  env: NodeJS.ProcessEnv
  cwd: string
  home: string
  isConfigOverride(name: string): boolean
}

async function nodeExecutable(path: string): Promise<string | null> {
  return basename(path).toLowerCase() === 'node.exe' && (await lstat(path)).isFile()
    ? realpath(path)
    : null
}

async function nativeScript(
  path: string,
  kind: DshCommand,
  options: Options
): Promise<string | null> {
  const name = basename(path).toLowerCase()
  const ext = name.endsWith('.ps1') ? 'ps1' : name.endsWith('.cmd') ? 'cmd' : null
  const info = await lstat(path)
  if (!ext || !info.isFile() || info.size > 4096) {
    return null
  }
  const supported = kind === 'dsh' ? shims.dsh : shims.tui
  const source = (await readFile(path, 'utf8')).replaceAll('\r\n', '\n')
  if (createHash('sha256').update(source).digest('hex') !== supported[ext]) {
    return null
  }
  const node = await resolveCommandOnLocalPath('node', options)
  if (!node || !(await nodeExecutable(node))) {
    return null
  }
  const sibling = join(dirname(path), 'node.exe')
  const local = await lstat(sibling).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error
    }
    return null
  })
  if (
    local &&
    (!local.isFile() ||
      (await realpath(sibling)).toLowerCase() !== (await realpath(node)).toLowerCase())
  ) {
    return null
  }
  const script = join(dirname(path), supported.entry)
  const target = await lstat(script)
  if (!target.isFile() || !(await readFile(script, 'utf8')).startsWith('#!/usr/bin/env node\n')) {
    return null
  }
  return realpath(script)
}

export function resolveWindowsDshCommand(
  command: string,
  kind: DshCommand,
  options: Options
): Promise<WindowsNativeLaunch> {
  return resolveWindowsNativeLaunch(command, {
    ...options,
    nativeExecutable: (path) => nativeScript(path, kind, options)
  })
}

export function resolveWindowsDshNode(options: Options): Promise<WindowsNativeLaunch> {
  return resolveWindowsNativeLaunch('node', { ...options, nativeExecutable: nodeExecutable })
}
