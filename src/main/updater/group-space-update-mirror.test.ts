import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
  selectGroupSpaceInstaller,
  selectGroupSpaceVersionFolder
} from './group-space-installer-match'
import { stageMatchedInstaller, type GroupSpaceMirrorIo } from './group-space-update-mirror'
import type { UpdateArtifact } from './resumable-update-download'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).toReversed()) {
    await close()
  }
})

const files = [
  { id: '2', name: 'monica-windows-setup.exe', size: 100 },
  { id: '6', name: 'monica-windows-setup-1.3.0.exe', size: 220 },
  { id: '7', name: 'notes.txt', size: 220 },
  { id: '8', name: '../monica-windows-setup.exe', size: 220 }
]

it('selects the version folder and the same-sized release asset name', () => {
  expect(
    selectGroupSpaceVersionFolder(
      [
        { id: '1', name: 'v1.2.2' },
        { id: '5', name: 'v1.3.0' }
      ],
      '1.3.0'
    )?.id
  ).toBe('5')
  expect(selectGroupSpaceVersionFolder([{ id: '1', name: 'v1.2.2' }], '1.3.0')).toBeNull()
  expect(selectGroupSpaceInstaller(files, 'monica-windows-setup.exe', '1.2.2', 100)?.id).toBe('2')
  expect(selectGroupSpaceInstaller(files, 'monica-windows-setup.exe', '1.3.0', 220)?.id).toBe('6')
  expect(selectGroupSpaceInstaller(files, 'monica-windows-setup.exe', '1.3.0', 999)).toBeNull()
})

it('copies the group-space file only when its SHA-512 matches the GitHub manifest', async () => {
  const bytes = Buffer.from('same installer bytes')
  const artifact: UpdateArtifact = {
    url: 'https://github.com/forcegravity1989/builder-workbench/releases/download/v1.3.0/monica-windows-setup.exe',
    sha512: createHash('sha512').update(bytes).digest('base64'),
    size: bytes.length,
    version: '1.3.0'
  }
  const root = await mkdtemp(join(tmpdir(), 'monica-mirror-'))
  cleanup.push(() => rm(root, { recursive: true, force: true }))
  const destination = join(root, 'cache.part')
  let downloads = 0
  const io = (body: Buffer): GroupSpaceMirrorIo => ({
    listFolders: async () => [{ id: '5', name: 'v1.3.0' }],
    listFiles: async () => [
      { id: '6', name: 'monica-windows-setup-1.3.0.exe', size: artifact.size }
    ],
    download: async (file, directory) => {
      downloads += 1
      await writeFile(join(directory, file.name), body)
    }
  })

  await expect(
    stageMatchedInstaller(artifact, destination, new AbortController().signal, io(bytes))
  ).resolves.toEqual({ ok: true })
  expect(await readFile(destination)).toEqual(bytes)

  const other = join(root, 'other.part')
  await expect(
    stageMatchedInstaller(
      artifact,
      other,
      new AbortController().signal,
      io(Buffer.alloc(bytes.length, 1))
    )
  ).resolves.toEqual({ ok: false, reason: 'mismatch' })
  await expect(stat(other)).rejects.toThrow()
  expect(downloads).toBe(2)

  await expect(
    stageMatchedInstaller(artifact, join(root, 'absent.part'), new AbortController().signal, {
      ...io(bytes),
      listFolders: async () => [{ id: '1', name: 'v1.2.2' }]
    })
  ).resolves.toEqual({ ok: false, reason: 'missing' })
  const partial = Buffer.from('saved prefix')
  await writeFile(other, partial)
  await expect(
    stageMatchedInstaller(artifact, other, new AbortController().signal, io(bytes))
  ).rejects.toMatchObject({ code: 'EEXIST' })
  expect(await readFile(other)).toEqual(partial)
  expect(downloads).toBe(3)
})
