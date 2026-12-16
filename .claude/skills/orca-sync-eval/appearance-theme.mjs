import { isDeepStrictEqual } from 'node:util'
import { skipOnboarding } from './help-group-shell.mjs'
import { Blocked, until } from './support.mjs'

function readAppearance(page) {
  return page.evaluate(async () => {
    const root = document.documentElement
    const settings = await window.api.settings.get()
    const styles = getComputedStyle(root)
    return {
      skin: root.dataset.skin,
      theme: root.dataset.theme,
      dark: root.classList.contains('dark'),
      background: styles.getPropertyValue('--color-bg').trim(),
      mode: settings.theme,
      terminalDark: settings.terminalThemeDark,
      terminalLight: settings.terminalThemeLight
    }
  })
}

async function openAppearance(page) {
  await page.evaluate(() => {
    const state = window.__store.getState()
    state.openSettingsTarget({ pane: 'appearance', repoId: null })
    state.openSettingsPage()
  })
  const theme = page.getByRole('radiogroup', { name: /^(主题|Theme)$/ })
  await theme.waitFor({ state: 'visible' })
  return theme
}

export async function appearanceTheme(ctx) {
  ctx.issue('界面与终端分别选主题、预览和实际终端比对', new Blocked('需独立终端配色和渲染证据'))
  ctx.issue('计划、验收和浮层跟随界面主题', new Blocked('需可用的计划、验收及浮层夹具'))
  ctx.step('处理首次引导')
  await skipOnboarding(ctx.page)
  const snapshots = []
  for (const [mode, label] of [
    ['dark', /^(深色|Dark)$/],
    ['light', /^(浅色|Light)$/],
    ['dark', /^(深色|Dark)$/]
  ]) {
    ctx.step(`打开外观设置 ${mode}`)
    const theme = await openAppearance(ctx.page)
    ctx.step(`切换界面主题 ${mode}`)
    const button = theme.getByRole('radio', { name: label })
    await button.click()
    const readMode = async () => {
      const state = await readAppearance(ctx.page)
      return state.mode === mode && state.dark === (mode === 'dark') && state
    }
    ctx.step(`读回界面主题和令牌 ${mode}`)
    const before = await until(readMode)
    snapshots.push(before)
    ctx.check(
      `界面采用内置暖色主题的令牌 ${mode}`,
      before.skin === 'ds' && before.theme === 'claude' && before.background.length > 0,
      before
    )
    await ctx.shot(`重启前的设置 ${mode}`)
    if (snapshots.length === 2) {
      ctx.check(
        '深色与浅色使用不同背景令牌',
        snapshots[0].background !== snapshots[1].background,
        snapshots
      )
    }
    if (snapshots.length === 1) {
      continue
    }
    ctx.step(`真实重启并读回界面主题 ${mode}`)
    await ctx.restart()
    const after = await until(readMode)
    ctx.check(`新进程读回同一主题设置和界面令牌 ${mode}`, isDeepStrictEqual(before, after), after)
    const restartedTheme = await openAppearance(ctx.page)
    await restartedTheme.getByRole('radio', { name: label, checked: true }).waitFor()
    await ctx.shot(`重启后的设置 ${mode}`)
  }
}
