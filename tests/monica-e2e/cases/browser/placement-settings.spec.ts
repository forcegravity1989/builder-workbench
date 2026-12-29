import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { attachRepoAndOpenTerminal } from '../../../e2e/desktop/electron-fixtures/orca-restart'
import { pointNotes } from '../../support/point-notes'
import { evidence } from '../../support/evidence'
import { test as base, placement } from '../../support/browser-placement'
import { withRestart, type RestartShell } from '../../support/restart'

async function controls(page: Page) {
  await page.evaluate(() => {
    const state = window.__store!.getState()
    state.openSettingsTarget({ pane: 'browser', repoId: null })
    state.openSettingsPage()
  })
  const group = page.getByRole('radiogroup', {
    name: /^(链接与预览展示方式|Links & previews layout)$/i
  })
  await expect(group).toBeVisible()
  const split = group.getByRole('radio', { name: /^(分屏展示|Split pane)$/i })
  const current = group.getByRole('radio', { name: /^(当前窗格展示|Current pane)$/i })
  return {
    group,
    split,
    async verify(side: boolean) {
      await expect(split).toHaveAttribute('aria-checked', String(side))
      await expect(current).toHaveAttribute('aria-checked', String(!side))
      await expect
        .poll(() =>
          page.evaluate(async () => {
            const settings = await window.api.settings.get()
            return [settings.openLinksInAppPlacement, settings.openLinksAndPreviewsInSideTab]
          })
        )
        .toEqual([side ? 'split' : 'tab', side])
      return `设置中选中「${side ? '分屏展示' : '当前窗格展示'}」，主进程读回两项设置一致。`
    },
    async close() {
      await page.evaluate(() => window.__store!.getState().closeSettingsPage())
      await expect(group).toBeHidden()
    }
  }
}

for (const [id, key, start] of [
  ['16', 'off', '旧开关关闭，未保存新版展示方式'],
  ['17', 'on', '旧开关开启，未保存新版展示方式'],
  ['18', 'conflict', '旧开关关闭，新版字段仍为分屏']
] as const) {
  const restart = key === 'off'
  const condition = `preference/${key}`
  const inspect = '升级后查看展示方式'
  const open = '从常用链接打开项目手册'
  const select = '在浏览器设置中改选分屏展示'
  const restored = '重启后查看展示方式'
  const reopen = '重启后从常用链接打开项目手册'
  const bindings: Record<string, string[]> = { [condition]: [inspect, open] }
  if (restart) {
    bindings['preference/restart'] = [select, restored, reopen]
  }
  const result = restart
    ? '手册先在当前窗格打开，改选分屏并重启后在右侧打开'
    : `升级后手册在${key === 'on' ? '右侧新窗格' : '当前窗格'}打开`
  const test = base.extend<{ shell: RestartShell }>({
    shell: async ({ projects }, provideFixture, info) => {
      await withRestart(
        info,
        async (shell) => {
          await attachRepoAndOpenTerminal(shell.page, projects.A)
          await provideFixture(shell)
        },
        (dir: string) => {
          const file = path.join(dir, 'orca-data.json')
          const profile: { settings: Record<string, unknown> } = JSON.parse(
            readFileSync(file, 'utf8')
          )
          profile.settings.openLinksAndPreviewsInSideTab = key === 'on'
          if (key === 'conflict') {
            profile.settings.openLinksInAppPlacement = 'split'
          } else {
            delete profile.settings.openLinksInAppPlacement
          }
          writeFileSync(file, JSON.stringify(profile))
        }
      )
    },
    workbenchPage: async ({ shell }, provideFixture) => provideFixture(shell.page)
  })
  test(
    `M096-${id} · ${start}，${result}`,
    {
      annotation: [
        ...pointNotes('M096', bindings),
        { type: '场景', description: '使用旧版配置启动，核对设置选项和常用链接实际位置。' },
        { type: '前提', description: `本机隔离项目只有一个终端窗格。${start}。` },
        { type: '环境', description: '本机工作树' },
        {
          type: '范围',
          description: '使用旧版字段构造配置，实测当前版本加载。未运行旧版程序或强退恢复。'
        }
      ]
    },
    async ({ shell, manual }, info) => {
      for (const afterRestart of restart ? [false, true] : [false]) {
        if (afterRestart) {
          await shell.restart()
        }
        const page = shell.page
        const proof = await evidence(page, info)
        const side = key === 'on' || afterRestart
        const ids = [afterRestart ? 'M096/preference/restart' : `M096/${condition}`]
        try {
          const setting = await controls(page)
          await proof.check(
            afterRestart ? restored : inspect,
            `已选中${side ? '分屏展示' : '当前窗格展示'}。`,
            setting.group,
            () => setting.verify(side),
            ids
          )
          await setting.close()
          const browser = await placement(
            page,
            side ? 'loadedSplit' : 'default',
            manual.url,
            afterRestart ? 'existing' : 'add'
          )
          await proof.check(
            afterRestart ? '重启后展开常用链接' : '展开常用链接',
            '单窗格的终端仍在，列表显示项目手册。',
            browser.panel,
            browser.prepare
          )
          await proof.check(
            afterRestart ? reopen : open,
            `项目手册在${side ? '右侧新窗格' : '当前窗格'}显示，原终端保留。`,
            browser.web,
            () => browser.open(manual.heading),
            ids
          )
          if (restart && !afterRestart) {
            await proof.check(
              '关闭手册并回到原终端',
              '工作树中不再有网页标签，原终端在原窗格显示。',
              browser.terminal,
              async () => {
                await page.evaluate(() => {
                  const state = window.__store!.getState()
                  const tabs = state.browserTabsByWorktree[state.activeWorktreeId!] ?? []
                  if (tabs.length !== 1 || state.activeBrowserTabId !== tabs[0].id) {
                    throw new Error('当前标签不是刚打开的唯一手册')
                  }
                  state.closeBrowserTab(tabs[0].id)
                })
                await expect
                  .poll(() =>
                    page.evaluate(() => {
                      const state = window.__store!.getState()
                      return state.browserTabsByWorktree[state.activeWorktreeId!] ?? []
                    })
                  )
                  .toHaveLength(0)
                return browser.returnToTerminal()
              }
            )
            const next = await controls(page)
            await proof.check(
              select,
              '原选项为当前窗格，选择分屏后显示并保存新值。',
              next.group,
              async () => {
                await next.verify(false)
                await next.split.click()
                return next.verify(true)
              },
              ['M096/preference/restart']
            )
            await next.close()
          }
        } finally {
          await proof.close()
        }
      }
    }
  )
}
