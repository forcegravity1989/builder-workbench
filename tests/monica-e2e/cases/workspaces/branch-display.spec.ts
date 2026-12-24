import { test, evidence } from '../../support/evidence'
import { prepareCard } from '../../support/card'

test(
  'M039-01 · 开关分支名，工作树标题始终只出现一次',
  {
    annotation: [
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description:
          '新用户打开工作区选项，使用默认极简卡片。普通工作树名为「审阅草稿」，分支名与标题不同。'
      },
      {
        type: '范围',
        description: '仅检查分支显示和标题。未检查悬停、聚焦、固定、休眠、删除及受限状态。'
      }
    ]
  },
  async ({ workbenchPage, seededRepoPath }, info) => {
    const workspace = await prepareCard(workbenchPage, seededRepoPath)
    const proof = await evidence(workbenchPage, info)
    try {
      await workspace.start()
      await proof.check('打开分支显示', '卡片显示分支名，标题只有一处。', workspace.card, () =>
        workspace.display(true)
      )
      await proof.check('关闭分支显示', '只隐藏分支名，标题保留一处。', workspace.card, () =>
        workspace.display(false)
      )
      await proof.check('重新显示分支', '原分支名恢复，标题仍只有一处。', workspace.card, () =>
        workspace.display(true)
      )
    } finally {
      await proof.close()
    }
  }
)
