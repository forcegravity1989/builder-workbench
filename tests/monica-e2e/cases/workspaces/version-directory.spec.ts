import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { prepareReveal, revealTest as test } from '../../support/reveal-current'

for (const pinned of [false, true]) {
  const change = pinned ? 'directory/pinned' : 'directory/bound'
  test(
    pinned
      ? 'M041-02 · 隐藏版本目录后保留固定的计划工作区'
      : 'M041-01 · 关闭再开启版本目录，未固定的计划卡片随目录消失再恢复',
    {
      annotation: [
        ...pointNotes(
          'M041',
          pinned
            ? {
                'directory/pinned': ['核对计划工作区的位置', '关闭显示版本目录']
              }
            : {
                'directory/bound': ['核对计划工作区的位置', '关闭显示版本目录'],
                'directory/restore': ['关闭显示版本目录', '重新显示版本目录'],
                'merge/default': '查看工作区选项'
              }
        ),
        { type: '场景', description: '从工作区选项关闭版本目录，核对计划卡片和普通主工作树。' },
        { type: '环境', description: '本机工作树' },
        {
          type: '前提',
          description: `临时项目的季度计划绑定 v8.7，${pinned ? '已固定且同时在版本下显示' : '未固定'}，另有一棵主工作树。`
        },
        { type: '范围', description: '仅查主窗口当前列表和菜单，未验跨主机展示、独立窗或重启。' }
      ]
    },
    async ({ workbenchPage: page, seededRepoPath }, info) => {
      const ui = await prepareReveal(page, seededRepoPath, pinned)
      const proof = await evidence(page, info)
      const options = page.getByRole('button', { name: /^(工作区选项|Workspace options)/i })
      const menu = page.getByRole('menu').filter({ hasText: /分组依据|Group by/i })
      const toggle = menu.getByRole('menuitemcheckbox', {
        name: /显示版本目录|Show version directory/i
      })
      const merged = menu.getByRole('menuitemcheckbox', {
        name: /合并显示多个主机|Merge workspaces across hosts/i
      })
      const section = ui.sidebar.locator('[data-workbench-version-section]')
      const keys = [`M041/${change}`]
      try {
        await proof.check(
          '核对计划工作区的位置',
          '版本下有季度计划，固定区与初始选择相符。',
          ui.sidebar,
          ui.prepare,
          keys
        )
        const ids = await page.evaluate(() => {
          const state = window.__store!.getState()
          return {
            plan: state.activeWorktreeId,
            main: state.worktreesByRepo[state.activeRepoId!].find((w) => w.isMainWorktree)?.id
          }
        })
        if (!ids.main || !ids.plan || ids.main === ids.plan) {
          throw new Error('主工作树和季度计划必须不同')
        }
        const row = (id: string) => ui.sidebar.locator(`[role=option][data-worktree-id="${id}"]`)
        const plan = row(ids.plan)
        const main = row(ids.main)
        await expect(main).toBeInViewport()
        await proof.check(
          '查看工作区选项',
          '版本目录已开，合并显示多个主机默认开启。',
          menu,
          async () => {
            await options.click()
            await expect(toggle).toBeChecked()
            await expect(merged).toBeChecked()
            return `版本目录${(await toggle.isChecked()) ? '已开启' : '已关闭'}，合并显示多个主机${(await merged.isChecked()) ? '已开启' : '已关闭'}。`
          },
          pinned ? [] : ['M041/merge/default']
        )
        await proof.check(
          '关闭显示版本目录',
          '目录消失，主工作树保留，季度计划仅在已固定时保留一张。',
          ui.sidebar,
          async () => {
            await toggle.click()
            await expect(toggle).not.toBeChecked()
            await page.keyboard.press('Escape')
            await expect(menu).toBeHidden()
            await expect(section).toBeHidden()
            await expect(main).toBeInViewport()
            await expect(plan).toHaveCount(pinned ? 1 : 0)
            if (pinned) {
              await expect(plan).toHaveAttribute('data-worktree-section-key', 'pinned')
              await expect(plan).toBeInViewport()
              await expect(plan).toContainText('季度计划')
            }
            expect(await page.evaluate(() => window.__store!.getState().activeWorktreeId)).toBe(
              ids.plan
            )
            return `普通主工作树仍可见，版本目录${(await section.isVisible()) ? '仍显示' : '已隐藏'}，季度计划卡片共 ${await plan.count()} 张。`
          },
          pinned ? keys : [...keys, 'M041/directory/restore']
        )
        if (!pinned) {
          await proof.check(
            '重新显示版本目录',
            '季度计划重新出现在版本目录里，主工作树仍在。',
            ui.sidebar,
            async () => {
              await options.click()
              await expect(toggle).not.toBeChecked()
              await toggle.click()
              await expect(toggle).toBeChecked()
              await page.keyboard.press('Escape')
              await expect(menu).toBeHidden()
              await expect(section).toBeVisible()
              await expect(plan).toHaveCount(1)
              await expect(
                section.locator(`[role=option][data-worktree-id="${ids.plan}"]`)
              ).toBeInViewport()
              await expect(plan).toContainText('季度计划')
              await expect(main).toBeInViewport()
              return `版本目录${(await section.isVisible()) ? '已打开' : '仍隐藏'}，目录内恢复「${await plan.innerText()}」。`
            },
            ['M041/directory/restore']
          )
        }
      } finally {
        await proof.close()
      }
    }
  )
}
