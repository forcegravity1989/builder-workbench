import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test as base } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { withRestart, type RestartShell } from '../../support/restart'
import { handleStatusNotice } from '../../support/status-notice'

const test = base.extend<{ shell: RestartShell }>({
  shell: async ({ browserName }, provideFixture, info) => {
    expect(browserName).toBe('chromium')
    test.skip(process.platform !== 'win32', '仅 Windows 首次配置 Cursor 系统证书')
    await withRestart(info, provideFixture, (dir) => {
      // Detection checks the override file. Never launch or log into the user's Cursor.
      const command = path.join(dir, 'cursor-agent.cmd')
      writeFileSync(command, '@echo off\r\nexit /b 1\r\n')
      const file = path.join(dir, 'orca-data.json')
      const profile: { settings: Record<string, unknown> } = JSON.parse(readFileSync(file, 'utf8'))
      const settings = profile.settings
      expect(settings.cursorSystemCaEnvDefaultedOnWindows).toBeUndefined()
      settings.agentCmdOverrides = { cursor: `"${command}"` }
      settings.agentDefaultEnv = { cursor: { MONICA_TEST_KEEP: 'yes' } }
      writeFileSync(file, JSON.stringify(profile))
    })
  },
  workbenchPage: async ({ shell }, provideFixture) => provideFixture(shell.page)
})

async function openCursor(page: Page) {
  await handleStatusNotice(page)
  await page.evaluate(() => {
    const state = window.__store!.getState()
    state.openSettingsTarget({ pane: 'agents', repoId: null })
    state.openSettingsPage()
  })
  const row = page
    .getByRole('button', { name: /^Cursor(?: Agent| CLI)?$/i })
    .and(page.locator('button[aria-controls][aria-expanded]'))
  await expect(row).toBeVisible()
  if ((await row.getAttribute('aria-expanded')) !== 'true') {
    await row.click()
  }
  await expect(row).toHaveAttribute('aria-expanded', 'true')
  const panel = await row.getAttribute('aria-controls')
  if (!panel) {
    throw new Error('找不到 Cursor 的设置区域')
  }
  const field = page
    .locator(`[id="${panel}"]`)
    .getByRole('textbox', { name: /^(环境|Environment)$/ })
  await expect(field).toBeVisible()
  await field.scrollIntoViewIfNeeded()
  return field
}

async function checkSaved(page: Page, initial: boolean) {
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const settings = await window.api.settings.get()
        return {
          applied: settings.cursorSystemCaEnvDefaultedOnWindows,
          cursor: settings.agentDefaultEnv?.cursor
        }
      })
    )
    .toEqual({
      applied: true,
      cursor: { MONICA_TEST_KEEP: 'yes', ...(initial ? { NODE_USE_SYSTEM_CA: '1' } : {}) }
    })
}

const inspect = '首次打开智能体设置，展开 Cursor 的环境'
const remove = '删除系统证书变量，保留原有测试变量并移开焦点'
const reopen = '退出后重启，在 Cursor 设置中重新查看环境'
const ids = ['M117/ca/deleted']

test(
  'M117-01 · Windows 上删除 Cursor 默认系统证书变量，重启后仍保留个人选择',
  {
    annotation: [
      ...pointNotes('M117', { 'ca/deleted': [inspect, remove, reopen] }),
      { type: '场景', description: '首次加载后删除默认项，确认重启不再补回。' },
      { type: '环境', description: '本机重启' },
      {
        type: '前提',
        description:
          '隔离 Windows 配置已完成引导，仅有一个 Cursor 测试变量，用临时命令文件提供安装检测。'
      },
      {
        type: '范围',
        description:
          '检查设置页和主进程在退出前后的值。不启动真实 Cursor，未验证企业证书链、聊天回复或旧版小写变量。'
      }
    ]
  },
  async ({ shell }, info) => {
    const first = shell.page
    const before = await evidence(first, info)
    const keep = 'MONICA_TEST_KEEP=yes'
    try {
      const field = await openCursor(first)
      await before.check(
        inspect,
        '自动添加 NODE_USE_SYSTEM_CA=1，原有测试变量仍在。',
        field,
        async () => {
          await checkSaved(first, true)
          expect((await field.inputValue()).split(/\s+/).sort()).toEqual([
            keep,
            'NODE_USE_SYSTEM_CA=1'
          ])
          return '设置和主进程均有 NODE_USE_SYSTEM_CA=1 和原测试变量。'
        },
        ids
      )
      await before.check(
        remove,
        '只有原有测试变量，修改已保存。',
        field,
        async () => {
          await field.fill(keep)
          await field.press('Tab')
          await checkSaved(first, false)
          await expect(field).toHaveValue(keep)
          return '主进程已保存删除结果，设置中仅保留原测试变量。'
        },
        ids
      )
    } finally {
      await before.close()
    }
    const page = await shell.restart()
    const after = await evidence(page, info)
    try {
      const field = await openCursor(page)
      await after.check(
        reopen,
        '仍只显示原有测试变量，默认项没有被补回。',
        field,
        async () => {
          await checkSaved(page, false)
          await expect(field).toHaveValue(keep)
          return '新进程和 Cursor 设置均只保留 MONICA_TEST_KEEP=yes。'
        },
        ids
      )
    } finally {
      await after.close()
    }
  }
)
