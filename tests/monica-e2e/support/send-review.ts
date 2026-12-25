import type { Locator } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'

export async function showReview(
  card: Locator,
  state: 'open' | 'closed' | 'merged' | 'draft' | 'unknown',
  detail?: 'open' | 'closed'
) {
  const branchKey = await card.evaluate(
    async (el, { state, detail }) => {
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
      const data = {
        provider: 'github' as const,
        number: 42,
        title,
        url: 'https://github.com/example/docs/pull/42',
        headRefName: branch,
        baseRefName: 'main',
        headSha,
        updatedAt: new Date(fetchedAt).toISOString(),
        status: 'success' as const,
        mergeable: 'MERGEABLE' as const
      }
      const previous = Object.entries(s.hostedReviewCache).find(
        ([, entry]) => entry.data?.title === '旧悬停详情'
      )
      const review = detail && { ...data, title: '旧悬停详情', state: detail }
      const cached = (key: string) =>
        review ? { [key]: { data: review, fetchedAt: fetchedAt - 60000 } } : {}
      store.setState({
        fetchHostedReviewForBranch: async (_, __, options) => {
          const key = options?.exactReviewKey
          if (!key || !review || options.linkedGitHubPR !== 42) {
            return null
          }
          store.setState((current) => ({
            hostedReviewCache: { ...current.hostedReviewCache, ...cached(key) }
          }))
          return review
        },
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
            number: detail ? 42 : 41,
            title: '旧关联',
            url: detail ? data.url : 'https://github.com/example/docs/pull/41'
          }
        },
        { executionHostId: 'local' }
      )
      store.setState({
        hostedReviewCache: {
          ...s.hostedReviewCache,
          ...(previous ? cached(previous[0]) : {}),
          [`local::${k}`]: {
            fetchedAt,
            linkedReviewHintKey: 'github:42',
            branchLookupGitHubPRNumber: 42,
            data: state === 'unknown' ? null : { ...data, state }
          }
        }
      })
      return `local::${k}`
    },
    { state, detail }
  )
  await expect(card).toContainText(!detail ? `PR #42 · ${state}` : 'PR #42')
  if (!detail) {
    await expect(card).toContainText('PR #41')
    return
  }
  // Let Orca choose the exact review key through a real hover.
  await card.page().mouse.move(0, 0)
  await card.locator('[data-reference-front]').first().hover()
  await expect
    .poll(() =>
      card.evaluate((_, key) => {
        const cache = window.__store!.getState().hostedReviewCache
        const old = Object.values(cache).find((entry) => entry.data?.title === '旧悬停详情')
        return {
          branch: cache[key]?.data === null ? 'unknown' : cache[key]?.data?.state,
          detail: old?.data?.state
        }
      }, branchKey)
    )
    .toEqual({ branch: state, detail })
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
