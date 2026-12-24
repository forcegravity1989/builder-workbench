import { test, evidence } from '../../support/evidence'
import { prepareSleep } from '../../support/sleep'

test(
  'M039-02 · 快捷休眠释放终端，保留原工作树和提交',
  {
    annotation: [
      { type: '环境', description: '本机终端' },
      { type: '前提', description: '临时 Git 仓库有一棵普通工作树「校对文稿」，本机可启动终端。' },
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
        '打开工作树并悬停卡片',
        '本机终端正在运行，卡片显示休眠按钮。',
        workspace.card,
        workspace.ready
      )
      await proof.check(
        '点击快捷休眠',
        '卡片变暗，终端会话消失，Git 工作树、分支和提交保持原样。',
        workspace.card,
        workspace.sleep
      )
    } finally {
      await proof.close()
    }
  }
)
