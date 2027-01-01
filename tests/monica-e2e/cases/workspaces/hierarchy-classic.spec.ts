import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test } from '../../support/evidence'
import { hierarchy } from '../../support/hierarchy'
import { notes } from '../../support/version-projects'
const action = '开启强调后切到经典卡片，量取主工作树和普通工作树的状态点'
test(
  'M205-03 · 经典卡片中两棵工作树的状态点中心都对齐项目名左缘',
  notes(
    'M205',
    { 'hierarchy/classic': action },
    '先核对默认卡片，再用相同项目和工作树对比经典卡片。',
    '隔离主窗口中有一个本机项目和两棵工作树，按项目分组。',
    '核对经典样式下可见的状态圆点、标题和项目名，不包含会话嵌套或文件夹。'
  ),
  async ({ workbenchPage: page, seededRepoPath }, info) => {
    const view = await hierarchy(page, seededRepoPath)
    const proof = await evidence(page, info)
    const name = await page.evaluate(() => {
      const s = window.__store!.getState()
      return s.repos.find((r) => r.id === s.activeRepoId)!.displayName
    })
    const title = view.sidebar.locator('[data-repo-header-id]').getByText(name, { exact: true })
    const cards = view.sidebar.locator('[role=option][data-worktree-id]')
    try {
      await view.preferences(true)
      await view.close()
      await view.inspect(true, true)
      await proof.check(
        action,
        '两个状态点中心与项目名左缘重合，项目名为 14 像素半粗体，两个工作区标题均为 12 像素。',
        view.sidebar,
        async () => {
          await page.evaluate(() =>
            window.__store!.getState().updateSettingsOrThrow({
              experimentalNewWorktreeCardStyle: false,
              experimentalWorktreeCardV2: false
            })
          )
          await expect
            .poll(() =>
              page.evaluate(async () => {
                const saved = await window.api.settings.get()
                return [
                  saved.experimentalNewWorktreeCardStyle,
                  saved.experimentalWorktreeCardV2,
                  window.__store!.getState().worktreeCardsIntroChoice
                ]
              })
            )
            .toEqual([false, false, null])
          await expect(cards).toHaveCount(2)
          await expect(cards.locator('[data-worktree-card-v2]')).toHaveCount(0)
          await expect(title).toHaveCSS('font-size', '14px')
          await expect(title).toHaveCSS('font-weight', '600')
          const left = (await title.boundingBox())!.x
          const centers: number[] = []
          for (let i = 0; i < 2; i++) {
            const card = cards.nth(i)
            await expect(card.locator('[data-worktree-title-inline-rename]')).toHaveCSS(
              'font-size',
              '12px'
            )
            const dot = card.locator(
              '[data-worktree-card-status-slot] span.size-2.rounded-full:visible'
            )
            await expect(dot).toBeInViewport()
            const box = (await dot.boundingBox())!
            expect(box.width).toBe(box.height)
            expect(box.width).toBeGreaterThan(0)
            const center = box.x + box.width / 2
            expect(Math.abs(center - left)).toBeLessThanOrEqual(0.5)
            centers.push(center)
          }
          return `项目名左缘 ${left}，主树和普通树圆心横坐标 ${centers.join('、')}`
        },
        ['M205/hierarchy/classic']
      )
    } finally {
      await proof.close()
    }
  }
)
