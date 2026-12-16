import { afterEach, describe, expect, it, vi } from 'vitest'
import { readDocPreviewTerminalFile } from './doc-preview-terminal-file-reader'
import {
  authorizeDocPreviewDirectory,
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
