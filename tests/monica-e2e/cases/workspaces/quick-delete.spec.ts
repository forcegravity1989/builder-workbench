import { test, evidence } from '../../support/evidence'
import { prepareCard, checkDeleteAction } from '../../support/card'

test(
  'M039-03 · 只有普通工作树卡片提供快捷删除',
  {
    annotation: [
      { type: '模块', description: '工作区与版本侧栏 / 工作树卡片' },
      { type: '改动类型', description: 'Orca 原生改造' },
      {
        type: '场景',
        description: '直接悬停「审阅草稿」就能看到删除按钮，移到主工作树时只有其他快捷操作。'
      },
      {
        type: '改动依据',
        description: 'Monica 取消快捷删除的修饰键要求，同时保留主工作树保护（#656，59dc3c4b854）。'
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
        () => checkDeleteAction(workspace.card, true)
      )
      await proof.check(
        '悬停主工作树',
        '主工作树显示休眠等快捷操作，没有删除按钮。',
        workspace.main,
        () => checkDeleteAction(workspace.main, false)
      )
    } finally {
      await proof.close()
    }
  }
)
