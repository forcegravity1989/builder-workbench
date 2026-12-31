import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { waitForSessionReady } from '../../../e2e/desktop/renderer-probes/store'
import { findPageByWindowKey } from '../../../e2e/golden-journeys/multi-window/multi-window-golden-assertions'
import {
  attachGitRepo,
  claimNewWindow,
  closeWindowByKey
} from '../../../e2e/golden-journeys/multi-window/multi-window-golden-steps'
import { dismissSetupScriptPrompts } from '../../../e2e/workspaces/sidebar/sidebar-setup-prompt'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { prepareReveal, revealTest } from '../../support/reveal-current'
import { withRestart, type RestartShell } from '../../support/restart'

const test = revealTest.extend<{ shell: RestartShell }>({
  shell: async ({ seededRepoPath, projects }, provideFixture, info) => {
    await withRestart(info, async (shell) => {
      await dismissSetupScriptPrompts(shell.page)
      const project = await attachGitRepo(shell.page, seededRepoPath)
      await attachGitRepo(shell.page, projects.B, 1)
      await shell.page.evaluate((primary) => {
        const state = window.__store!.getState()
        state.setActiveView('terminal')
        state.setGroupBy('repo')
        state.setActiveWorktree(primary)
      }, project.primaryWorktreeId)
      await provideFixture(shell)
    })
  },
  workbenchPage: async ({ shell }, provideFixture) => provideFixture(shell.page)
})
const hide = '在主窗口关闭版本目录'
const reopen = '重启后查看主窗口的两个项目'
const separate = '在独立项目窗口查看季度计划'
const dock = '在主窗口关闭应用栏，再查看独立项目窗口'
const options = '展开独立窗口的工作区选项'
const back = '关闭项目窗口，回到主窗口'
const control = /^(工作区选项|Workspace options)/i
const versionOption = /显示版本目录|Show version directory/i
const card = (id: string) => `[role=option][data-worktree-id="${id}"]`

