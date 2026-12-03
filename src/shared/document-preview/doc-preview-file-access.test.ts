import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DOC_PREVIEW_PATH_AUTHORIZATION_ERROR,
  readAuthorizedDocPreviewFile,
  type DocPreviewFileAccessRequest
} from './doc-preview-file-access'

const MAX_BYTES = 10 * 1024 * 1024

let dir = ''
let boundary = ''
let entryDir = ''
let entryPath = ''

function request(overrides: Partial<DocPreviewFileAccessRequest>): DocPreviewFileAccessRequest {
  return {
    boundaryPath: boundary,
    entryPath,
    implicitRootPath: null,
    authorizedRootPaths: [],
    targetPath: entryPath,
    maxTextBytes: MAX_BYTES,
    maxBinaryBytes: MAX_BYTES,
    ...overrides
  }
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'doc-preview-access-'))
  boundary = join(dir, 'repo')
  entryDir = join(boundary, 'docs')
  entryPath = join(entryDir, 'index.html')
  await mkdir(entryDir, { recursive: true })
  await writeFile(entryPath, '<!doctype html><title>review</title>')
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('readAuthorizedDocPreviewFile', () => {
  it('keeps the entry document readable when an allowed folder no longer exists on the host', async () => {
    const read = await readAuthorizedDocPreviewFile(
      request({ authorizedRootPaths: [join(boundary, 'api')] })
    )
    expect(read.isBinary).toBe(false)
    expect(read.content).toContain('review')
  })

  it('reads an existing authorized resource alongside a missing authorized folder', async () => {
    const assetsDir = join(boundary, 'assets')
    const assetPath = join(assetsDir, 'app.js')
    await mkdir(assetsDir, { recursive: true })
    await writeFile(assetPath, 'console.log(1)')

    const read = await readAuthorizedDocPreviewFile(
      request({ authorizedRootPaths: [join(boundary, 'api'), assetsDir], targetPath: assetPath })
    )
    expect(read.content).toBe('console.log(1)')
  })

  it('refuses a target outside the boundary even when an allowed folder is missing', async () => {
    const outsideDir = join(dir, 'outside')
    const outsidePath = join(outsideDir, 'secret.txt')
    await mkdir(outsideDir, { recursive: true })
    await writeFile(outsidePath, 'secret')

    await expect(
      readAuthorizedDocPreviewFile(
        request({
          authorizedRootPaths: [join(boundary, 'api')],
          targetPath: outsidePath
        })
      )
    ).rejects.toThrow(DOC_PREVIEW_PATH_AUTHORIZATION_ERROR)
  })
})
