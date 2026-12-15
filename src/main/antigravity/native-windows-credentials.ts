import { join } from 'node:path'
import {
  loadWindowsSecurity,
  loadWindowsSecurityAsync,
  type WindowsSecurityAddon
} from '../../shared/secure-storage/windows-security-addon'
import {
  decodeAntigravityWindowsToken,
  parseAntigravityWindowsSnapshot,
  projectAntigravityWindowsToken
} from './native-windows-token-decode'
import {
  createAntigravityFileCredentialBackend,
  isAntigravityContainerOrWslHost,
  isAntigravityFileStorageHost
} from './native-file-credentials'
import type { AntigravityCredentialBackend } from './native-account-service'

const unifiedTarget = 'gemini:antigravity-unified'
const legacyTarget = 'gemini:antigravity'
const nativeTargets = [unifiedTarget, legacyTarget] as const

function credentialUser(target: string): string {
  return target === unifiedTarget ? 'antigravity-unified' : 'antigravity'
}

export function getAntigravityWindowsHome(env: NodeJS.ProcessEnv): string {
  const home = Object.entries(env).find(([key]) => key.toUpperCase() === 'USERPROFILE')?.[1]
  if (!home) {
    throw new Error('Antigravity requires USERPROFILE to locate its Windows credentials.')
  }
  return home
}

function security() {
  const loaded = loadWindowsSecurity()
  if ('error' in loaded) {
    throw new Error('The Antigravity Windows credential store is unavailable.')
  }
  return loaded.addon
}

class NativeCredentialReadFailure extends Error {
  constructor(readonly win32Code: number) {
    super('The Antigravity Windows credential store could not be read.')
  }
}

function readNativeBytes(target?: string): Uint8Array | null {
  const addon = security()
  const targets = target !== undefined ? [target] : nativeTargets
  let firstFailure: unknown
  for (const candidate of targets) {
    try {
      const bytes = readNativeBytesWith(addon, candidate)
      if (bytes !== null) {
        return bytes
      }
    } catch (error) {
      if (!(error instanceof NativeCredentialReadFailure)) {
        throw error
      }
      firstFailure ??= error
    }
  }
  if (firstFailure) {
    throw firstFailure
  }
  return null
}

/** Whether Credential Manager holds agy's login; loads the addon without blocking, never prompts. */
export async function hasAntigravityWindowsCredential(target?: string): Promise<boolean> {
  const loaded = await loadWindowsSecurityAsync()
  if ('error' in loaded) {
    throw new Error('The Antigravity Windows credential store is unavailable.')
  }
  const targets = target !== undefined ? [target] : nativeTargets
  let firstFailure: unknown
  for (const candidate of targets) {
    try {
      if (readNativeBytesWith(loaded.addon, candidate) !== null) {
        return true
      }
    } catch (error) {
      if (!(error instanceof NativeCredentialReadFailure)) {
        throw error
      }
      firstFailure ??= error
    }
  }
  if (firstFailure) {
    throw firstFailure
  }
  return false
}

function readNativeBytesWith(
  addon: Pick<WindowsSecurityAddon, 'readGenericCredential'>,
  target: string
): Uint8Array | null {
  let bytes: Uint8Array | null
  try {
    bytes = addon.readGenericCredential(target)
  } catch (error) {
    if (
      error instanceof Error &&
      'syscall' in error &&
      error.syscall === 'CredReadW' &&
      'win32Code' in error &&
      typeof error.win32Code === 'number' &&
      Number.isInteger(error.win32Code) &&
      error.win32Code > 0
    ) {
      if (error.win32Code === 1168) {
        return null
      }
      throw new NativeCredentialReadFailure(error.win32Code)
    }
    throw new Error('The Antigravity Windows credential store could not be read.')
  }
  if (bytes !== null && (!(bytes instanceof Uint8Array) || bytes.byteLength > 2560)) {
    throw new Error('The Antigravity Windows credential store could not be read.')
  }
  return bytes
}

export async function readAntigravityWindowsCredentialContents(
  target?: string
): Promise<string | null> {
  const bytes = readNativeBytes(target)
  try {
    return bytes === null
      ? null
      : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new Error('The Antigravity Windows credential store could not be read.')
  }
}

export async function readAntigravityWindowsCredential(target?: string) {
  const bytes = readNativeBytes(target)
  return bytes === null ? null : projectAntigravityWindowsToken(bytes)
}

function writeNative(contents: string, target: string) {
  const bytes = Buffer.from(contents, 'utf8')
  if (bytes.length > 2560) {
    throw new Error('Antigravity credentials exceed the Windows credential size limit.')
  }
  try {
    security().writeGenericCredential(target, credentialUser(target), bytes)
  } catch {
    throw new Error('The Antigravity Windows credential store could not be updated.')
  }
}

export async function writeAntigravityWindowsCredential(contents: string, target = unifiedTarget) {
  parseAntigravityWindowsSnapshot(contents)
  writeNative(contents, target)
  if ((await readAntigravityWindowsCredential(target))?.contents !== contents) {
    throw new Error('The Antigravity Windows credential update could not be verified.')
  }
}

export function isAntigravityWindowsFileHost(env: NodeJS.ProcessEnv): boolean {
  const folded = Object.fromEntries(
    Object.entries(env).map(([key, value]) => [key.toUpperCase(), value])
  )
  return isAntigravityFileStorageHost(folded) || isAntigravityContainerOrWslHost()
}

export function createAntigravityWindowsCredentialBackend(
  home: string,
  isFileHost = isAntigravityWindowsFileHost
): AntigravityCredentialBackend {
  const file = createAntigravityFileCredentialBackend(
    join(home, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'),
    parseAntigravityWindowsSnapshot
  )
  async function effective() {
    if (isFileHost(process.env)) {
      return { current: await file.read(), file: true, target: unifiedTarget }
    }
    let nativeError: unknown
    for (const target of nativeTargets) {
      try {
        const bytes = readNativeBytes(target)
        if (bytes !== null) {
          const decoded = decodeAntigravityWindowsToken(bytes)
          if (decoded) {
            return {
              current: projectAntigravityWindowsToken(bytes, decoded),
              file: false,
              target
            }
          }
          nativeError ??= new Error(
            'The Antigravity Windows credential store could not be decoded.'
          )
        }
      } catch (error) {
        if (!(error instanceof NativeCredentialReadFailure)) {
          throw error
        }
        nativeError ??= error
      }
    }
    const current = await file.read()
    if (!current && nativeError) {
      throw nativeError
    }
    return { current, file: current !== null, target: unifiedTarget }
  }
  return {
    parse: parseAntigravityWindowsSnapshot,
    async read() {
      return (await effective()).current
    },
    async write(contents, expected) {
      parseAntigravityWindowsSnapshot(contents)
      const route = await effective()
      if ((route.current?.contents ?? null) !== expected) {
        throw new Error(
          'The native Antigravity credential changed during selection; refresh before retrying.'
        )
      }
      await (route.file ? file.write(contents, expected) : writeNative(contents, route.target))
      if ((await effective()).current?.contents !== contents) {
        throw new Error('The Antigravity Windows credential update could not be verified.')
      }
    }
  }
}
