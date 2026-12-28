import { pointNotes } from '../../support/point-notes'
import { test, evidence } from '../../support/evidence'
import { prepareCard } from '../../support/card'

test(
  'M039-01 · 打开工作树列表，每棵工作树只显示一张卡片、一个标题',
  {
    annotation: [
      ...pointNotes('M039', { 'title/default': '查看工作树列表' }),
      {
        type: '场景',
        description: '打开有两棵工作树的项目，侧栏里每棵树只有一张卡片，卡片上的名字只写一次。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '临时 Git 项目含主工作树和普通工作树「审阅草稿」，使用默认卡片。'
      },
      { type: '范围', description: '检查默认侧栏，未切换分支名显示或测试其他布局。' }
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
    } finally {
      await proof.close()
    }
  }
)
