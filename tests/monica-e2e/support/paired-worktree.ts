import type { Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { observePage, test } from './evidence'
import { handleStatusNotice } from './status-notice'

export async function selectMain(page: Page, repoName: string, environment: string | null) {
  try {
    return await selectRegisteredMain(page, repoName, environment)
  } catch (error) {
    // The paired fixture observes the guest last, even if setup failed on the host.
    observePage(test.info(), page)
    throw error
  }
}

async function selectRegisteredMain(page: Page, repoName: string, environment: string | null) {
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
  // Like workbench-app, separate the initial scan from waiting for the seeded tree.
  // Share compatible in-flight scans. Never activate a cached row after a failed scan.
  const loadMain = () =>
    page.evaluate(
      async ({ repo, owner }) => {
        const store = window.__store!
        const loaded = await store.getState().fetchWorktrees(repo, {
          executionHostId: owner,
          requireAuthoritative: true
        })
        if (!loaded) {
          return undefined
        }
        return store
          .getState()
          .worktreesByRepo[repo]?.find((w) => w.isMainWorktree && (w.hostId ?? 'local') === owner)
          ?.id
      },
      { repo, owner }
    )
  let tree = await loadMain()
  if (!tree) {
    try {
      await expect
        .poll(
          async () => {
            tree = await loadMain()
            return tree
          },
          { timeout: 30000, message: `${label}应有主工作树` }
        )
        .toBeTruthy()
    } catch (error) {
      if (owner === 'local') {
        // A separate host read must not consume the poll budget or turn a failure into a pass.
        const scan = await page
          .evaluate(async (repoId) => {
            const result = await window.api.worktrees.listDetected({ repoId })
            const state = window.__store!.getState()
            return {
              source: result.source,
              complete: result.authoritative,
              kind: result.failureKind,
              published: (state.worktreesByRepo[repoId] ?? []).length,
              count: result.worktrees.length,
              isMain: result.worktrees.some((w) => w.isMainWorktree),
              known: state.repos.filter(
                (r) => r.id === repoId && (r.executionHostId ?? 'local') === 'local'
              ).length
            }
          }, repo)
          .catch(() => ({ source: 'unavailable' }))
        console.warn('本机主树未加载，失败后核对项目登记、Git 与界面记录', scan)
      }
      throw error
    }
  }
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
