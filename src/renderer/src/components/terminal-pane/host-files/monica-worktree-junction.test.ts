import { expect, it, vi } from 'vitest'
import { resolveHostWorkspaceFile } from './terminal-host-workspace-file'

const resolve = vi.hoisted(() => vi.fn())
vi.mock('@/runtime/rpc/calls/host-route-call', () => ({ callHostRoute: resolve }))
vi.mock('@/runtime/files/grants/runtime-terminal-artifact-grant', () => ({
  hostOpensGrantedFilesInPlace: async () => false,
  hostSavesGrantedFiles: async () => true
}))
vi.mock('@/lib/workspace/activation/worktree-activation', () => ({}))

it('远端联接仅在可写且目标属于当前工作树时改用工作树路径', async () => {
  const worktreeId = 'repo::main'
  const context = {
    target: { kind: 'environment', environmentId: 'host-b' } as const,
    worktreeId,
    worktreePath: 'C:/work/main'
  }
  const path = 'C:/work/main/docs/plan.md'
  const open = async (worktree: string, absolutePath: string, readOnly = false) => {
    resolve.mockResolvedValueOnce({
      worktree,
      absolutePath,
      relativePath: null,
      exists: true,
      isDirectory: false,
      openTarget: { kind: 'absolute-file', absolutePath, grantId: 'temporary', readOnly }
    })
    return resolveHostWorkspaceFile(context, 'C:/link/docs/plan.md')
  }
  expect(await open(worktreeId, path)).toMatchObject({
    kind: 'host',
    worktreeId,
    absolutePath: path
  })
  expect(await open('repo::other', path)).toMatchObject({ kind: 'grant', grantId: 'temporary' })
  expect(await open(worktreeId, 'C:/work/main-other/plan.md')).toMatchObject({ kind: 'grant' })
  expect(await open(worktreeId, path, true)).toMatchObject({ kind: 'grant', readOnly: true })
})
