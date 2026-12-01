import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createShareEndpointStore,
  DEFAULT_SHARE_ENDPOINT,
  isDefaultShareEndpoint,
  normalizeShareEndpoint
} from './self-hosted-share-endpoint'
import { SHARE_ENROLL_KEY, SHARE_SERVER_URL } from './self-hosted-share-config'

vi.mock('../../shared/secure-storage/secure-path-windows-acl', () => ({
  restrictWindowsFile: vi.fn(async () => true),
  restrictWindowsPathSync: vi.fn(() => true),
  restrictWindowsDirectory: vi.fn(async () => true),
  resetSecureFileWindowsUserSidForTests: vi.fn()
}))

describe('normalizeShareEndpoint', () => {
  it('accepts an http(s) address and trims a trailing slash and the key', () => {
    expect(
      normalizeShareEndpoint({ serverUrl: '  http://share.internal:8787/  ', enrollKey: ' k ' })
    ).toEqual({
      ok: true,
      endpoint: { serverUrl: 'http://share.internal:8787', enrollKey: 'k' }
    })
  })

  it('rejects a blank address, a non-URL and a non-http scheme', () => {
    expect(normalizeShareEndpoint({ serverUrl: '   ', enrollKey: '' }).ok).toBe(false)
    expect(normalizeShareEndpoint({ serverUrl: 'not a url', enrollKey: '' }).ok).toBe(false)
    expect(normalizeShareEndpoint({ serverUrl: 'ftp://share', enrollKey: '' }).ok).toBe(false)
  })

  it('allows an empty enrollment key', () => {
    const result = normalizeShareEndpoint({ serverUrl: 'https://share', enrollKey: '' })
    expect(result).toEqual({ ok: true, endpoint: { serverUrl: 'https://share', enrollKey: '' } })
  })
})

describe('isDefaultShareEndpoint', () => {
  it('recognizes the compiled default and a custom address', () => {
    expect(isDefaultShareEndpoint({ ...DEFAULT_SHARE_ENDPOINT })).toBe(true)
    expect(isDefaultShareEndpoint({ serverUrl: 'http://team:8787', enrollKey: 'x' })).toBe(false)
  })
})

describe('createShareEndpointStore', () => {
  let dataDir: string

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'bw-share-endpoint-'))
  })

  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true })
  })

  it('falls back to the compiled default when no override file exists', async () => {
    const store = createShareEndpointStore({ dataDir: () => dataDir })
    await expect(store.read()).resolves.toEqual({
      serverUrl: SHARE_SERVER_URL,
      enrollKey: SHARE_ENROLL_KEY
    })
  })

  it('round-trips a saved override', async () => {
    const store = createShareEndpointStore({ dataDir: () => dataDir })
    await store.save({ serverUrl: '  http://team.internal:8787  ', enrollKey: ' secret ' })
    await expect(store.read()).resolves.toEqual({
      serverUrl: 'http://team.internal:8787',
      enrollKey: 'secret'
    })
  })

  it('treats a blank stored address as the default', async () => {
    await writeFile(
      join(dataDir, 'endpoint.json'),
      JSON.stringify({ version: 1, serverUrl: '   ', enrollKey: 'k' }),
      'utf8'
    )
    const store = createShareEndpointStore({ dataDir: () => dataDir })
    await expect(store.read()).resolves.toEqual({ ...DEFAULT_SHARE_ENDPOINT })
  })

  it('quarantines a corrupt file and falls back to the default', async () => {
    await writeFile(join(dataDir, 'endpoint.json'), '{ not json', 'utf8')
    const store = createShareEndpointStore({ dataDir: () => dataDir })
    await expect(store.read()).resolves.toEqual({ ...DEFAULT_SHARE_ENDPOINT })
    const files = await readdir(dataDir)
    expect(files.some((name) => name.startsWith('endpoint.json.corrupt-'))).toBe(true)
    // The original file is renamed aside, not silently rewritten.
    await expect(readFile(join(dataDir, 'endpoint.json'), 'utf8')).rejects.toThrow()
  })
})
