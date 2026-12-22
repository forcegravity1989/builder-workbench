import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFakeWindowsSecurity } from '../../shared/secure-storage/windows-security-addon.test-fixture'
import {
  resetWindowsSecurityLoadForTests,
  setWindowsSecurityForTests
} from '../../shared/secure-storage/windows-security-addon'
import {
  createAntigravityWindowsCredentialBackend,
  hasAntigravityWindowsCredential,
  readAntigravityWindowsCredential
} from './native-windows-credentials'
import { antigravityUnifiedSessionFlagPath, writeUnifiedSessionFlag } from './native-credential-slot'

const UNIFIED_TARGET = 'gemini:antigravity-unified'
const LEGACY_TARGET = 'gemini:antigravity'

const unifiedPayload = (accessToken: string, refreshToken = 'refresh-unified') =>
  JSON.stringify({
    token: {
      access_token: accessToken,
      token_type: 'Bearer',
      refresh_token: refreshToken,
      expiry: '2026-12-15T11:03:33.3160917+08:00'
    },
    auth_method: 'consumer',
    unified: true,
    id_token_email: 'user@example.invalid',
    writer_id: 'agy-1.5.30'
  })

const legacyPayload = (accessToken: string, refreshToken = 'refresh-legacy') =>
  JSON.stringify({
    auth_method: 'consumer',
    token: {
      access_token: accessToken,
      token_type: 'Bearer',
      refresh_token: refreshToken,
      expiry: '2026-12-15T11:03:33Z'
    }
  })

function credReadError(win32Code: number): Error & { syscall: string; win32Code: number } {
  return Object.assign(new Error(`CredReadW failed with Win32 error ${win32Code}`), {
    syscall: 'CredReadW',
    win32Code
  })
}

let dir: string
const unifiedFlag = () => antigravityUnifiedSessionFlagPath({ userHome: dir, keyringBypassed: false })

beforeEach(() => {
  vi.stubEnv('AGY_UNIFIED_LOGIN', '1')
  dir = mkdtempSync(join(tmpdir(), 'orca-agy-win-cred-test-'))
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  resetWindowsSecurityLoadForTests()
  rmSync(dir, { recursive: true, force: true })
})

