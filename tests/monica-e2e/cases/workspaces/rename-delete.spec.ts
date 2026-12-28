import { pointNotes } from '../../support/point-notes'
import { test, evidence } from '../../support/evidence'
import { prepareActions } from '../../support/card-actions'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { checkDeleteAction } from '../../support/card'

test(
  'M039-06 · 改名时隐藏快捷删除，取消改名后恢复',
  {
    annotation: [
      ...pointNotes('M039', { 'delete/rename': ['双击标题进入改名', '按 Esc 取消改名'] }),
      {
        type: '场景',
        description: '双击「审阅草稿」改名时看不到快捷删除，按 Esc 退出后又能看到。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '临时 Git 项目有主工作树和普通工作树「审阅草稿」，使用默认卡片。'
      },
      {
        type: '范围',
        description: '只检查改名期间的删除入口，未执行删除或模拟删除中、主机不可达。'
      }
    ]
  },
  async ({ workbenchPage, seededRepoPath }, info) => {
    const workspace = await prepareActions(workbenchPage, seededRepoPath)
    const { card, title, editor, remove } = workspace
    const proof = await evidence(workbenchPage, info)
    try {
      await proof.check('悬停改名前的卡片', '普通工作树卡片显示快捷删除按钮。', card, () =>
        checkDeleteAction(card, true)
      )
      await proof.check(
        '双击标题进入改名',
        '改名框获得焦点，悬停时没有删除按钮。',
        card,
        async () => {
          await title.dblclick()
          await expect(editor).toBeFocused()
          await expect(editor).toHaveValue('审阅草稿')
          await editor.hover()
          await expect(remove).toHaveCount(0)
          await expect(editor).toBeFocused()
          return `改名框正在编辑「${await editor.inputValue()}」，删除按钮数量为 ${await remove.count()}。`
        },
        ['M039/delete/rename']
      )
      await proof.check(
        '按 Esc 取消改名',
        '恢复原标题和快捷删除按钮。',
        card,
        async () => {
          await editor.press('Escape')
          await expect(editor).toHaveCount(0)
          await expect(title).toHaveText('审阅草稿')
          return checkDeleteAction(card, true)
        },
        ['M039/delete/rename']
      )
    } finally {
      await proof.close()
    }
  }
)
