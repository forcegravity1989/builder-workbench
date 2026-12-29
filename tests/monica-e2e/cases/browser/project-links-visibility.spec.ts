import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { attachRepoAndOpenTerminal } from '../../../e2e/desktop/electron-fixtures/orca-restart'
import { pointNotes } from '../../support/point-notes'
import { evidence } from '../../support/evidence'
import { projectTest } from '../../support/project-links'
import { withRestart, type RestartShell } from '../../support/restart'

const test = projectTest.extend<{ shell: RestartShell }>({
  shell: async ({ projects }, provideFixture, info) => {
    await withRestart(info, async (shell) => {
      await attachRepoAndOpenTerminal(shell.page, projects.A)
      await provideFixture(shell)
    })
  },
  workbenchPage: async ({ shell }, provideFixture) => provideFixture(shell.page)
})

function status(page: Page) {
  const bar = page.locator('[data-orca-status-bar]:visible')
  const trigger = bar.getByRole('button', { name: /^(Quick Links|常用链接)[,，]/ })
  const item = page.getByRole('menuitemcheckbox', { name: /^(Quick Links|常用链接)$/ })
  async function menu(visible: boolean) {
    await expect(bar).toBeVisible()
    await expect(trigger).toBeVisible({ visible })
    const pos = await bar.evaluate((bar) => {
      const rect = bar.getBoundingClientRect()
      const y = rect.y + rect.height / 2
      for (let x = rect.right - 8; x >= rect.left + 8; x -= 8) {
        const target = document.elementFromPoint(x, y)
        if (
          target &&
          bar.contains(target) &&
          !target.closest('[data-status-bar-context-menu-exempt],[data-floating-terminal-toggle]')
        ) {
          return { x, y }
        }
      }
      throw new Error('状态栏没有可打开右键菜单的位置')
    })
    await page.mouse.click(pos.x, pos.y, { button: 'right' })
    await expect(item).toHaveAttribute('aria-checked', String(visible))
    return `常用链接入口${visible ? '可见' : '隐藏'}，菜单项${visible ? '已' : '未'}勾选。`
  }
  async function toggle(visible: boolean) {
    await item.press('Enter')
    if (await item.isVisible()) {
      await page.keyboard.press('Escape')
    }
    await expect(item).toBeHidden()
    await expect(bar).toBeVisible()
    await expect(trigger).toBeVisible({ visible })
    return visible ? '常用链接按钮重新出现。' : '状态栏仍在，常用链接按钮已隐藏。'
  }
  return { bar, trigger, item, menu, toggle }
}
test(
  'M147-04 · 隐藏常用链接后重启仍隐藏，可从状态栏重新启用',
  {
    annotation: [
      ...pointNotes('M147', ['visibility']),
      { type: '场景', description: '在状态栏右键菜单取消勾选常用链接，重启后重新启用。' },
      { type: '前提', description: '隔离项目已打开，状态栏默认显示常用链接。' },
      { type: '环境', description: '本机工作树' },
      { type: '范围', description: '验证隐藏选择在正常重启后保留及恢复入口。未验强退或多窗口。' }
    ]
  },
  async ({ shell }, info) => {
    const before = status(shell.page)
    const proof = await evidence(shell.page, info)
    try {
      await proof.check('右键状态栏', '常用链接按钮可见，菜单项已勾选。', before.item, () =>
        before.menu(true)
      )
      await proof.check('取消勾选常用链接', '仅隐藏常用链接入口，状态栏仍显示。', before.bar, () =>
        before.toggle(false)
      )
    } finally {
      await proof.close()
    }
    const page = await shell.restart()
    const after = status(page)
    const restored = await evidence(page, info)
    try {
      await restored.check(
        '重启后右键状态栏',
        '入口仍隐藏，菜单中的常用链接未勾选。',
        after.item,
        () => after.menu(false)
      )
      await restored.check('勾选常用链接', '常用链接入口恢复。', after.trigger, () =>
        after.toggle(true)
      )
    } finally {
      await restored.close()
    }
  }
)
