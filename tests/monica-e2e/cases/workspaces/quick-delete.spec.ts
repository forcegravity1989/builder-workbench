import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { projectTest } from '../../support/project-links'
import { pointNotes } from '../../support/point-notes'
import { evidence } from '../../support/evidence'
import { checkDeleteAction, hoverActions, prepareCard } from '../../support/card'
import { expect } from '../../../e2e/app-fixtures/workbench-app'

function git(repo: string, ...args: string[]) {
  return execFileSync('git', ['-C', repo, ...args], { windowsHide: true, encoding: 'utf8' }).trim()
}
const secondary = (repo: string) => path.join(path.dirname(repo), 'secondary')
const test = projectTest.extend({
  minimumSeededWorktreeCount: 2,
  seededRepoPath: async ({ projects }, provideFixture) => {
    git(
      projects.A,
      'worktree',
      'add',
      '-b',
      'workbench-e2e-secondary',
      secondary(projects.A),
      'HEAD'
    )
    await provideFixture(projects.A)
  }
})
const open = '在「审阅草稿」卡片上点击删除'
const cancel = '取消删除，返回工作树列表'
const remove = '再次删除「审阅草稿」，这次确认删除'
test(
  'M039-03 · 悬停时只有普通工作树可删除，先取消再确认后保留主工作树',
  {
    annotation: [
      ...pointNotes('M039', {
        'delete/hover': '悬停普通工作树',
        'delete/main': '悬停主工作树',
        'delete/confirm': [open, cancel],
        'delete/remove': remove
      }),
      { type: '场景', description: '悬停两张卡片核对删除入口，先取消，再确认只移除「审阅草稿」。' },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '独立临时项目中有主工作树和无改动的「审阅草稿」，使用默认卡片和删除设置。'
      },
      {
        type: '范围',
        description:
          '核对侧栏、磁盘目录和 Git 工作树列表，未验聚焦、右键、改名中、删除中、强制删除或远端操作。'
      }
    ]
  },
  async ({ workbenchPage: page, seededRepoPath: repo, projects }, info) => {
    expect(repo).toBe(projects.A)
    const { main, card, sidebar, verify } = await prepareCard(page, repo)
    const rows = () =>
      git(repo, 'worktree', 'list', '--porcelain')
        .split(/\r?\n/)
        .filter((line) => line.startsWith('worktree '))
    const initial = rows()
    expect(initial).toHaveLength(2)
    expect(initial[1]).toBe(`worktree ${secondary(repo).replaceAll('\\', '/')}`)
    const head = git(repo, 'rev-parse', 'HEAD')
    const button = card.getByRole('button', { name: /^(删除工作区|Delete workspace)$/i })
    const dialog = page
      .locator('[role=dialog],[role=alertdialog]')
      .filter({ hasText: /审阅草稿|workbench-e2e-secondary/ })
    const ask = async () => {
      await hoverActions(card, button)
      await button.click()
      await expect(dialog).toBeVisible()
      expect(rows()).toEqual(initial)
    }
    const proof = await evidence(page, info)
    try {
      await proof.check(
        '悬停普通工作树',
        '无需按修饰键，「审阅草稿」的删除按钮可见且可点击。',
        card,
        () => checkDeleteAction(card, true),
        ['M039/delete/hover']
      )
      await proof.check(
        '悬停主工作树',
        '主工作树显示休眠等快捷操作，没有删除按钮。',
        main,
        () => checkDeleteAction(main, false),
        ['M039/delete/main']
      )
      await proof.check(
        open,
        '先弹出确认框，两棵树都还在。',
        dialog,
        async () => {
          await ask()
          return '弹窗显示目标工作树，Git 仍登记两棵工作树。'
        },
        ['M039/delete/confirm']
      )
      await proof.check(
        cancel,
        '两张卡片和目标目录都保留。',
        sidebar,
        async () => {
          await dialog.getByRole('button', { name: /^(取消|Cancel)$/i }).click()
          await expect(dialog).toBeHidden()
          await verify()
          expect(rows()).toEqual(initial)
          expect(existsSync(secondary(repo))).toBe(true)
          return '取消后仍可见两张卡片，目录和 Git 登记均保留。'
        },
        ['M039/delete/confirm']
      )
      await proof.check(
        remove,
        '仅「审阅草稿」从侧栏、Git 和磁盘移除。',
        sidebar,
        async () => {
          await ask()
          await dialog
            .getByRole('button', {
              name: /^(删除|删除工作区|删除工作树|Delete|Delete workspace|Delete worktree)$/i
            })
            .click()
          await expect(card).toHaveCount(0)
          await expect(main).toBeVisible()
          await expect.poll(rows).toEqual([initial[0]])
          await expect.poll(() => existsSync(secondary(repo))).toBe(false)
          expect(git(repo, 'rev-parse', 'HEAD')).toBe(head)
          return '侧栏与 Git 均只剩主工作树，原提交未变，目标目录已移除。'
        },
        ['M039/delete/remove']
      )
    } finally {
      await proof.close()
    }
  }
)
