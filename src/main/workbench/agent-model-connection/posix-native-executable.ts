import { open } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { canonicalNativePath, parseNativeConfig, readPrivateRegularFile } from './native-config'

const packages: Record<string, readonly string[]> = {
  claude: ['@anthropic-ai/claude-code'],
  opencode: ['opencode-ai', '@opencode/cli'],
  opencode2: ['opencode-ai', '@opencode/cli'],
  dsh: ['@deepseek-ai/dsh'],
  'dsh-tui': ['@deepseek-harness-tui/dsh-tui'],
  dst: ['@deepseek-harness-tui/dsh-tui']
}
const nativeHeaders = new Set([
  '7f454c46',
  'feedface',
  'cefaedfe',
  'feedfacf',
  'cffaedfe',
  'cafebabe',
  'bebafeca',
  'cafebabf',
  'bfbafeca'
])

export async function isStockPosixExecutable(path: string, command: string): Promise<boolean> {
  const handle = await open(path, 'r')
  try {
    const header = Buffer.alloc(4)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    if (bytesRead === 4 && nativeHeaders.has(header.toString('hex'))) {
      return true
    }
  } finally {
    await handle.close()
  }
  const accepted = packages[command]
  if (!accepted) {
    return false
  }
  const binName = command === 'opencode2' ? 'opencode' : command
  for (let directory = dirname(path); ; directory = dirname(directory)) {
    const text = await readPrivateRegularFile(join(directory, 'package.json'))
    if (text !== null) {
      parseNativeConfig(text)
      const manifest = JSON.parse(text) as { name?: unknown; bin?: unknown }
      if (typeof manifest.name === 'string' && accepted.includes(manifest.name)) {
        const bin =
          typeof manifest.bin === 'string'
            ? manifest.bin
            : manifest.bin && typeof manifest.bin === 'object' && !Array.isArray(manifest.bin)
              ? (manifest.bin as Record<string, unknown>)[binName]
              : undefined
        const scope = manifest.name.startsWith('@') ? manifest.name.split('/')[0] : null
        const modules = scope ? dirname(dirname(directory)) : dirname(directory)
        if (
          basename(directory) !== basename(manifest.name) ||
          (scope && basename(dirname(directory)) !== scope) ||
          basename(modules) !== 'node_modules' ||
          typeof bin !== 'string' ||
          isAbsolute(bin)
        ) {
          return false
        }
        const entry = await canonicalNativePath(resolve(directory, bin))
        const inside = relative(directory, entry)
        return entry === path && inside !== '..' && !inside.startsWith('../') && !isAbsolute(inside)
      }
    }
    if (directory === dirname(directory)) {
      return false
    }
  }
}
