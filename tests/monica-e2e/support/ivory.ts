import { handleStatusNotice } from './status-notice'
import type { Page, TestInfo } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { withRestart, type RestartShell } from './restart'
import { evidence, test } from './evidence'

export const ivory = 'Claude Warm（象牙）'
const ivoryId = 'plugin:stablyai.orca-claude-warm/claude-warm-ivory'
type Mode = 'light' | 'dark'

export const appearanceTest = test.extend<{
  shell: RestartShell
}>({
  shell: async ({ browserName }, provideFixture, info) => {
    expect(browserName).toBe('chromium')
    await withRestart(info, provideFixture)
  },
  workbenchPage: async ({ shell }, provideFixture) => provideFixture(shell.page)
})

export async function appearance(page: Page, info: TestInfo) {
  await handleStatusNotice(page)
  const modes = page.getByRole('radiogroup', { name: /^(主题|主題|Theme)$/ })
  const lightSlot = page
    .locator('[data-settings-group]')
    .filter({ has: modes })
    .getByRole('combobox', { name: /^(浅色主题|淺色主題|Light theme)$/ })
  const radio = (mode: Mode) =>
    modes.getByRole('radio', { name: mode === 'dark' ? /^(深色|Dark)$/ : /^(浅色|淺色|Light)$/ })
  const proof = await evidence(page, info)

  async function open() {
    if (!(await modes.isVisible())) {
      await page.getByRole('button', { name: /^(设置|設定|Settings)$/ }).click()
      await page.getByRole('button', { name: /^(外观|外觀|Appearance)$/ }).click()
    }
    await expect(modes).toBeVisible()
  }

  async function inspect(mode: Mode, plugin = false) {
    await expect(radio(mode)).toBeChecked()
    if (plugin) {
      await expect(lightSlot).toHaveText(ivory)
    }
    const root = page.locator('html')
    const base = mode === 'dark' ? '#0a0a0a' : '#faf9f5'
    const background = plugin ? '#fbfaf6' : base
    const read = () =>
      root.evaluate(async (element) => {
        const settings = await window.api.settings.get()
        const style = getComputedStyle(element)
        return {
          mode: settings.theme,
          light: settings.pluginAppThemeLight,
          dark: settings.pluginAppThemeDark,
          skin: element.dataset.skin,
          palette: element.dataset.theme,
          darkClass: element.classList.contains('dark'),
          painted: element.hasAttribute('data-plugin-app-theme'),
          card: style.getPropertyValue('--color-card').trim().toLowerCase(),
          base: style.getPropertyValue('--color-bg').trim().toLowerCase(),
          background: style.getPropertyValue('--background').trim().toLowerCase()
        }
      })
    await expect.poll(read).toEqual({
      mode,
      light: plugin ? ivoryId : null,
      dark: null,
      skin: 'ds',
      palette: 'claude',
      darkClass: mode === 'dark',
      painted: plugin,
      card: mode === 'dark' ? '#171717' : '#fefdfa',
      base,
      background
    })
    const state = await read()
    return `主进程读回 ${state.mode}，浅色主题 ${state.light ?? '内置默认'}，Monica ${state.skin}/${state.palette} CSS 变量 --color-bg 为 ${state.base}，--color-card 为 ${state.card}，--background 为 ${state.background}。`
  }

  return { proof, modes, lightSlot, radio, open, inspect }
}
