import { afterEach, describe, expect, it } from 'vitest'
import {
  authorizeDocPreviewDirectory,
  mintDocPreviewGrant,
  resolveCanonicalDocPreviewPath,
  revokeDocPreviewGrant,
  type DocPreviewGrant
} from './doc-preview-grant-registry'

let grant: DocPreviewGrant | null = null

afterEach(() => {
  if (grant) {
    revokeDocPreviewGrant(grant.id)
    grant = null
  }
})

function grantWithAllowedApiFolder(): DocPreviewGrant {
  const minted = mintDocPreviewGrant({
    owner: {
      kind: 'runtime',
      environmentId: 'env',
      worktreeSelector: 'wt',
      worktreeRoot: '/repo'
    },
    requestBase: '/repo',
    root: '/repo/docs',
    entryRelativePath: 'docs/index.html',
    browserPageId: 'page'
  })
  expect(authorizeDocPreviewDirectory(minted.id, 'api/x.js')).toBe(true)
  return minted
}

describe('resolveCanonicalDocPreviewPath', () => {
  it('keeps the entry readable and retries a restored allowed folder under the same grant', async () => {
    grant = grantWithAllowedApiFolder()
    let apiAvailable = false
    const realpath = async (path: string): Promise<string> => {
      if (!apiAvailable && path === '/repo/api') {
        throw new Error('ENOENT')
      }
      return path
    }

    await expect(
      resolveCanonicalDocPreviewPath(grant, '/repo/docs/index.html', realpath)
    ).resolves.toBe('/repo/docs/index.html')

    apiAvailable = true
    await expect(resolveCanonicalDocPreviewPath(grant, '/repo/api/x.js', realpath)).resolves.toBe(
      '/repo/api/x.js'
    )
  })

  it('keeps the request base strict when it cannot be resolved', async () => {
    grant = grantWithAllowedApiFolder()
    const realpath = (path: string): Promise<string> =>
      path === '/repo' ? Promise.reject(new Error('ENOENT')) : Promise.resolve(path)

    await expect(
      resolveCanonicalDocPreviewPath(grant, '/repo/docs/index.html', realpath)
    ).resolves.toBeNull()
  })
})
