import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, FailedObservation, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'

const find = '在设置搜索中点击未安装的智能体'
const open = '打开该智能体的操作菜单'

test(
  'M111-01 · 搜索未安装的智能体，展开命中行并找到安装入口',
  {
    annotation: [
      ...pointNotes('M111', { 'find/search': [find, open] }),
      { type: '环境', description: '本机工作树' },
      {
        type: '场景',
        description: '从已收起的可安装列表选一项，用名称搜索并点击结果，查看行内菜单。'
      },
      { type: '前提', description: '隔离配置，至少有一款未安装且提供安装链接的智能体。' },
      {
        type: '范围',
        description: '核对搜索定位与可用安装链接。未打开外部网站、下载安装或验证普通新建入口。'
      }
    ]
  },
  async ({ workbenchPage: page }, info) => {
    await page.evaluate(() => {
      const state = window.__store!.getState()
      state.openSettingsPage()
      state.openSettingsTarget({ pane: 'agents', repoId: null })
    })
    const inventory = page.locator('[data-agent-inventory-state="ready"]')
    await expect(inventory).toBeVisible({ timeout: 30000 })
    // The real disclosure keeps its hidden rows mounted so a search target can be found.
    const candidates = inventory
      .locator('[data-settings-group-disclosure] [id^="settings-agent-"]')
      .filter({ has: page.locator('button[aria-haspopup="menu"]') })
    const target = await candidates.evaluateAll((rows) => {
      for (const row of rows) {
        const name = row.querySelector('button[aria-controls][aria-expanded]')?.textContent?.trim()
        if (
          name &&
          row
            .closest('[data-settings-group-disclosure]')
            ?.querySelector(':scope > button')
            ?.getAttribute('aria-expanded') === 'false'
        ) {
          return { name, id: row.id }
        }
      }
      return null
    })
    if (!target) {
      throw new FailedObservation('没有可用于搜索的收起行，请核对未安装智能体清单和初始展开状态。')
    }
    const row = page.locator(`[id="${target.id}"]`)
    const more = row.locator('button[aria-haspopup="menu"]')
    const install = page.getByRole('menuitem', { name: /^(安装|Install)$/i })
    const proof = await evidence(page, info)
    try {
      await proof.check(
        find,
        '命中的分组自动展开，该智能体及其操作按钮进入视口。',
        row,
        async () => {
          const search = page.getByRole('combobox', { name: /^(搜索设置|Search settings)$/i })
          await search.fill(target.name)
          const option = page
            .getByRole('option')
            .filter({ has: page.getByText(/^(智能体|Agents)$/i) })
            .filter({ has: page.getByText(target.name, { exact: true }) })
          await expect(option).toHaveCount(1)
          await option.click()
          await expect(row.getByRole('button', { name: target.name, exact: true })).toBeVisible()
          await expect(more).toBeInViewport()
          return `已定位到 ${target.name}。`
        },
        ['M111/find/search']
      )
      await proof.check(
        open,
        '菜单提供可用的安装链接。',
        install,
        async () => {
          await more.click()
          await expect(install).toBeVisible()
          await expect(install).toBeEnabled()
          await expect(install).toHaveAttribute('href', /^https:\/\//)
          return `${target.name} 已提供安装链接，未跳转。`
        },
        ['M111/find/search']
      )
    } finally {
      await proof.close()
    }
  }
)
