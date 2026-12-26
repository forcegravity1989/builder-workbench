import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { prepareVersion } from '../../../e2e/app-fixtures/workbench-fixed-workspace-readback'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { projectTest as test } from '../../support/project-links'

test(
  'M015-01 · 工作区列表展开和收起时从左侧导航打开帮助与设置',
  {
    annotation: [
      ...pointNotes('M015', ['utilities', 'feedback', 'sharedLinks']),
      {
        type: '场景',
        description: '收起工作区列表后仍能从左下角打开反馈、取消，再查看已发布的链接。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '主窗口开启左侧应用栏，临时 Git 项目有一个带验收工作区的版本。'
      },
      {
        type: '范围',
        description: '仅打开入口并取消反馈。未发送、登录、操作链接或切换应用栏布局。'
      }
    ]
  },
  async ({ workbenchPage: page, projects }, info) => {
    const usageNotice = page.locator('.status-bar-change-notice-card[role="status"]')
    await page.addLocatorHandler(usageNotice, async (card) => {
      await card.getByRole('button', { name: /^(知道了|Got it)$/ }).click()
      await expect(card).toBeHidden()
    })

    const repoId = await page.evaluate(
      async (workspaceDir) => {
        const state = window.__store!.getState()
        await state.updateSettings({ workspaceDir })
        return state.activeRepoId
      },
      path.join(projects.A, '.bw', 'worktrees')
    )
    if (!repoId) {
      throw new Error('临时项目未激活')
    }
    const prepared = await prepareVersion(page, { repoId, hostId: 'local' }, 'v9.9')
    expect(prepared.ok).toBe(true)
    expect(prepared.value.problems).toEqual([])
    await page.evaluate((id) => window.__store!.getState().fetchWorktrees(id), repoId)

    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true })
    const version = button('v9.9 展开或收起')
    const child = button('v9.9 验收会话展开或收起')
    const utilities = page.locator('[data-workbench-rail] .workbench-navigation__utilities')
    const help = button(/^(帮助|Help)$/)
    const settings = button(/^(设置|Settings)$/)
    const sidebar = page.locator('[data-worktree-sidebar]')
    const toggle = button(/^(切换侧边栏|Toggle sidebar)$/)
    const proof = await evidence(page, info)
    try {
      await button('版本工作区').click()
      await expect(version).toBeVisible({ timeout: 30000 })
      if ((await version.getAttribute('aria-expanded')) !== 'true') {
        await version.click()
      }
      await expect(child).toBeVisible()
      await version.click()
      await expect(child).toBeHidden()
      await toggle.click()
      await expect(sidebar).toBeHidden()
      for (const open of [true, false]) {
        const action = open ? '展开' : '收起'
        await proof.check(
          `${action}工作区列表`,
          '工作区列表按操作显示或隐藏，帮助和设置各只有一个，都在左侧导航底部。',
          utilities,
          async () => {
            await toggle.click()
            await expect(sidebar).toBeVisible({ visible: open })
            await expect(version).toBeVisible({ visible: open })
            const labels = []
            for (const entry of [help, settings]) {
              await expect(entry).toHaveCount(1)
              await expect(utilities.locator('button').and(entry)).toBeInViewport()
              await expect(entry).toBeEnabled()
              labels.push(await entry.getAttribute('aria-label'))
            }
            return `工作区列表可见状态为 ${await sidebar.isVisible()}。导航底部「${labels.join('」「')}」各一个。`
          }
        )
      }
      const dialog = page.getByRole('dialog', { name: /发送反馈|Send Feedback/i })
      await proof.check('从帮助打开发送反馈', '反馈框可编辑，发送按钮可见。', dialog, async () => {
        await help.click()
        const item = page.getByText(/^(发送反馈|Send Feedback)$/i)
        await item.click()
        const field = dialog.locator('textarea')
        await expect(field).toBeEditable()
        const send = dialog.getByRole('button', { name: /^(发送|Send)$/ })
        await expect(send).toBeVisible()
        return `输入框可编辑状态为 ${await field.isEditable()}，按钮为「${await send.innerText()}」。`
      })
      await proof.check('取消反馈', '表单关闭，工作区列表仍收起。', utilities, async () => {
        await dialog.getByRole('button', { name: /^(取消|Cancel)$/ }).click()
        await expect(dialog).toBeHidden()
        await expect(sidebar).toBeHidden()
        return `反馈框可见状态为 ${await dialog.isVisible()}，工作区列表可见状态为 ${await sidebar.isVisible()}。`
      })
      const bots = page.locator('section h3').filter({ hasText: /^Bots$/ })
      const skills = page.locator('section h3').filter({ hasText: /^(技能|Skills)$/ })
      await proof.check('从设置打开分享链接', '已发布链接页展示 Bots 和技能。', bots, async () => {
        await settings.click()
        await page
          .getByText(/^(分享链接|Shared links)$/i)
          .first()
          .click()
        const title = page.getByText(/^(你已发布的链接|Links you've published\.)$/)
        await expect(title).toBeVisible()
        await expect(bots).toBeVisible()
        await expect(skills).toBeVisible()
        return `「${await title.innerText()}」显示「${await bots.innerText()}」和「${await skills.innerText()}」。`
      })
    } finally {
      await proof.close()
    }
  }
)
