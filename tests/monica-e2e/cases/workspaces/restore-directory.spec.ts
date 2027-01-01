import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { dismissSetupScriptPrompts } from '../../../e2e/workspaces/sidebar/sidebar-setup-prompt'
import { evidence } from '../../support/evidence'
import { prepareReveal } from '../../support/reveal-current'
import { versionRestart } from '../../support/version-restart'
import { notes } from '../../support/version-projects'

const test = versionRestart()
const confirm = '选择调整并显示，找回季度计划'
const restart = '正常退出再重开，查看版本目录里的季度计划'
const keys = ['M041/persist/on']

test(
  'M041-04 · 用显示当前项找回隐藏的季度计划，重启后版本目录仍显示原工作区',
  notes(
    'M041',
    { 'persist/on': [confirm, restart] },
    '在隐藏目录时定位当前项，确认调整，重启读回同一工作树。',
    '本机项目 v8.7 绑定未固定的季度计划，另有主工作树。',
    '核对由定位命令恢复的目录和绑定，未切换主机。'
  ),
  async ({ shell, seededRepoPath }, info) => {
    const ui = await prepareReveal(shell.page, seededRepoPath, false)
    const before = await evidence(shell.page, info)
    let id: string | null = null
    try {
      await before.check('打开季度计划', '当前工作树在版本目录中。', ui.sidebar, ui.prepare)
      id = await shell.page.evaluate(() => window.__store!.getState().activeWorktreeId)
      expect(id).toBeTruthy()
      await before.check('隐藏版本目录', '计划卡片消失。', ui.sidebar, ui.hidden)
      await before.check('点击显示当前项', '弹窗询问是否调整。', ui.dialog, ui.ask)
      await before.check(confirm, '目录恢复，定位并高亮原工作树。', ui.sidebar, ui.confirm, keys)
    } finally {
      await before.close()
    }
    const page = await shell.restart()
    await dismissSetupScriptPrompts(page)
    const after = await evidence(page, info)
    const directory = page.locator('[data-workbench-version-section]')
    try {
      await after.check(
        restart,
        '目录仍开启，原卡片仍在 v8.7 目录下。',
        directory,
        async () => {
          await expect(directory).toBeVisible()
          const row = directory.locator(`[role=option][data-worktree-id="${id}"]`)
          await expect(row).toBeInViewport()
          await expect(row).toContainText('季度计划')
          const saved = await row.evaluate(async (el) => {
            const tree = window
              .__store!.getState()
              .getKnownWorktreeById(el.getAttribute('data-worktree-id')!)
            return {
              show: (await window.api.settings.get()).workbenchShowVersionDirectory,
              version: tree?.workbenchVersionBinding?.version
            }
          })
          expect(saved).toEqual({ show: true, version: 'v8.7' })
          return `目录开启为 ${saved.show}，绑定版本为 ${saved.version}，卡片显示「${await row.innerText()}」。`
        },
        keys
      )
    } finally {
      await after.close()
    }
  }
)
