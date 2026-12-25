import type { Locator } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'

export async function showReview(card: Locator, state: 'open' | 'closed' | 'merged' | 'draft') {
  await card.evaluate(async (el, state) => {
    const store = window.__store!,
      s = store.getState(),
      w = Object.values(s.worktreesByRepo)
        .flat()
        .find((t) => t.id === el.getAttribute('data-worktree-id'))!
    const branch = w.branch.replace(/^refs\/heads\//, ''),
      k = `${w.repoId}::${branch}`,
      title = '整理文档目录',
      headSha = state === 'merged' ? w.head : 'f'.repeat(40),
      fetchedAt = Date.now() - 120000
    store.setState({
      fetchHostedReviewForBranch: async () => null,
      repos: s.repos.map((r) =>
        r.id === w.repoId
          ? {
              ...r,
              gitRemoteIdentity: {
                canonicalKey: 'github.com/example/docs',
                remoteName: 'origin',
                remoteUrl: 'https://github.com/example/docs.git'
              }
            }
          : r
      )
    })
    await s.updateWorktreeMeta(
      w.id,
      {
        linkedPR: 42,
        linkedWorkItem: {
          provider: 'github',
          type: 'pr',
          number: 41,
          title: '旧关联',
          url: 'https://github.com/example/docs/pull/41'
        }
      },
      { executionHostId: 'local' }
    )
    store.setState({
      hostedReviewCache: {
        ...s.hostedReviewCache,
        [`local::${k}`]: {
          fetchedAt,
          linkedReviewHintKey: 'github:42',
          branchLookupGitHubPRNumber: 42,
          data: {
            provider: 'github',
            number: 42,
            title,
            url: 'https://github.com/example/docs/pull/42',
            state,
            headRefName: branch,
            baseRefName: 'main',
            headSha,
            updatedAt: new Date(fetchedAt).toISOString(),
            status: 'success',
            mergeable: 'MERGEABLE'
          }
        }
      }
    })
  }, state)
  await expect(card).toContainText(`PR #42 · ${state}`)
  await expect(card).toContainText('PR #41')
}
export async function openMenu(card: Locator, reason?: string) {
  const page = card.page()
  const handle = await page.evaluateHandle(() => ({
    first: new Promise<{ text: string; disabled: boolean; ms: number }>((resolve) => {
      document.addEventListener(
        'contextmenu',
        () => {
          const start = performance.now()
          const observer = new MutationObserver(() => {
            const item = Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]')).find(
              (el) => el.innerText.includes('发送评审')
            )
            if (!item) {
              return
            }
            observer.disconnect()
            resolve({
              text: item.innerText,
              disabled: item.getAttribute('aria-disabled') === 'true',
              ms: Math.round(performance.now() - start)
            })
          })
          observer.observe(document.body, { childList: true, subtree: true })
        },
        { capture: true, once: true }
      )
    })
  }))
  await card.click({ button: 'right' })
  const menu = page.getByRole('menuitem', { name: /发送评审/ })
  await expect(menu).toBeVisible()
  const first = await handle.evaluate(({ first }) => first)
  await handle.dispose()

  expect(first, JSON.stringify(first)).toMatchObject({
    disabled: !!reason,
    text: expect.stringContaining(reason ?? '发送评审…')
  })
  return `首次显示用时 ${first.ms} 毫秒，菜单显示「${first.text}」。`
}
