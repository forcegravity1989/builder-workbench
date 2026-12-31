import type { TestInfo } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { evidence } from './evidence'
import type { LocalDesktop } from './local-desktop'
import { handleStatusNotice } from './status-notice'

export const expose = '主人在起草助手设置中查看个人说明，改为团队并核对保存期间的防重'
export const persisted = '重启主机，重新查看同一助手的公开范围和审批说明'

export async function shareTeamBot(
  host: LocalDesktop,
  bot: { id: string; name: string },
  info: TestInfo,
  key: string
) {
  const open = async () => {
    const page = host.page
    await handleStatusNotice(page)
    await page.evaluate((sectionId) => {
      const state = window.__store!.getState()
      state.openSettingsTarget({ pane: 'bots', repoId: null, sectionId })
      state.openSettingsPage()
    }, bot.id)
    const owner = page.locator('nav:visible:has(span[aria-current="page"])')
    await expect(owner.getByText(bot.name, { exact: true })).toBeVisible()
    const trigger = page
      .locator('[data-bot-settings-root]:visible')
      .getByRole('combobox', { name: 'Bot 可见范围', exact: true })
    await trigger.scrollIntoViewIfNeeded()
    return { trigger, row: trigger.locator('xpath=ancestor::*[@data-inset-row][1]') }
  }
  const current = await open()
  const proof = await evidence(host.page, info)
  try {
    await proof.check(
      expose,
      '默认个人，说明主动联系后对方能回复。保存期间控件不可重复操作，成功后显示团队。',
      current.row,
      async () => {
        await expect(current.trigger).toHaveText('个人 Bot')
        await expect(current.row).toContainText('主动联系同事时，对方能看到发送者并回复')
        await expect(current.trigger).toBeEnabled()
        const pending = await current.trigger.evaluateHandle((element) => {
          let disabled = false
          const observer = new MutationObserver((events) => {
            if (
              events.some((event) => event.oldValue !== null) ||
              element.hasAttribute('disabled')
            ) {
              disabled = true
            }
          })
          observer.observe(element, {
            attributes: true,
            attributeFilter: ['disabled'],
            attributeOldValue: true
          })
          return { disabled: () => disabled, close: () => observer.disconnect() }
        })
        try {
          await current.trigger.click()
          await host.page.getByRole('option', { name: '团队 Bot', exact: true }).click()
          await expect(current.trigger).toHaveText('团队 Bot')
          await expect(current.trigger).toBeEnabled()
          expect(await pending.evaluate((probe) => probe.disabled())).toBe(true)
        } finally {
          await pending.evaluate((probe) => probe.close())
          await pending.dispose()
        }
        return '已从个人改为团队，观察到保存期间禁用，提交后恢复可操作。'
      },
      [key]
    )
  } finally {
    await proof.close()
  }
  await host.restart()
  const next = await open()
  const after = await evidence(host.page, info)
  try {
    await after.check(
      persisted,
      '原助手仍为团队，说明只读成员可请求，接任务和发文件仍按原设置审批。',
      next.row,
      async () => {
        await expect(next.trigger).toHaveText('团队 Bot')
        await expect(next.row).toContainText('只读成员可以找到并请求这个 Bot')
        await expect(next.row).toContainText('接任务和发文件仍按原设置审批')
        return '重开同一助手后可见团队范围，申请及两类审批边界明确。'
      },
      [key]
    )
  } finally {
    await after.close()
  }
  await host.page
    .locator('[data-settings-sidebar]')
    .getByRole('button', { name: /^(返回应用|Back to app)$/i })
    .click()
}
