import { test, evidence } from '../../support/evidence'
import { prepareCard } from '../../support/card'

test(
  'M039-01 · 工作树和卡片标题不重复显示',
  {
    annotation: [
      { type: '模块', description: '工作区与版本侧栏 / 工作树卡片' },
      { type: '改动类型', description: 'Orca 同步回归修复' },
      {
        type: '场景',
        description: '打开有两棵工作树的项目，侧栏里每棵树只有一张卡片，卡片上的名字只写一次。'
      },
      {
        type: '改动依据',
        description: '同步 Orca 后曾出现卡片标题重复，防止同一问题再次出现（#1151，f017374）。'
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
        workspace.verify
      )
    } finally {
      await proof.close()
    }
  }
)
