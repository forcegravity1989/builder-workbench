import type { Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { handleStatusNotice } from './status-notice'

type LocalBot = { id: string; name: string; createdAt: number }

export async function withLocalBots(
  source: Page | (() => Page),
  names: string[],
  run: (bots: LocalBot[]) => Promise<void>
) {
  // A restarted desktop has a new renderer when the fixture removes its bots.
  const currentPage = () => (typeof source === 'function' ? source() : source)
  const page = currentPage()
  await handleStatusNotice(page)
  const bots: LocalBot[] = []
  const errors: unknown[] = []
  try {
    for (const name of names) {
      const bot = await page.evaluate(async (name) => {
        // Defer the greeting. This fixture never hands over a workspace or starts a model turn.
        const reply = await window.api.runtime.call({
          method: 'bots.create',
          params: { name, agent: 'claude', takingOver: true }
        })
        const result = reply && typeof reply === 'object' && 'result' in reply ? reply.result : null
        const item = result && typeof result === 'object' && 'bot' in result ? result.bot : null
        if (
          !item ||
          typeof item !== 'object' ||
          !('id' in item) ||
          typeof item.id !== 'string' ||
          !('name' in item) ||
          typeof item.name !== 'string' ||
          !('createdAt' in item) ||
          typeof item.createdAt !== 'number'
        ) {
          const reason = reply && typeof reply === 'object' && 'error' in reply ? reply.error : null
          const message =
            reason && typeof reason === 'object' && 'message' in reason
              ? String(reason.message).slice(0, 220)
              : '未取得名称、标识和创建时间'
          throw new Error(`新建本机助手失败，${message}`)
        }
        return { id: item.id, name: item.name, createdAt: item.createdAt }
      }, name)
      bots.push(bot)
      expect(bot.name).toBe(name)
    }
    await run(bots)
  } catch (error) {
    errors.push(error)
  }
  for (const { id } of bots.toReversed()) {
    try {
      const deleted = await currentPage().evaluate(async (botId) => {
        const reply = await window.api.runtime.call({
          method: 'bots.delete',
          params: { botId, deleteFolder: true }
        })
        const result = reply && typeof reply === 'object' && 'result' in reply ? reply.result : null
        return Boolean(
          result && typeof result === 'object' && 'deleted' in result && result.deleted === true
        )
      }, id)
      expect(deleted, '未清理本次新建的助手').toBe(true)
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length === 1) {
    throw errors[0]
  }
  if (errors.length) {
    throw new AggregateError(errors, '助手操作或清理失败')
  }
}

export async function chooseBotHost(page: Page, host: string | null) {
  const options = page.getByRole('button', { name: /^Bot (选项|options)/i })
  await options.hover()
  await options.click()
  const hosts = page.getByRole('menuitem').filter({ has: page.getByText(/^(主机|Hosts)$/i) })
  await hosts.focus()
  await page.keyboard.press('ArrowRight')
  const row = page.getByRole('menuitemcheckbox', {
    name: host ?? /所有主机|All hosts/i
  })
  await row.click()
  await expect(row).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
  await expect(row).toBeHidden()
  if (await hosts.isVisible()) {
    await page.keyboard.press('Escape')
  }
  await expect(hosts).toBeHidden()
}
