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

/** requestBase `/repo`, entry `/repo/docs/index.html`, plus an allowed folder `/repo/api` (#806). */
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
  it('resolves the entry document when an allowed folder is missing on the host', async () => {
    // Why: the allowed folder `/repo/api` never existed here. Its missing realpath must only drop
    // that folder's authority, not turn the readable entry document into an unreadable one (#806).
    grant = grantWithAllowedApiFolder()
    const realpath = (path: string): Promise<string> =>
      path === '/repo/api' ? Promise.reject(new Error('ENOENT')) : Promise.resolve(path)

    await expect(
      resolveCanonicalDocPreviewPath(grant, '/repo/docs/index.html', realpath)
    ).resolves.toBe('/repo/docs/index.html')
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
