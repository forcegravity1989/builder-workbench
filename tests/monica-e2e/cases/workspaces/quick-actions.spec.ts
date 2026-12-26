import { pointNotes } from '../../support/point-notes'
import { test, evidence } from '../../support/evidence'
import { hoverActions } from '../../support/card'
import { prepareActions } from '../../support/card-actions'
import { expect } from '../../../e2e/app-fixtures/workbench-app'

test(
  'M039-04 · 悬停卡片显示三项快捷操作，移开后恢复时间',
  {
    annotation: [
      ...pointNotes('M039', {
        'pin/hover': ['悬停卡片', '移开鼠标'],
        'sleep/hover': ['悬停卡片', '移开鼠标'],
        'delete/hover': '悬停卡片'
      }),
      {
        type: '场景',
        description: '悬停「审阅草稿」时固定、休眠和删除一起接替时间，移开后重新看到时间。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '临时 Git 项目有主工作树和普通工作树「审阅草稿」，普通工作树已有活动时间。'
      },
      {
        type: '范围',
        description:
          '验证悬停和移出时的鼠标命中与可见性。时间文字是否透出需看局部截图。未执行快捷操作或测试键盘聚焦。'
      }
    ]
  },
  async ({ workbenchPage, seededRepoPath }, info) => {
    const workspace = await prepareActions(workbenchPage, seededRepoPath)
    const { card, actions, pin, time, showTime } = workspace
    await workbenchPage.evaluate(
      async (id) => {
        const state = window.__store!.getState()
        const tree = state.getKnownWorktreeById(id)!
        await state.updateWorktreeMeta(
          id,
          { lastActivityAt: Date.now() - 600000 },
          { executionHostId: tree.hostId ?? 'local' }
        )
      },
      (await card.getAttribute('data-worktree-id'))!
    )
    const proof = await evidence(workbenchPage, info)
    try {
      await proof.check('将鼠标放在卡片外', '卡片右侧显示活动时间，快捷操作收起。', card, showTime)
      await proof.check(
        '悬停卡片',
        '固定、休眠和删除同时可用，时间位置响应快捷操作。',
        card,
        async () => {
          const sleep = actions.getByRole('button', { name: /^(休眠|Sleep)$/i })
          const remove = actions.getByRole('button', { name: /^(删除工作区|Delete workspace)$/i })
          await hoverActions(card, pin, sleep, remove)
          const labels = []
          for (const button of [pin, sleep, remove]) {
            labels.push(await button.getAttribute('aria-label'))
          }
          // 时间仍在布局中，核对时间位置上实际接收鼠标的元素。
          await expect
            .poll(() =>
              time.evaluate((slot) => {
                const rect = slot.getBoundingClientRect()
                const top = document.elementFromPoint(
                  rect.x + rect.width / 2,
                  rect.y + rect.height / 2
                )
                return Boolean(top?.closest('[data-worktree-card-quick-actions]'))
              })
            )
            .toBe(true)
          return `时间位置命中快捷操作，可点击的按钮为${labels.join('、')}。`
        },
        ['M039/pin/hover', 'M039/sleep/hover', 'M039/delete/hover']
      )
      await proof.check('移开鼠标', '快捷操作收起，卡片重新显示活动时间。', card, showTime, [
        'M039/pin/hover',
        'M039/sleep/hover'
      ])
    } finally {
      await proof.close()
    }
  }
)
