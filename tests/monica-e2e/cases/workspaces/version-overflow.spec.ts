import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { prepareWorktree } from '../../support/card'
import {
  directory,
  expandProject,
  expand,
  git,
  notes,
  plan,
  release,
  versionTest
} from '../../support/version-projects'

const roles = {
  old: 'bw/v7.1/plan',
  fixed: 'bw/v7.1/acceptance',
  recent: 'bw/v7.4/plan'
}
const test = versionTest((repo) => {
  for (const day of [1, 2, 3, 4]) {
    plan(repo, `v7.${day}`, day)
  }
  for (const [role, branch] of Object.entries(roles)) {
    git(repo, 'worktree', 'add', '-b', branch, `${repo}-${role}`, 'main')
  }
}, 4)

test(
  'M042-01 · 两次点击「显示当前项」，每次都展开第四个版本并高亮当前工作树',
  notes(
    'M042',
    {
      'more/preview': '查看前三版',
      'more/expand': '展开第四版',
      'more/collapse': '收起并重新展开更多版本',
      'switch/pinned': '从新版切到固定的旧版工作树',
      'locate/first': '显示当前项',
      'locate/repeat': '再次显示当前项'
    },
    '普通切换只显示版本标题，主动定位要找到具体行。',
    '四版计划按先后顺序合入，最早一版有固定和未固定两棵树。',
    '从固定区切换，未覆盖从总览进入。'
  ),
  async ({ workbenchPage: page, projects }, info) => {
    const { side, A, repos } = await directory(page, projects)
    await expandProject(A)
    const tree = await prepareWorktree(page, projects.A, '旧版计划', roles.old)
    const ids = await page.evaluate(
      async ({ repo, roles }) => {
        const store = window.__store!
        await store.getState().updateSettingsOrThrow({ showPinnedWorktreesInGroups: false })
        const ids: Record<string, string> = {}
        for (const t of store.getState().worktreesByRepo[repo]) {
          if (t.isMainWorktree) {
            continue
          }
          const name = t.branch?.replace(/^refs\/heads\//, '')
          const role = Object.keys(roles).find((key) => roles[key as keyof typeof roles] === name)
          if (!role) {
            throw new Error('测试工作树缺少分支名')
          }
          const result = await store.getState().updateWorktreeMeta(
            t.id,
            {
              isPinned: role === 'fixed',
              workbenchVersionBinding: {
                schema: 1,
                version: role === 'recent' ? 'v7.4' : 'v7.1',
                workflow: role === 'fixed' ? 'acceptance' : 'plan'
              }
            },
            { executionHostId: t.hostId ?? 'local' }
          )
          if (!result.ok) {
            throw new Error(result.error)
          }
          ids[role] = t.id
        }
        return ids
      },
      { repo: repos[0], roles }
    )
    expect(Object.keys(ids).sort()).toEqual(['fixed', 'old', 'recent'])
    expect(ids.old).toBe(tree.id)
    const old = release(A, 'v7.1')
    const recent = release(A, 'v7.4')
    const more = A.getByRole('button', { name: /^(显示另外 1 个版本|收起更多版本)$/ })
    const card = old.group.locator(`[role=option][data-worktree-id="${tree.id}"]`)
    const folder = old.group.getByRole('button', { name: 'v7.1 计划会话展开或收起' })
    const pinned = side.locator(
      `[role=option][data-worktree-id="${ids.fixed}"][data-worktree-section-key="pinned"]`
    )
    const reveal = page.getByRole('button', { name: /^(显示当前项|Reveal current)$/i })
    const proof = await evidence(page, info)
    try {
      await proof.check(
        '查看前三版',
        '前三版可见，第四版隐藏并显示剩余条数。',
        more,
        async () => {
          await expect(more).toHaveText('显示另外 1 个版本')
          for (const v of ['v7.4', 'v7.3', 'v7.2']) {
            await expect(release(A, v).title).toBeVisible()
          }
          await expect(old.title).toHaveCount(0)
          return await A.innerText()
        },
        ['M042/more/preview']
      )
      await proof.check(
        '展开第四版',
        '四版连续显示，收起按钮在最后一版下方。',
        more,
        async () => {
          await more.click()
          await expect(old.title).toBeVisible()
          await expect(more).toHaveText('收起更多版本')
          const names = await A.locator(
            '.wb-version-group button[aria-label$=" 展开或收起"]'
          ).evaluateAll((rows) => rows.map((r) => r.getAttribute('aria-label')?.split(' ')[0]))
          expect(names).toEqual(['v7.4', 'v7.3', 'v7.2', 'v7.1'])
          expect((await more.boundingBox())!.y).toBeGreaterThan((await old.title.boundingBox())!.y)
          return `${names.join('、')}，之后是${await more.innerText()}`
        },
        ['M042/more/expand']
      )
      await proof.check(
        '收起并重新展开更多版本',
        '第四版先消失，再显示时仍折叠。',
        old.title,
        async () => {
          await expand(old.title, true)
          await expand(old.title, false)
          await more.click()
          await expect(old.title).toHaveCount(0)
          await more.click()
          await expect(old.title).toHaveAttribute('aria-expanded', 'false')
          return `收起后第四版消失，重开后第四版展开状态为 ${await old.title.getAttribute(
            'aria-expanded'
          )}`
        },
        ['M042/more/collapse']
      )
      await expand(recent.title)
      await expand(recent.group.getByRole('button', { name: 'v7.4 计划会话展开或收起' }))
      const latest = recent.group.locator(`[role=option][data-worktree-id="${ids.recent}"]`)
      await latest.click()
      await expect(latest).toHaveAttribute('aria-current', 'page')
      await expand(more, false)
      await expect(old.title).toHaveCount(0)
      await proof.check(
        '从新版切到固定的旧版工作树',
        '自动显示第四版标题，版本本身保持折叠。',
        old.title,
        async () => {
          await pinned.click()
          await expect(pinned).toHaveAttribute('aria-current', 'page')
          await expect(more).toHaveAttribute('aria-expanded', 'true')
          await expect(old.title).toHaveAttribute('aria-expanded', 'false')
          await expect(old.title).toBeInViewport({ ratio: 0.95 })
          return `当前固定卡片 ${await pinned.innerText()}，第四版标题已进入视野，展开状态为 ${await old.title.getAttribute(
            'aria-expanded'
          )}`
        },
        ['M042/switch/pinned']
      )
      await expand(old.title)
      await expand(folder)
      await card.click()
      await expect(card).toHaveAttribute('aria-current', 'page')
      for (const repeat of [false, true]) {
        await expect(card).not.toHaveAttribute('data-scroll-reveal-highlight', 'true')
        await expand(folder, false)
        await expand(old.title, false)
        await expand(more, false)
        await expect(card).toHaveCount(0)
        await proof.check(
          repeat ? '再次显示当前项' : '显示当前项',
          '展开更多、第四版和计划目录，当前卡片进入视野并闪亮。',
          card,
          async () => {
            await Promise.all([
              card
                .and(page.locator('[data-scroll-reveal-highlight="true"]'))
                .waitFor({ state: 'visible' }),
              reveal.click()
            ])
            for (const row of [more, old.title, folder]) {
              await expect(row).toHaveAttribute('aria-expanded', 'true')
            }
            await expect(card).toBeInViewport({ ratio: 0.95 })
            await expect(card).toHaveAttribute('aria-current', 'page')
            expect(await page.evaluate(() => window.__store!.getState().activeWorktreeId)).toBe(
              tree.id
            )
            expect(tree.read()).toEqual(tree.before)
            return `已看到当前卡片闪亮，正在使用 ${await card.innerText()}`
          },
          [repeat ? 'M042/locate/repeat' : 'M042/locate/first']
        )
      }
    } finally {
      await proof.close()
    }
  }
)