describe('Windows Antigravity credential target compatibility', () => {
  it('detects and updates the selected unified target using the previous bytes as its CAS baseline', async () => {
    const fake = createFakeWindowsSecurity()
    const compare = vi.spyOn(fake, 'compareAndWriteGenericCredential')
    setWindowsSecurityForTests(fake)

    const initial = unifiedPayload('access-unified-1')
    const updated = unifiedPayload('access-unified-2')
    fake.writeGenericCredential(UNIFIED_TARGET, 'antigravity-unified', Buffer.from(initial))
    await writeUnifiedSessionFlag(unifiedFlag())

    expect(await hasAntigravityWindowsCredential(UNIFIED_TARGET)).toBe(true)
    expect(await readAntigravityWindowsCredential(UNIFIED_TARGET)).toMatchObject({
      contents: initial,
      authMethod: 'consumer',
      accessToken: 'access-unified-1',
      refreshToken: 'refresh-unified'
    })

    const backend = createAntigravityWindowsCredentialBackend(dir, () => false)
    expect(await backend.read()).toMatchObject({ contents: initial })
    await backend.write(updated, initial)
    expect(compare).toHaveBeenCalledWith(
      UNIFIED_TARGET,
      'antigravity-unified',
      Buffer.from(updated),
      Buffer.from(initial)
    )
    expect(fake.readGenericCredential(UNIFIED_TARGET)).toEqual(Buffer.from(updated))
    expect(fake.readGenericCredential(LEGACY_TARGET)).toBeNull()
  })

  it('falls back to legacy for detection and refuses to overwrite a credential changed during CAS', async () => {
    const fake = createFakeWindowsSecurity()
    setWindowsSecurityForTests(fake)

    const initial = legacyPayload('access-legacy-1')
    const refreshed = legacyPayload('access-legacy-refresh')
    fake.writeGenericCredential(LEGACY_TARGET, 'antigravity', Buffer.from(initial))

    expect(await hasAntigravityWindowsCredential()).toBe(true)
    expect(await readAntigravityWindowsCredential()).toMatchObject({ contents: initial })

    const backend = createAntigravityWindowsCredentialBackend(dir, () => false)
    expect(await backend.read()).toMatchObject({ contents: initial })
    await expect(
      backend.write(legacyPayload('access-legacy-2'), initial, () => {
        fake.writeGenericCredential(LEGACY_TARGET, 'antigravity', Buffer.from(refreshed))
      })
    ).rejects.toThrow('credential changed during selection')
    expect(fake.readGenericCredential(LEGACY_TARGET)).toEqual(Buffer.from(refreshed))
    expect(fake.readGenericCredential(UNIFIED_TARGET)).toBeNull()
  })

  it('follows the active slot when both Windows credential targets are populated', async () => {
    const fake = createFakeWindowsSecurity()
    setWindowsSecurityForTests(fake)

    const unified = unifiedPayload('access-unified')
    const legacy = legacyPayload('access-legacy')
    const nextLegacy = legacyPayload('access-legacy-next')
    fake.writeGenericCredential(UNIFIED_TARGET, 'antigravity-unified', Buffer.from(unified))
    fake.writeGenericCredential(LEGACY_TARGET, 'antigravity', Buffer.from(legacy))
    await writeUnifiedSessionFlag(unifiedFlag())

    const backend = createAntigravityWindowsCredentialBackend(dir, () => false)
    expect(await backend.read()).toMatchObject({ contents: unified })
    await backend.write(nextLegacy, unified)
    expect(existsSync(unifiedFlag())).toBe(false)
    expect(await backend.read()).toMatchObject({ contents: nextLegacy })
    expect(await readAntigravityWindowsCredential(UNIFIED_TARGET)).toMatchObject({ contents: unified })
    expect(await readAntigravityWindowsCredential(LEGACY_TARGET)).toMatchObject({
      contents: nextLegacy
    })

    fake.writeGenericCredential(UNIFIED_TARGET, 'antigravity-unified', Buffer.from('not-json'))
    expect(await readAntigravityWindowsCredential()).toMatchObject({ contents: nextLegacy })
  })

  it('publishes the unified flag after staging a fresh login without an existing keyring slot', async () => {
    const fake = createFakeWindowsSecurity()
    const blindWrite = vi.spyOn(fake, 'writeGenericCredential')
    setWindowsSecurityForTests(fake)

    expect(await hasAntigravityWindowsCredential()).toBe(false)
    expect(await readAntigravityWindowsCredential()).toBeNull()

    const backend = createAntigravityWindowsCredentialBackend(dir, () => false)
    expect(await backend.read()).toBeNull()
    const fresh = unifiedPayload('access-fresh')
    await backend.write(fresh, null)
    expect(blindWrite).not.toHaveBeenCalled()
    expect(existsSync(unifiedFlag())).toBe(true)
    expect(await backend.read()).toMatchObject({ contents: fresh })
  })

  it('treats CredReadW 1168 as absent and propagates non-1168 read errors when no fallback exists', async () => {
    const fake = createFakeWindowsSecurity()
    const readSpy = vi.spyOn(fake, 'readGenericCredential')
    setWindowsSecurityForTests(fake)

    readSpy.mockImplementation((target) => {
      if (target === UNIFIED_TARGET) {
        throw credReadError(1168)
      }
      return Buffer.from(legacyPayload('access-after-1168'))
    })
    expect(await hasAntigravityWindowsCredential(UNIFIED_TARGET)).toBe(false)
    expect(await readAntigravityWindowsCredential(LEGACY_TARGET)).toMatchObject({
      accessToken: 'access-after-1168'
    })

    readSpy.mockImplementation((target) => {
      if (target === UNIFIED_TARGET) {
        throw credReadError(5)
      }
      return null
    })
    await expect(hasAntigravityWindowsCredential(UNIFIED_TARGET)).rejects.toThrow(
      'The Antigravity Windows credential store could not be read.'
    )
    await writeUnifiedSessionFlag(unifiedFlag())
    const backend = createAntigravityWindowsCredentialBackend(dir, () => false)
    await expect(backend.read()).rejects.toThrow(
      'The Antigravity Windows credential store could not be read.'
    )
  })
})
