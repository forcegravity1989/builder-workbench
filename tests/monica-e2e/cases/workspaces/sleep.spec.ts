import { test, evidence } from '../../support/evidence'
import { prepareSleep } from '../../support/sleep'

test(
  'M039-02 · 从卡片休眠工作树',
  {
    annotation: [
      { type: '模块', description: '工作区与版本侧栏 / 工作树卡片' },
      { type: '改动类型', description: 'Orca 原生改造' },
      {
        type: '场景',
        description:
          '休眠「校对文稿」只释放它的终端，主工作树的终端继续运行，文稿分支和提交都保留。'
      },
      {
        type: '改动依据',
        description:
          'Monica 在工作树卡片上提供快捷操作，同步后仍需保留休眠入口及其效果（#1151，f017374）。'
      },
      { type: '环境', description: '双工作树终端' },
      {
        type: '前提',
        description: '临时 Git 仓库有主工作树和普通工作树「校对文稿」，本机可启动终端。'
      },
      {
        type: '范围',
        description: '仅验证卡片快捷休眠。未覆盖右键菜单、远程终端、运行中任务及唤醒。'
      }
    ]
  },
  async ({ workbenchPage, seededRepoPath }, info) => {
    const workspace = await prepareSleep(workbenchPage, seededRepoPath)
    const proof = await evidence(workbenchPage, info)
    try {
      await proof.check(
        '打开主工作树',
        '主工作树已绑定运行中的本机终端。',
        workspace.main,
        workspace.baseline
      )
      await proof.check(
        '打开工作树并悬停卡片',
        '两棵工作树各自的终端同时运行，卡片显示休眠按钮。',
        workspace.card,
        workspace.ready
      )
      await proof.check(
        '点击快捷休眠',
        '卡片变暗，仅该树的会话消失，主工作树原会话仍在，Git 工作树、分支和提交保持原样。',
        workspace.card,
        workspace.sleep
      )
    } finally {
      await proof.close()
    }
  }
)