test(
  'M041-03 · 隐藏版本目录后重启，季度计划只在独立项目窗口可见',
  {
    annotation: [
      ...pointNotes(
        'M041',
        {
          'persist/off': [hide, reopen],
          'project/scope': [reopen, separate],
          'project/menu': options,
          'project/return': back
        },
        { M036: { 'windows/project': [separate, dock] } }
      ),
      { type: '场景', description: '主窗口隐藏未固定的季度计划，在单独打开的项目里找到它。' },
      { type: '环境', description: '本机重启' },
      {
        type: '前提',
        description: '本机有两个项目。项目 A 除主工作树外还有一棵绑定版本的计划工作树。'
      },
      {
        type: '范围',
        description:
          '用桌面窗口命令打开和关闭项目 A，核对两个窗口里的卡片和选项。未验右键入口、跨机项目和重新开启目录后的重启。'
      }
    ]
  },
  async ({ shell, seededRepoPath }, info) => {
    const ui = await prepareReveal(shell.page, seededRepoPath, false)
    await ui.prepare()
    const { repo, plan, main, other } = await shell.page.evaluate(() => {
      const s = window.__store!.getState()
      const repo = s.activeRepoId!
      const main = s.worktreesByRepo[repo].find((w) => w.isMainWorktree)!.id
      const other = Object.entries(s.worktreesByRepo)
        .find(([id, items]) => id !== repo && items.some((w) => w.isMainWorktree))?.[1]
        .find((w) => w.isMainWorktree)?.id
      if (!other || !s.activeWorktreeId || s.activeWorktreeId === main) {
        throw new Error('需要两个项目和单独的计划工作树')
      }
      return { repo, plan: s.activeWorktreeId, main, other }
    })
    async function hidden() {
      const side = shell.page.locator('[data-sidebar-content-shell]:visible')
      await expect(side.locator(card(main))).toBeInViewport()
      await expect(side.locator(card(other))).toBeInViewport()
      await expect(side.locator('[data-workbench-version-section]')).toBeHidden()
      await expect(side.locator(card(plan))).toHaveCount(0)
      const state = await shell.page.evaluate((id) => {
        const s = window.__store!.getState()
        return {
          show: s.settings?.workbenchShowVersionDirectory,
          version: s.getKnownWorktreeById(id)?.workbenchVersionBinding?.version
        }
      }, plan)
      expect(state).toEqual({ show: false, version: 'v8.7' })
      return `两个项目的主工作树仍可见，季度计划仍绑定 ${state.version}，目录和计划卡片均隐藏。`
    }
    const first = await evidence(shell.page, info)
    try {
      await first.check(
        hide,
        '两个项目保留，未固定的季度计划随版本目录隐藏。',
        ui.sidebar,
        async () => {
          await shell.page.getByRole('button', { name: control }).click()
          const toggle = shell.page.getByRole('menuitemcheckbox', { name: versionOption })
          await expect(toggle).toBeChecked()
          await toggle.click()
          await expect(toggle).not.toBeChecked()
          await shell.page.keyboard.press('Escape')
          return hidden()
        },
        ['M041/persist/off']
      )
    } finally {
      await first.close()
    }
    const page = await shell.restart()
    await dismissSetupScriptPrompts(page)
    const sidebar = page.locator('[data-sidebar-content-shell]:visible')
    const proof = await evidence(page, info)
    try {
      await proof.check(reopen, '目录仍关闭，两个项目都在，计划没有被解绑。', sidebar, hidden, [
        'M041/persist/off',
        'M041/project/scope'
      ])
      const key = await claimNewWindow(page, { kind: 'project', hostId: 'local', repoId: repo })
      const child = await findPageByWindowKey(shell.app, key)
      await waitForSessionReady(child)
      const scope = child.locator(
        `[data-scoped-window-sidebar][data-project-window-repo-id="${repo}"]`
      )
      const view = await evidence(child, info)
      try {
        await view.check(
          separate,
          '导航在左侧，只列项目 A，主工作树和季度计划各一张，项目 B 不出现。',
          scope,
          async () => {
            await expect(child.locator('[data-workbench-rail]')).toBeInViewport()
            await expect(child.locator('.workbench-footer-viewport')).toHaveCount(0)
            await expect(scope.locator(card(main))).toBeInViewport()
            await expect(scope.locator(card(plan))).toBeInViewport()
            await expect(scope.locator(card(plan))).toContainText('季度计划')
            await expect(scope.locator(card(other))).toHaveCount(0)
            await expect(scope.locator('[data-workbench-version-section]')).toHaveCount(0)
            return '已找到项目 A 的主工作树和季度计划，未显示项目 B 和版本目录。'
          },
          ['M041/project/scope', 'M036/windows/project']
        )
        const menu = child.getByRole('menu').filter({ hasText: /分组依据|Group by/i })
        await view.check(
          options,
          '选项中可分组，没有版本目录开关。',
          menu,
          async () => {
            await child.getByRole('button', { name: control }).click()
            await expect(menu).toBeVisible()
            await expect(menu.getByRole('menuitemcheckbox', { name: versionOption })).toHaveCount(0)
            return '工作区选项已展开，未列出「显示版本目录」。'
          },
          ['M041/project/menu']
        )
        await child.keyboard.press('Escape')
        const footer = child.locator('.workbench-footer-viewport')
        await view.check(
          dock,
          '独立窗口的导航移到列表底部，仍只见项目 A 的主工作树和季度计划。',
          child.locator('[data-app-left-column]'),
          async () => {
            await page
              .locator('[data-workbench-rail]')
              .getByRole('button', { name: /^(设置|Settings)$/i })
              .click()
            const settings = page.locator('[data-settings-sidebar]')
            await settings.getByRole('button', { name: /^(实验性|Experimental)$/i }).click()
            const rail = page.getByRole('switch', { name: /^(切换应用栏|Toggle app rail)$/i })
            await expect(rail).toBeChecked()
            await rail.click()
            await expect(rail).not.toBeChecked()
            await settings.getByRole('button', { name: /^(返回应用|Back to app)$/i }).click()
            await expect(footer).toBeInViewport()
            await expect(child.locator('[data-workbench-rail]')).toHaveCount(0)
            await expect(scope.locator(card(main))).toBeInViewport()
            await expect(scope.locator(card(plan))).toContainText('季度计划')
            await expect(scope.locator(card(other))).toHaveCount(0)
            return '独立窗口显示底部导航，项目 A 的主工作树和季度计划仍在，项目 B 没有出现。'
          },
          ['M036/windows/project']
        )
      } finally {
        await view.close()
      }
      await proof.check(
        back,
        '两个项目重回主窗口，版本目录仍按原选择隐藏。',
        sidebar,
        async () => {
          await closeWindowByKey(shell.app, key)
          await expect.poll(() => child.isClosed()).toBe(true)
          return hidden()
        },
        ['M041/project/return']
      )
    } finally {
      await proof.close()
    }
  }
)
