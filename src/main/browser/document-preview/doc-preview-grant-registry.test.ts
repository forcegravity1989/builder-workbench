import { afterEach, describe, expect, it, vi } from 'vitest'
import { readDocPreviewTerminalFile } from './doc-preview-terminal-file-reader'
import {
  authorizeDocPreviewDirectory,
  prepareHtmlPreviewRequest,
  resolveDocPreviewAuthorityPaths,
  resolveDocPreviewTargetPath,
  mintDocPreviewGrant,
  resolveCanonicalDocPreviewPath,
  revokeDocPreviewGrant,
  type DocPreviewGrant
} from './doc-preview-grant-registry'

const { callRuntimeEnvironment } = vi.hoisted(() => ({ callRuntimeEnvironment: vi.fn() }))

vi.mock('../../ipc/runtime-environments/requests/runtime-environment-transport-routing', () => ({
  callRuntimeEnvironment
}))
vi.mock('../../ipc/runtime-environments/catalog/runtime-environment-registry-root', () => ({
  getRuntimeEnvironmentRegistryRoot: () => '/envs'
}))
vi.mock('../../../shared/remote-runtime/host-store/runtime-environment-store', () => ({
  resolveEnvironment: async () => ({ pairingRevision: 1 })
}))

let grant: DocPreviewGrant | null = null

afterEach(() => {
  callRuntimeEnvironment.mockReset()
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
      worktreeRoot: '/workspace',
      fileAccess: 'terminal-artifact'
    },
    requestBase: '/repo',
    root: '/repo/docs',
    entryRelativePath: 'docs/index.html',
    browserPageId: 'page'
  })
  expect(authorizeDocPreviewDirectory(minted.id, 'api/x.js')).toBe(true)
  return minted
}

it('authorizes requested HTML assets on each grant but reserves the worktree root for confirmation', () => {
  for (const base of ['/repo', 'C:/Repo', '/repo']) {
    grant = mintDocPreviewGrant({
      owner: {
        kind: 'runtime',
        environmentId: 'env',
        worktreeSelector: 'wt',
        worktreeRoot: `${base.toLowerCase()}/`
      },
      requestBase: base,
      root: `${base}/docs`,
      entryRelativePath: 'docs/index.HTML',
      browserPageId: 'p'
    })
    for (const path of ['css/x.css', 'src/t.css', 'css/y.css', '.env']) {
      expect(prepareHtmlPreviewRequest(grant, path)).toBe(true)
    }
    expect(grant.authorizedRoots).toHaveLength(2)
    const target = resolveDocPreviewTargetPath(grant, 'css/x.css')!
    expect(resolveDocPreviewAuthorityPaths(grant, target)).toMatchObject({
      implicitRootPath: grant.authorizedRoots[0],
      authorizedRootPaths: []
    })
    expect(resolveDocPreviewTargetPath(grant, '.env')).toBeNull()
    expect(prepareHtmlPreviewRequest(grant, '../secret')).toBe(false)
    expect(authorizeDocPreviewDirectory(grant.id, '.env')).toBe(true)
    expect(resolveDocPreviewTargetPath(grant, '.env')).toBeTruthy()
    revokeDocPreviewGrant(grant.id)
    expect(prepareHtmlPreviewRequest(grant, 'more/z.css')).toBe(false)
  }
  grant = mintDocPreviewGrant({
    owner: {
      kind: 'runtime',
      environmentId: 'env',
      worktreeSelector: 'wt',
      worktreeRoot: '/tmp/demo/repo',
      fileAccess: 'terminal-artifact'
    },
    root: '/tmp/demo',
    entryRelativePath: 'index.htm',
    browserPageId: 'p'
  })
  expect(prepareHtmlPreviewRequest(grant, 'x.css')).toBe(true)
  expect(resolveDocPreviewTargetPath(grant, 'x.css')).toBe('/tmp/demo/x.css')
  expect(prepareHtmlPreviewRequest(grant, 'repo/.env')).toBe(true)
  expect(resolveDocPreviewTargetPath(grant, 'repo/.env')).toBeNull()
  expect(authorizeDocPreviewDirectory(grant.id, 'repo/.env')).toBe(true)
  expect(resolveDocPreviewTargetPath(grant, 'repo/.env')).toBe('/tmp/demo/repo/.env')
})

describe('resolveCanonicalDocPreviewPath', () => {
  it('keeps the entry readable and retries a restored allowed folder under the same grant', async () => {
    grant = grantWithAllowedApiFolder()
    let apiAvailable = false
    callRuntimeEnvironment.mockImplementation(
      async (_root, _environment, _method, { pathText }: { pathText: string }) => {
        const exists = pathText !== '/repo/api' || apiAvailable
        const absolutePath = apiAvailable ? pathText.replace('/repo/api', '/repo/assets') : pathText
        const isDirectory = exists && !pathText.endsWith('.html') && !pathText.endsWith('.js')
        return {
          ok: true,
          result: {
            worktree: 'wt',
            relativePath: null,
            absolutePath,
            exists,
            isDirectory,
            openTarget:
              exists && !isDirectory
                ? { kind: 'absolute-file', absolutePath, grantId: 'file-grant' }
                : undefined
          }
        }
      }
    )

    await expect(
      readDocPreviewTerminalFile(grant, '/repo/docs/index.html', { wake: true })
    ).resolves.toMatchObject({
      grantedFile: { absolutePath: '/repo/docs/index.html' }
    })

    apiAvailable = true
    await expect(
      readDocPreviewTerminalFile(grant, '/repo/api/x.js', { wake: true })
    ).resolves.toMatchObject({
      grantedFile: { absolutePath: '/repo/assets/x.js' }
    })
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
