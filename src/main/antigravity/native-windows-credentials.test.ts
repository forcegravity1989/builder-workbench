import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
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
  readAntigravityWindowsCredential,
  readAntigravityWindowsCredentialContents,
  writeAntigravityWindowsCredential
} from './native-windows-credentials'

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

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orca-agy-win-cred-test-'))
})

afterEach(() => {
  vi.restoreAllMocks()
  resetWindowsSecurityLoadForTests()
  rmSync(dir, { recursive: true, force: true })
})

describe('Windows Antigravity credential target compatibility', () => {
  it('detects, reads, and writes gemini:antigravity-unified when only the unified target exists', async () => {
    const fake = createFakeWindowsSecurity()
    const writeSpy = vi.spyOn(fake, 'writeGenericCredential')
    setWindowsSecurityForTests(fake)

    const initial = unifiedPayload('access-unified-1')
    const updated = unifiedPayload('access-unified-2')
    fake.writeGenericCredential(UNIFIED_TARGET, 'antigravity-unified', Buffer.from(initial))
    writeSpy.mockClear()

    expect(await hasAntigravityWindowsCredential()).toBe(true)
    expect(await readAntigravityWindowsCredentialContents()).toBe(initial)
    expect(await readAntigravityWindowsCredential()).toMatchObject({
      contents: initial,
      authMethod: 'consumer',
      accessToken: 'access-unified-1',
      refreshToken: 'refresh-unified'
    })

    const backend = createAntigravityWindowsCredentialBackend(dir, () => false)
    expect(await backend.read()).toMatchObject({
      contents: initial,
      accessToken: 'access-unified-1'
    })

    await backend.write(updated, initial)
    expect(writeSpy).toHaveBeenCalledWith(
      UNIFIED_TARGET,
      'antigravity-unified',
      Buffer.from(updated, 'utf8')
    )
    expect(new TextDecoder().decode(fake.readGenericCredential(UNIFIED_TARGET)!)).toBe(updated)
    expect(fake.readGenericCredential(LEGACY_TARGET)).toBeNull()
  })

  it('falls back to legacy gemini:antigravity for detection, reads, and account-switch writes', async () => {
    const fake = createFakeWindowsSecurity()
    const writeSpy = vi.spyOn(fake, 'writeGenericCredential')
    setWindowsSecurityForTests(fake)

    const initial = legacyPayload('access-legacy-1')
    const updated = legacyPayload('access-legacy-2')
    fake.writeGenericCredential(LEGACY_TARGET, 'antigravity', Buffer.from(initial))
    writeSpy.mockClear()

    expect(await hasAntigravityWindowsCredential()).toBe(true)
    expect(await readAntigravityWindowsCredentialContents()).toBe(initial)
    expect(await readAntigravityWindowsCredential()).toMatchObject({
      contents: initial,
      accessToken: 'access-legacy-1'
    })

    const backend = createAntigravityWindowsCredentialBackend(dir, () => false)
    expect(await backend.read()).toMatchObject({
      contents: initial,
      accessToken: 'access-legacy-1'
    })

    await backend.write(updated, initial)
    expect(writeSpy).toHaveBeenCalledWith(
      LEGACY_TARGET,
      'antigravity',
      Buffer.from(updated, 'utf8')
    )
    expect(new TextDecoder().decode(fake.readGenericCredential(LEGACY_TARGET)!)).toBe(updated)
    expect(fake.readGenericCredential(UNIFIED_TARGET)).toBeNull()
  })

  it('prefers gemini:antigravity-unified when both targets exist, and falls back to legacy if unified is unreadable', async () => {
    const fake = createFakeWindowsSecurity()
    const writeSpy = vi.spyOn(fake, 'writeGenericCredential')
    setWindowsSecurityForTests(fake)

    const unified = unifiedPayload('access-unified')
    const legacy = legacyPayload('access-legacy')
    const nextUnified = unifiedPayload('access-unified-next')
    fake.writeGenericCredential(UNIFIED_TARGET, 'antigravity-unified', Buffer.from(unified))
    fake.writeGenericCredential(LEGACY_TARGET, 'antigravity', Buffer.from(legacy))
    writeSpy.mockClear()

    expect(await hasAntigravityWindowsCredential()).toBe(true)
    expect(await readAntigravityWindowsCredential()).toMatchObject({
      contents: unified,
      accessToken: 'access-unified'
    })

    const backend = createAntigravityWindowsCredentialBackend(dir, () => false)
    expect(await backend.read()).toMatchObject({ contents: unified, accessToken: 'access-unified' })

    await backend.write(nextUnified, unified)
    expect(writeSpy).toHaveBeenCalledWith(
      UNIFIED_TARGET,
      'antigravity-unified',
      Buffer.from(nextUnified, 'utf8')
    )
    expect(new TextDecoder().decode(fake.readGenericCredential(UNIFIED_TARGET)!)).toBe(nextUnified)
    expect(new TextDecoder().decode(fake.readGenericCredential(LEGACY_TARGET)!)).toBe(legacy)

    // Undecodable unified blob falls back to valid legacy credential.
    fake.writeGenericCredential(UNIFIED_TARGET, 'antigravity-unified', Buffer.from('not-json'))
    expect(await backend.read()).toMatchObject({ contents: legacy, accessToken: 'access-legacy' })
  })

  it('reports absent when neither target exists and creates gemini:antigravity-unified on fresh write', async () => {
    const fake = createFakeWindowsSecurity()
    const writeSpy = vi.spyOn(fake, 'writeGenericCredential')
    setWindowsSecurityForTests(fake)

    expect(await hasAntigravityWindowsCredential()).toBe(false)
    expect(await readAntigravityWindowsCredentialContents()).toBeNull()
    expect(await readAntigravityWindowsCredential()).toBeNull()

    const backend = createAntigravityWindowsCredentialBackend(dir, () => false)
    expect(await backend.read()).toBeNull()

    const fresh = unifiedPayload('access-fresh')
    await backend.write(fresh, null)
    expect(writeSpy).toHaveBeenCalledWith(
      UNIFIED_TARGET,
      'antigravity-unified',
      Buffer.from(fresh, 'utf8')
    )
    expect(new TextDecoder().decode(fake.readGenericCredential(UNIFIED_TARGET)!)).toBe(fresh)
    expect(fake.readGenericCredential(LEGACY_TARGET)).toBeNull()

    const direct = unifiedPayload('access-direct')
    await writeAntigravityWindowsCredential(direct)
    expect(new TextDecoder().decode(fake.readGenericCredential(UNIFIED_TARGET)!)).toBe(direct)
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
    expect(await hasAntigravityWindowsCredential()).toBe(true)
    expect(await readAntigravityWindowsCredential()).toMatchObject({
      accessToken: 'access-after-1168'
    })

    readSpy.mockImplementation((target) => {
      if (target === UNIFIED_TARGET) {
        throw credReadError(5)
      }
      return null
    })
    await expect(hasAntigravityWindowsCredential()).rejects.toThrow(
      'The Antigravity Windows credential store could not be read.'
    )
    const backend = createAntigravityWindowsCredentialBackend(dir, () => false)
    await expect(backend.read()).rejects.toThrow(
      'The Antigravity Windows credential store could not be read.'
    )
  })
})
