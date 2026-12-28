import { pointNotes } from '../../support/point-notes'
import { test, evidence } from '../../support/evidence'
import { prepareCard, checkDeleteAction } from '../../support/card'

test(
  'M039-03 · 悬停工作树卡片，普通工作树显示删除按钮，主工作树不显示',
  {
    annotation: [
      ...pointNotes('M039', { 'delete/hover': '悬停普通工作树', 'delete/main': '悬停主工作树' }),
      {
        type: '场景',
        description: '直接悬停「审阅草稿」就能看到删除按钮，移到主工作树时只有其他快捷操作。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '临时 Git 项目的主工作树和普通工作树「审阅草稿」使用默认卡片。'
      },
      {
        type: '范围',
        description:
          '只检查悬停入口，不执行删除。未覆盖键盘聚焦、右键菜单、改名中、删除中或主机不可达。'
      }
    ]
  },
  async ({ workbenchPage, seededRepoPath }, info) => {
    const workspace = await prepareCard(workbenchPage, seededRepoPath)
    const proof = await evidence(workbenchPage, info)
    try {
      await proof.check(
        '悬停普通工作树',
        '无需按修饰键，「审阅草稿」的删除按钮可见且可点击。',
        workspace.card,
        () => checkDeleteAction(workspace.card, true),
        ['M039/delete/hover']
      )
      await proof.check(
        '悬停主工作树',
        '主工作树显示休眠等快捷操作，没有删除按钮。',
        workspace.main,
        () => checkDeleteAction(workspace.main, false),
        ['M039/delete/main']
      )
    } finally {
      await proof.close()
    }
  }
)
