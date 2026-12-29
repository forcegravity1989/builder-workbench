import { pointNotes } from '../../support/point-notes'
import { test, evidence } from '../../support/evidence'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { prepareCard } from '../../support/card'

test(
  'M039-01 · 打开工作树列表再开关分支名，卡片标题始终只有一个',
  {
    annotation: [
      ...pointNotes('M039', {
        'title/default': '查看工作树列表',
        'title/branchOn': '显示分支名',
        'title/branchOff': '隐藏分支名'
      }),
      {
        type: '场景',
        description: '打开有两棵工作树的项目，侧栏里每棵树只有一张卡片，卡片上的名字只写一次。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '临时 Git 项目含主工作树和普通工作树「审阅草稿」，使用默认卡片。'
      },
      { type: '范围', description: '在默认卡片切换分支显示设置，核对标题和分支。不验设置菜单。' }
    ]
  },
  async ({ workbenchPage, seededRepoPath }, info) => {
    const workspace = await prepareCard(workbenchPage, seededRepoPath)
    const proof = await evidence(workbenchPage, info)
    try {
      await proof.check(
        '查看工作树列表',
        '两棵工作树各显示一张卡片，每张只有一个标题。',
        workspace.sidebar,
        workspace.verify,
        ['M039/title/default']
      )
      for (const show of [true, false]) {
        await proof.check(
          show ? '显示分支名' : '隐藏分支名',
          show ? '审阅草稿显示真实分支，标题只有一个。' : '分支名消失，标题仍只有一个。',
          workspace.card,
          async () => {
            await workbenchPage.evaluate((show) => {
              const s = window.__store!.getState()
              const next = s.worktreeCardProperties.filter((v) => v !== 'branch')
              s.setWorktreeCardProperties(show ? [...next, 'branch'] : next)
            }, show)
            const branch = 'workbench-e2e-secondary'
            await (show
              ? expect(workspace.card).toContainText(branch)
              : expect(workspace.card).not.toContainText(branch))
            const name = workspace.card.locator('[data-worktree-title-inline-rename]')
            await expect(name).toHaveCount(1)
            await expect(name).toHaveText('审阅草稿')
            const text = await workspace.card.innerText()
            expect(text.split('审阅草稿')).toHaveLength(2)
            return text.replace(/\s+/g, ' ')
          },
          [show ? 'M039/title/branchOn' : 'M039/title/branchOff']
        )
      }
    } finally {
      await proof.close()
    }
  }
)
