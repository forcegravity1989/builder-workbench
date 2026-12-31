import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import { waitForActivePanePtyId } from '../../../e2e/terminal/input/terminal'
import { waitForPtyShellEcho } from '../../../e2e/terminal/lifecycle/terminal-pty-readiness'
import { evidence } from '../../support/evidence'
import { prepareWorktree } from '../../support/card'
import { prepareReveal, revealTest } from '../../support/reveal-current'
import { git, notes } from '../../support/version-projects'

const branch = 'bw/metrics-refresh'
const test = revealTest.extend({
  minimumSeededWorktreeCount: 3,
  seededRepoPath: async ({ seededRepoPath }, provideFixture) => {
    git(seededRepoPath, 'worktree', 'add', '-b', branch, `${seededRepoPath}-metrics`, 'main')
    await provideFixture(seededRepoPath)
  }
})
const metricsAction = '切到指标维护工作树，收起右栏，再向右拆分终端'
const action = '收起右栏，对比页签右侧空位，再在原计划拆分终端'
test(
  'M153-02 · 从计划切到指标维护，两个页面收起右栏都不重复留空，仍能拆分终端',
  notes(
    'M153',
    { 'layout/cycle': action, 'layout/metrics': metricsAction },
    '在版本和指标工作区展开和收起右栏，直接用活动终端的向右拆分按钮。',
    '本机临时 Git 仓库另有 v8.7 季度计划和指标维护工作树。',
    '量取真实页签布局并读回两个终端，逐页确认原工作树与分栏，未验证远程终端。'
  ),
  async ({ workbenchPage: page, seededRepoPath }, info) => {
    const ui = await prepareReveal(page, seededRepoPath, false)
    await ui.prepare()
    const board = page.locator('.vc-board-slot:visible')
    const expand = board.getByRole('button', { name: '展开会话栏' })
    await expect(board).toBeVisible()
    if (await expand.isVisible()) {
      await expand.click()
    }
    await ensureTerminalVisible(page)
    const proof = await evidence(page, info)
    try {
      for (const metrics of [false, true]) {
        const maintenance = metrics
          ? await prepareWorktree(page, seededRepoPath, '维护记分牌', branch)
          : null
        if (maintenance) {
          await maintenance.card.click()
          await expect(maintenance.card).toHaveAttribute('aria-current', 'page')
          await expect(
            board.locator('.wb-metrics-preview[aria-label="配置记分牌"]')
          ).toBeInViewport()
          await ensureTerminalVisible(page)
        }
        const tree = await page.evaluate(() => window.__store!.getState().activeWorktreeId)
        expect(tree).toBeTruthy()
        const strip = page.locator(
          `[data-tab-group-strip-id][data-worktree-id="${
            tree
          }"]:visible [data-terminal-focus-release-surface]`
        )
        const gap = () =>
          strip.evaluate(
            (el) =>
              el.getBoundingClientRect().right - el.firstElementChild!.getBoundingClientRect().right
          )
        const toggle = page.getByRole('button', { name: /^(切换右侧边栏|Toggle right sidebar)$/i })
        const panel = page.locator('[data-right-sidebar-open]')
        const overlay = page.locator('[data-terminal-overlay-tab-id]:visible')
        const panes = overlay.locator('.pane[data-pty-id]:visible')
        const left = await waitForActivePanePtyId(page)
        await waitForPtyShellEcho(page, left, 30000)
        if (!(await panel.isVisible())) {
          await toggle.click()
        }
        await expect(panel).toBeInViewport()
        await expect(panes).toHaveCount(1)
        await expect(strip).toBeInViewport()
        const before = await gap()
        expect(Math.abs(before)).toBeLessThanOrEqual(1)
        await proof.check(
          metrics ? metricsAction : action,
          `页签右侧没有额外留位，分栏后两个终端均在原${metrics ? '指标' : '版本'}工作区。`,
          overlay,
          async () => {
            await toggle.click()
            await expect(panel).not.toBeInViewport()
            await (metrics
              ? expect(board).toHaveClass(/vc-metrics-preview/)
              : expect(board.locator('.vc-board-titlebar-controls-space')).toBeVisible())
            await expect.poll(async () => Math.abs((await gap()) - before)).toBeLessThanOrEqual(1)
            const after = await gap()
            await panes.locator('.xterm-screen').click()
            const split = overlay
              .locator('[data-pane-title-leaf-id][data-active-pane]')
              .getByRole('button', { name: /^(向右拆分终端|Split Terminal Right)$/i })
            await split.hover()
            await split.click()
            await expect(panes).toHaveCount(2)
            await expect.poll(() => waitForActivePanePtyId(page)).not.toBe(left)
            const right = await waitForActivePanePtyId(page)
            await waitForPtyShellEcho(page, right, 30000)
            expect(
              await panes.evaluateAll((rows) =>
                rows.map((r) => r.getAttribute('data-pty-id')).sort()
              )
            ).toEqual([left, right].sort())
            await expect(board).toBeVisible()
            if (maintenance) {
              expect(tree).toBe(maintenance.id)
              expect(maintenance.read()).toEqual(maintenance.before)
              await expect(maintenance.card).toHaveAttribute('aria-current', 'page')
              await expect(board.locator('.wb-metrics-preview')).toBeInViewport()
              expect(await page.evaluate(() => window.__store!.getState().activeWorktreeId)).toBe(
                tree
              )
              return `收放前后页签右缘间隔为 ${before} 和 ${after} 像素，${maintenance.before.branch} 保留两个独立终端。`
            }
            await expect(page.locator('.g3-version-bound:visible')).toHaveText('v8.7')
            expect(
              await page.evaluate(() => {
                const s = window.__store!.getState()
                return {
                  id: s.activeWorktreeId,
                  binding: s.getKnownWorktreeById(s.activeWorktreeId!)?.workbenchVersionBinding
                }
              })
            ).toMatchObject({ id: tree, binding: { workflow: 'plan', version: 'v8.7' } })
            return `收放前后页签右缘间隔分别为 ${before} 和 ${
              after
            } 像素，v8.7 计划保留两个独立终端。`
          },
          [metrics ? 'M153/layout/metrics' : 'M153/layout/cycle']
        )
      }
    } finally {
      await proof.close()
    }
  }
)
