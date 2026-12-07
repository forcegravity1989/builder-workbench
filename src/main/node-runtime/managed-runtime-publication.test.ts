import { createHash } from 'node:crypto'
import type * as ReadFS from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import type * as FS from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ManagedRuntimeInstallation } from './managed-runtime-installation'
import {
  RUNTIME_PENDING_INSTALL,
  RUNTIME_RELEASE_RECEIPT,
  writeRuntimeReleaseReceipt,
  type ManagedRuntimePin
} from './managed-runtime-release'
import { reclaimRuntimeReleases } from './managed-runtime-release-reclaim'

vi.mock('./managed-runtime-release-reclaim', { spy: true })

const lock = vi.hoisted(() => ({ failures: 0, attempts: 0, readBlocked: false }))
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof ReadFS>()
  return {
    ...actual,
    createReadStream: (...args: Parameters<typeof actual.createReadStream>) => {
      const [path] = args
      if (
        lock.readBlocked &&
        typeof path === 'string' &&
        basename(path) === 'server' &&
        path.includes('.pending-install-')
      ) {
        throw Object.assign(new Error('The prepared file is locked for reading'), { code: 'EBUSY' })
      }
      return actual.createReadStream(...args)
    }
  }
})
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof FS>()
  return {
    ...actual,
    rename: async (source: string, target: string) => {
      if (basename(source) === 'release' && basename(target) === '1.0.0') {
        lock.attempts += 1
        if (lock.failures-- > 0) {
          throw Object.assign(new Error('The release directory is locked'), { code: 'EPERM' })
        }
      }
      await actual.rename(source, target)
    }
  }
})

function release(text: string): { bytes: Uint8Array; pin: ManagedRuntimePin } {
  const bytes = new TextEncoder().encode(text)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  return {
    bytes,
    pin: {
      url: 'https://example.test/runtime/server',
      version: '1.0.0',
      archiveSha256: sha256,
      archiveBytes: bytes.length,
      format: 'file',
      members: [{ path: 'server', sha256, bytes: bytes.length }]
    }
  }
}

const ready = release('new')
const previous = release('old')
let data: string
let root: string

beforeEach(async () => {
  vi.mocked(reclaimRuntimeReleases).mockClear()
  lock.attempts = 0
  lock.readBlocked = false
  data = await mkdtemp(join(tmpdir(), 'runtime-publication-'))
  root = join(data, 'runtime')
})

afterEach(async () => {
  const reclamations = vi.mocked(reclaimRuntimeReleases).mock.results
  await Promise.allSettled(reclamations.map((result) => result.value))
  await rm(data, { recursive: true, force: true })
})

function runtime(
  fetcher: () => Promise<Response>,
  validate = vi.fn(async () => {}),
  pin = ready.pin
) {
  return new ManagedRuntimeInstallation(
    'server-agent',
    { label: 'Server', root: () => root, pin: () => pin, validate },
    {
      dataDirectory: data,
      program: 'server',
      findExternal: async () => false,
      fence: (work) => work(),
      fetcher
    }
  )
}

async function install(subject: ManagedRuntimeInstallation) {
  subject.install()
  await vi.waitFor(
    async () => {
      expect(['succeeded', 'failed']).toContain((await subject.status(false)).operation?.phase)
    },
    { timeout: 18_000 }
  )
  return (await subject.status(false)).operation
}

it.runIf(process.platform === 'win32')('publishes after a transient Windows lock', async () => {
  lock.failures = 2
  const fetcher = vi.fn(async () => new Response(new Uint8Array(ready.bytes)))
  expect((await install(runtime(fetcher)))?.phase).toBe('succeeded')
  expect(lock.attempts).toBe(3)
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(await readdir(root)).toEqual([ready.pin.version])
})

it.runIf(process.platform === 'win32')(
  'restores the old release and retries the prepared release after restarting without a download',
  async () => {
    lock.failures = Infinity
    const folder = join(root, previous.pin.version)
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'server'), previous.bytes)
    await writeRuntimeReleaseReceipt(folder, previous.pin)
    const validate = vi.fn(async () => {})
    const fetcher = vi.fn(async () => new Response(new Uint8Array(ready.bytes)))

    expect(await install(runtime(fetcher, validate))).toMatchObject({
      phase: 'failed',
      error: expect.stringContaining('The download is ready')
    })
    expect(await readFile(join(folder, 'server'), 'utf8')).toBe('old')
    const prepared = (await readdir(root)).find((name) => RUNTIME_PENDING_INSTALL.test(name))
    expect(prepared).toBeDefined()
    await expect(
      readFile(join(root, prepared!, 'release', RUNTIME_RELEASE_RECEIPT), 'utf8')
    ).resolves.toContain('releaseId')

    lock.failures = 0
    lock.readBlocked = true
    expect(await install(runtime(fetcher, validate))).toMatchObject({
      phase: 'failed',
      error: expect.stringContaining("Couldn't read the prepared Server download")
    })
    expect(await readdir(root)).toContain(prepared)
    expect(fetcher).toHaveBeenCalledTimes(1)
    lock.readBlocked = false

    expect((await install(runtime(fetcher, validate)))?.phase).toBe('succeeded')
    expect(await readFile(join(folder, 'server'), 'utf8')).toBe('new')
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(validate).toHaveBeenCalledTimes(1)
    expect(await readdir(root)).toEqual([ready.pin.version])
  },
  25_000
)

it('restores an interrupted replacement on startup even when the latest pin changed', async () => {
  const version = previous.pin.version
  const pending = join(root, `.pending-install-${'a'.repeat(64)}`, 'previous', version)
  await mkdir(pending, { recursive: true })
  await writeFile(join(pending, 'server'), previous.bytes, { mode: 0o755 })
  await writeRuntimeReleaseReceipt(pending, previous.pin)

  const fetcher = vi.fn(async () => new Response(new Uint8Array(ready.bytes)))
  const subject = runtime(fetcher, undefined, { ...ready.pin, version: '2.0.0' })
  expect(await subject.status()).toMatchObject({
    installedVersion: version,
    installedCurrent: false
  })
  expect(await readFile(join(root, version, 'server'), 'utf8')).toBe('old')
  expect(fetcher).not.toHaveBeenCalled()
})
