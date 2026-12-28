import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { findRunnableLocalCommand } from '../../ipc/preflight/preflight-command-exec'
import { buildLocalPreflightEnv } from '../../ipc/preflight/preflight-local-env'

let cachedBinary: string | null | undefined
let cachedFastLocalRoute: Record<string, never> | null = null

async function isExistingFile(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile()
  } catch {
    return false
  }
}

export async function probeWindowsWelinkCliExe(
  env: NodeJS.ProcessEnv,
  checkFile: (filePath: string) => Promise<boolean> | boolean = isExistingFile
): Promise<string | null> {
  const pathEntries = (env.PATH ?? env.Path ?? '')
    .split(';')
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean)

  for (const dir of pathEntries) {
    const directExe = join(dir, 'welink-cli.exe')
    if (await checkFile(directExe)) {
      return directExe
    }
  }

  for (const dir of pathEntries) {
    if (await checkFile(join(dir, 'welink-cli.cmd'))) {
      const npmExe = join(dir, 'node_modules', '@welink', 'welink-cli', 'welink-cli.exe')
      if (await checkFile(npmExe)) {
        return npmExe
      }
    }
  }

  const appData = env.APPDATA?.trim()
  if (appData) {
    const fallbackExe = join(
      appData,
      'npm',
      'node_modules',
      '@welink',
      'welink-cli',
      'welink-cli.exe'
    )
    if (await checkFile(fallbackExe)) {
      return fallbackExe
    }
  }

  return null
}

async function resolveCachedWindowsBinary(): Promise<string | null> {
  if (cachedBinary === undefined) {
    const env = buildLocalPreflightEnv() ?? process.env
    cachedBinary = await probeWindowsWelinkCliExe(env)
  }
  return cachedBinary
}

/**
 * On Windows, calling `welink-cli` spawns `cmd.exe -> node.exe -> wrapper.js -> welink-cli.exe`
 * (+115ms per invocation). Probing and invoking `welink-cli.exe` directly eliminates the wrapper
 * chain and smoothly falls back to `'welink-cli'` when absent.
 */
export async function resolveLocalWelinkCliBinary(): Promise<string> {
  if (process.platform !== 'win32') {
    return 'welink-cli'
  }
  return (await resolveCachedWindowsBinary()) ?? 'welink-cli'
}

export async function resolveFastWelinkRoute<TRoute extends { readonly wslDistro?: string }>(
  fallback: () => Promise<TRoute>
): Promise<TRoute | Record<string, never>> {
  if (cachedFastLocalRoute) {
    return cachedFastLocalRoute
  }
  if (process.platform === 'win32') {
    if (await resolveCachedWindowsBinary()) {
      cachedFastLocalRoute = {}
      return cachedFastLocalRoute
    }
  } else {
    const probe = await findRunnableLocalCommand('welink-cli', { terminationBarrier: true })
    if (probe.status === 'available') {
      cachedBinary = probe.binary ?? 'welink-cli'
      cachedFastLocalRoute = {}
      return cachedFastLocalRoute
    }
  }
  return fallback()
}

export function invalidateLocalWelinkCliBinaryCache(): void {
  cachedBinary = undefined
  cachedFastLocalRoute = null
}

export function _setLocalWelinkCliBinaryCacheForTests(binary: string | null | undefined): void {
  cachedBinary = binary
  cachedFastLocalRoute = null
}
