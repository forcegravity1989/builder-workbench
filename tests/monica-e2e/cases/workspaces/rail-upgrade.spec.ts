import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { attachRepoAndOpenTerminal } from '../../../e2e/desktop/electron-fixtures/orca-restart'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { projectTest } from '../../support/project-links'
import { withRestart, type RestartShell } from '../../support/restart'
import { handleStatusNotice } from '../../support/status-notice'

type Flags = {
  workspaceDir?: string
  experimentalAppRail?: boolean
  experimentalActivityCenter?: boolean
  workbenchLeftNavigationMigrated?: boolean
}

function profile(file: string): { settings: Flags } {
  return JSON.parse(readFileSync(file, 'utf8'))
}

function legacy(file: string, rail?: boolean, activity?: boolean, workspaceDir?: string) {
  const seed = profile(file)
  expect(seed.settings.workbenchLeftNavigationMigrated).toBeUndefined()
  Object.assign(seed.settings, {
    ...(workspaceDir ? { workspaceDir } : {}),
    theme: 'dark',
    experimentalAppRail: rail,
    experimentalActivityCenter: activity
  })
  writeFileSync(file, JSON.stringify(seed))
  const saved = profile(file).settings
  expect(saved.experimentalAppRail).toBe(rail)
  expect(saved.experimentalActivityCenter).toBe(activity)
  expect(saved.workbenchLeftNavigationMigrated).toBeUndefined()
}

function flags(rail: boolean, activity: boolean) {
  return {
    experimentalAppRail: rail,
    experimentalActivityCenter: activity,
    workbenchLeftNavigationMigrated: true
  }
}

async function inspect(page: Page, rail: boolean, activity: boolean) {
  await expect
    .poll(() => page.evaluate(() => window.api.settings.get()))
    .toMatchObject({
      ...flags(rail, activity),
      theme: 'dark'
    })
  const panel = page.locator(rail ? '[data-workbench-rail]' : '.workbench-footer-viewport')
  await expect(panel).toBeInViewport()
  await expect(page.locator('[data-workbench-rail]')).toHaveCount(rail ? 1 : 0)
  await expect(panel.getByRole('button', { name: '项目墙', exact: true })).toBeInViewport()
  const inbox = page.locator('[data-app-rail-item="activity"]')
  await (activity ? expect(inbox).toBeInViewport() : expect(inbox).toHaveCount(0))
  return `项目墙在${rail ? '左侧独立栏' : '列表底部'}，活动入口 ${await inbox.count()} 个。主进程读回应用栏${rail ? '开' : '关'}、活动中心${activity ? '开' : '关'}，已标记迁移，旧档深色主题保留。`
}

const cases = [
  { id: '05', key: 'missing', label: '未记两个开关', rail: undefined, activity: undefined },
  { id: '06', key: 'off', label: '两个开关都关闭', rail: false, activity: false },
  { id: '07', key: 'activity', label: '只关闭活动中心', rail: true, activity: false },
  { id: '08', key: 'rail', label: '只关闭应用栏', rail: false, activity: true },
  { id: '09', key: 'both', label: '两个开关都开启', rail: true, activity: true }
]

