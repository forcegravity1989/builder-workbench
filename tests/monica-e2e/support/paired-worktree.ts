import type { Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { handleStatusNotice } from './status-notice'

export async function selectMain(page: Page, repoName: string, environment: string | null) {
  await handleStatusNotice(page)
  const owner = environment ? (`runtime:${encodeURIComponent(environment)}` as const) : 'local'
  const label = `${environment ? '配对主机' : '本机'}的${repoName}`
  // Match workbench-app: wait for the owner's catalog once, then poll just its Git scan.
  let repoId: string | undefined
  await expect
    .poll(
      async () => {
        repoId = await page.evaluate(
          async ({ repoName, environment, owner }) => {
            const store = window.__store!
            await store
              .getState()
              .fetchRepos({ runtimeEnvironmentId: environment, throwOnError: true })
            return store
              .getState()
              .repos.find(
                (r) => r.displayName === repoName && (r.executionHostId ?? 'local') === owner
              )?.id
          },
          { repoName, environment, owner }
        )
        return repoId
      },
      { timeout: 30000, message: `${label}应已登记` }
    )
    .toBeTruthy()
  if (!repoId) {
    throw new Error('未取得项目编号')
  }
  const repo = repoId
  let tree: string | undefined
  await expect
    .poll(
      async () => {
        const snapshot = await page.evaluate(
          async ({ repo, owner }) => {
            const store = window.__store!
            // A scan already in flight can predate registration or the sharing metadata write.
            const loaded = await store.getState().fetchWorktrees(repo, {
              executionHostId: owner,
              forceFresh: true,
              requireAuthoritative: true
            })
            const rows = store.getState().worktreesByRepo[repo] ?? []
            return {
              loaded,
              hasOwner: rows.some((w) => (w.hostId ?? 'local') === owner),
              id: rows.find((w) => w.isMainWorktree && (w.hostId ?? 'local') === owner)?.id
            }
          },
          { repo, owner }
        )
        tree = snapshot.id
        return snapshot
      },
      { timeout: 30000, message: `${label}应有主工作树` }
    )
    .toEqual({ loaded: true, hasOwner: true, id: expect.any(String) })
  if (!tree) {
    throw new Error('未取得主工作树编号')
  }
  await page.evaluate(
    ({ tree, owner }) => {
      const state = window.__store!.getState()
      state.setActiveView('terminal')
      state.setActiveWorktree(tree, owner)
    },
    { tree, owner }
  )
  await expect
    .poll(() =>
      page.evaluate(() => {
        const state = window.__store!.getState()
        return { tree: state.activeWorktreeId, owner: state.activeWorkspaceExecutionHostId }
      })
    )
    .toEqual({ tree, owner })
  return tree
}
