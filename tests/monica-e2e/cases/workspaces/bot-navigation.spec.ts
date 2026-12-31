import { z } from 'zod'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { waitForSessionReady } from '../../../e2e/desktop/renderer-probes/store'
import { closeWindowByKey } from '../../../e2e/golden-journeys/multi-window/multi-window-golden-steps'
import { evidence, observePage, test } from '../../support/evidence'
import { withLocalBots } from '../../support/local-bots'
import { notes } from '../../support/version-projects'

const left = '从主窗口将校对助手单独打开，检查左侧导航和窗口内的助手'
const bottom = '在主窗口关闭应用栏，再查看独立助手窗口的导航和助手列表'

test(
  'M036-17 · 独立助手窗口随主窗口切换导航位置，始终只列校对助手',
  notes(
    'M036',
    { 'windows/bot': [left, bottom] },
    '两位本机助手只将其中一位移到独立窗口。',
    '隔离配置中有校对助手和写作助手，创建时不触发问候。',
    '通过助手菜单打开真实独立窗口，检查两种布局。未启动模型或测试跨机助手。'
  ),
  async ({ workbenchPage: page, electronApp }, info) => {
    await withLocalBots(page, ['校对助手', '写作助手'], async ([review, writer]) => {
      const chat = async (botId: string) => {
        const result = await page.evaluate(async (botId) => {
          const reply = await window.api.runtime.call({
            method: 'bots.chat.open',
            params: { botId }
          })
          if (!reply.ok) {
            throw new Error('无法打开本机主聊天')
          }
          return reply.result
        }, botId)
        return z.object({ sessionId: z.string().min(1) }).parse(result).sessionId
      }
      const session = await chat(review.id)
      const other = await chat(writer.id)
      expect(session).not.toBe(other)
      await expect(page.locator('[role=option][data-worktree-id]').first()).toBeVisible()
      const list = page.locator('[data-bot-sidebar-list]')
      const expand = page.getByRole('button', { name: /展开 Bots|Expand Bots/i })
      await expect(list.or(expand).filter({ visible: true }).first()).toBeVisible()
      if (await expand.isVisible()) {
        await expand.click()
      }
      const row = (id: string) => `[data-bot-sidebar-entry="local/${id}"]`
      await expect(list.locator(row(writer.id))).toContainText(writer.name)
      await list
        .locator(row(review.id))
        .locator('[data-worktree-card-surface]')
        .first()
        .click({ button: 'right' })
      const [child] = await Promise.all([
        electronApp.waitForEvent('window'),
        page.getByRole('menuitem', { name: /^(在新窗口中打开|Open in New Window)$/i }).click()
      ])
      await waitForSessionReady(child)
      const key = await child.evaluate(() => window.api.ownership!.windowKey)
      expect(key).not.toBe('main')
      const scope = child.locator('[data-bot-window-sidebar]')
      const rail = child.locator('[data-workbench-rail]')
      const footer = child.locator('.workbench-footer-viewport')
      const column = child.locator('[data-app-left-column]')
      const proof = await evidence(child, info)
      const check = async (on: boolean) => {
        await expect(on ? rail : footer).toBeInViewport()
        await expect(on ? footer : rail).toHaveCount(0)
        await expect(scope).toHaveAttribute('data-bot-window-bot-id', review.id)
        await expect(scope.locator('[data-bot-sidebar-entry]')).toHaveCount(1)
        await expect(scope.locator(row(review.id))).toBeInViewport()
        await expect(scope.locator(row(review.id))).toContainText(review.name)
        const chats = scope.locator('[data-bot-sidebar-chat]')
        await expect(chats).toHaveCount(1)
        await expect(chats).toHaveAttribute('data-bot-sidebar-chat', session)
        await expect(chats).toBeInViewport()
        await expect(column.locator(row(writer.id))).toHaveCount(0)
        await expect(column.locator('[role=option][data-worktree-id]')).toHaveCount(0)
        await expect(list.locator(row(writer.id))).toBeVisible()
        return `${on ? '左侧' : '底部'}导航可见，独立窗仅有校对助手原主聊天，写作助手仍在主窗。`
      }
      const keys = ['M036/windows/bot']
      try {
        await proof.check(
          left,
          '独立窗口有左侧导航，列表只含校对助手。',
          column,
          () => check(true),
          keys
        )
        await proof.check(
          bottom,
          '导航移到列表底部，仍只含校对助手。',
          column,
          async () => {
            await page
              .locator('[data-workbench-rail]')
              .getByRole('button', { name: /^(设置|Settings)$/i })
              .click()
            const settings = page.locator('[data-settings-sidebar]')
            await settings.getByRole('button', { name: /^(实验性|Experimental)$/i }).click()
            const toggle = page.getByRole('switch', { name: /^(切换应用栏|Toggle app rail)$/i })
            await expect(toggle).toBeChecked()
            await toggle.click()
            await expect(toggle).not.toBeChecked()
            await settings.getByRole('button', { name: /^(返回应用|Back to app)$/i }).click()
            return check(false)
          },
          keys
        )
      } finally {
        await proof.close()
        observePage(info, page)
        await closeWindowByKey(electronApp, key)
      }
    })
  }
)
