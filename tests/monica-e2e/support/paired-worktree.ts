import type { Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { handleStatusNotice } from './status-notice'

export async function selectMain(page: Page, repoName: string, environment: string | null) {
  await handleStatusNotice(page)
  const owner = environment ? (`runtime:${encodeURIComponent(environment)}` as const) : 'local'
  const main = async () =>
    page.evaluate(
      async ({ repoName, environment, owner }) => {
        const store = window.__store!
        await store.getState().fetchRepos({ runtimeEnvironmentId: environment, throwOnError: true })
        const repo = store
          .getState()
          .repos.find((r) => r.displayName === repoName && (r.executionHostId ?? 'local') === owner)
        if (!repo) {
          return null
        }
        await store.getState().fetchWorktrees(repo.id)
        return store.getState().worktreesByRepo[repo.id]?.find((w) => w.isMainWorktree)?.id ?? null
      },
      { repoName, environment, owner }
    )
  await expect.poll(main, { timeout: 30000 }).toBeTruthy()
  const tree = (await main())!
  await page.evaluate(
    ({ tree, owner }) => {
      const state = window.__store!.getState()
      state.setActiveView('terminal')
      state.setActiveWorktree(tree, owner)
    },
    { tree, owner }
  )
  await expect
    .poll(() => page.evaluate(() => window.__store!.getState().activeWorktreeId))
    .toBe(tree)
  return tree
}