for (const scenario of cases) {
  const safeDirectory = scenario.key === 'off'
  const savedDirectory = '重启后核对原工作区位置'
  const save = scenario.key === 'off' || scenario.key === 'activity'
  const keepRail = scenario.key === 'activity'
  const saveKey = keepRail ? 'saveActivity' : 'saveRail'
  const activityChoice = keepRail ? 'rail/activity' : 'rail/rail'
  const change = keepRail ? '在实验性设置中只关闭活动中心' : '在实验性设置中关闭应用栏'
  const open = '首次打开旧配置并查看左侧导航'
  const again = '退出后重启原配置并查看导航'
  const test = projectTest.extend<{ session: { shell: RestartShell; file: string } }>({
    session: async ({ browserName }, provideFixture, info) => {
      expect(browserName).toBe('chromium')
      let file = ''
      await withRestart(
        info,
        async (shell) => provideFixture({ shell, file }),
        (dir) => {
          file = path.join(dir, 'orca-data.json')
          legacy(
            file,
            scenario.rail,
            scenario.activity,
            safeDirectory ? path.join(dir, 'original-workspaces') : undefined
          )
        }
      )
    },
    workbenchPage: async ({ session }, provideFixture) => provideFixture(session.shell.page)
  })
  test(
    `M036-${scenario.id} · 旧档${scenario.label}，升级后两项都开启${save ? (keepRail ? '，重启保留单独关闭活动中心的选择' : '，重启保留关闭应用栏的选择') : ''}`,
    {
      annotation: [
        ...pointNotes(
          'M036',
          {
            [`upgrade/${scenario.key}`]: open,
            ...(save ? { [`upgrade/${saveKey}`]: [open, change, again] } : {})
          },
          {
            ...(safeDirectory ? { M003: { 'protect/safe': [open, savedDirectory] } } : {}),
            M151: {
              'rail/migration': open,
              ...(save ? { [activityChoice]: [open, change, again] } : {})
            }
          }
        ),
        {
          type: '场景',
          description: save
            ? '确认升级时双开，手动修改后退出，再从同一配置启动。'
            : '确认首次加载旧配置时两项入口同时出现。'
        },
        { type: '环境', description: '本机工作树' },
        {
          type: '前提',
          description: `隔离旧档${scenario.label}，已完成引导，主题为深色，没有左侧导航迁移标记。`
        },
        {
          type: '范围',
          description: save
            ? '核对主窗口、退出后配置和重启读回，未验强退恢复。'
            : '仅验首次升级的主窗口和主进程设置，未验重启。'
        }
      ]
    },
    async ({ session, projects }, info) => {
      const { shell, file } = session
      const page = shell.page
      await handleStatusNotice(page)
      const before = await evidence(page, info)
      const saving = save ? [`M036/upgrade/${saveKey}`, `M151/${activityChoice}`] : []
      try {
        await before.check(
          open,
          '项目墙和活动入口都在左栏，两个开关开启，原主题保留。',
          page.locator('[data-workbench-rail]'),
          async () => {
            const summary = await inspect(page, true, true)
            if (!safeDirectory) {
              return summary
            }
            const initial = await page.evaluate(
              async () => (await window.api.settings.get()).workspaceDir
            )
            expect(initial).toBe(path.join(path.dirname(file), 'original-workspaces'))
            return `${summary} 自选目录仍是 original-workspaces。`
          },
          [
            `M036/upgrade/${scenario.key}`,
            'M151/rail/migration',
            ...saving,
            ...(safeDirectory ? ['M003/protect/safe'] : [])
          ]
        )
        if (!save) {
          return
        }
        await attachRepoAndOpenTerminal(page, projects.A)
        await page
          .locator('[data-workbench-rail]')
          .getByRole('button', { name: '版本工作区', exact: true })
          .click()
        await expect(page.locator('[data-worktree-sidebar-container]')).toBeInViewport()
        const settings = page.locator('[data-settings-sidebar]')
        const appRail = page.getByRole('switch', { name: /^(切换应用栏|Toggle app rail)$/i })
        const activity = page.getByRole('switch', {
          name: /^(切换活动中心|Toggle Activity Center)$/i
        })
        const target = keepRail ? activity : appRail
        await before.check(
          change,
          keepRail ? '应用栏仍开启，活动中心关闭。' : '应用栏和活动中心都关闭。',
          target,
          async () => {
            await page
              .locator('[data-workbench-rail]')
              .getByRole('button', { name: /^(设置|Settings)$/i })
              .click()
            await settings.getByRole('button', { name: /^(实验性|Experimental)$/i }).click()
            await expect(appRail).toBeChecked()
            await expect(activity).toBeChecked()
            await target.click()
            await expect(appRail).toBeChecked({ checked: keepRail })
            await expect(activity).not.toBeChecked()
            return `应用栏选中为 ${await appRail.isChecked()}，活动中心选中为 ${await activity.isChecked()}。`
          },
          saving
        )
        await settings.getByRole('button', { name: /^(返回应用|Back to app)$/i }).click()
        await inspect(page, keepRail, false)
      } finally {
        await before.close()
      }
      const next = await shell.restart(() => {
        const saved = profile(file).settings
        if (safeDirectory) {
          expect(saved.workspaceDir).toBe(path.join(path.dirname(file), 'original-workspaces'))
        }
        expect(saved).toMatchObject(flags(keepRail, false))
        return {
          rail: saved.experimentalAppRail,
          activity: saved.experimentalActivityCenter,
          migrated: saved.workbenchLeftNavigationMigrated
        }
      })
      const after = await evidence(next, info)
      try {
        if (safeDirectory) {
          await after.check(
            savedDirectory,
            '旧档自选的安全工作区位置在退出时写回，重启仍为原目录。',
            next.locator('.workbench-footer-viewport'),
            async () => {
              const current = await next.evaluate(
                async () => (await window.api.settings.get()).workspaceDir
              )
              expect(current).toBe(path.join(path.dirname(file), 'original-workspaces'))
              return '退出时的配置和重启读回值一致，仍为 original-workspaces。未验安装目录冲突。'
            },
            ['M003/protect/safe']
          )
        }
        await after.check(
          again,
          keepRail
            ? '左栏仍显示项目墙，活动入口消失。'
            : '项目墙仍在列表底部，独立栏与活动入口消失。',
          next.locator(keepRail ? '[data-workbench-rail]' : '.workbench-footer-viewport'),
          () => inspect(next, keepRail, false),
          saving
        )
      } finally {
        await after.close()
      }
    }
  )
}
