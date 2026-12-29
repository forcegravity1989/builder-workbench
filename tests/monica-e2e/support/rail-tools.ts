import type { Locator, Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import type { evidence } from './evidence'

const menus = [
  {
    label: '帮助',
    name: /^(帮助|Help)$/i,
    item: /Monica 入门|Workbench 入门|BW 入门|Getting Started with/i,
    result: '入门'
  },
  {
    label: '远程主机连接状态',
    name: /^(远程主机连接状态|Remote host connection status)$/i,
    item: /管理远程主机|Manage Remote Hosts/i,
    result: '管理远程主机'
  }
]

export function toolActions(place: string) {
  return [...menus.map(({ label }) => `从${place}打开${label}`), `从${place}打开设置`]
}

export async function checkTools(
  page: Page,
  proof: Awaited<ReturnType<typeof evidence>>,
  panel: Locator,
  place: string
) {
  const ids = ['M036/layout/tools']
  for (const { label, name, item, result } of menus) {
    const entry = panel.getByRole('button', { name })
    const option = page.getByRole('menuitem', { name: item })
    const menu = page.getByRole('menu').filter({ has: option })
    await proof.check(
      `从${place}打开${label}`,
      `菜单中能找到「${result}」。`,
      menu,
      async () => {
        await expect(menu).toBeHidden()
        await entry.click()
        await expect(option).toBeInViewport()
        await expect(option).toBeEnabled()
        return `菜单中可用的入口为「${await option.innerText()}」。`
      },
      ids
    )
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
  }
  const settings = page.locator('[data-settings-sidebar]')
  const back = settings.getByRole('button', { name: /^(返回应用|Back to app)$/i })
  await proof.check(
    `从${place}打开设置`,
    '设置分类可见，能返回应用。',
    settings,
    async () => {
      await expect(settings).toBeHidden()
      await panel.getByRole('button', { name: /^(设置|Settings)$/i }).click()
      await expect(back).toBeInViewport()
      await expect(back).toBeEnabled()
      return `设置页显示「${(await back.getAttribute('aria-label')) ?? (await back.innerText())}」。`
    },
    ids
  )
  await back.click()
  await expect(settings).toBeHidden()
  await expect(panel).toBeInViewport()
}
