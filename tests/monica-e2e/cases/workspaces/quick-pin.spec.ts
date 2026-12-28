import { pointNotes } from '../../support/point-notes'
import { test, evidence } from '../../support/evidence'
import { hoverActions } from '../../support/card'
import { prepareActions } from '../../support/card-actions'
import { expect } from '../../../e2e/app-fixtures/workbench-app'

test(
  'M039-05 · 固定卡片后移入已固定区，取消固定后回到原分组',
  {
    annotation: [
      ...pointNotes('M039', { 'pin/pin': '点击固定', 'pin/unpin': '点击取消固定' }),
      { type: '场景', description: '固定「审阅草稿」后卡片进入已固定区，取消固定后回到原分组。' },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '临时 Git 项目有主工作树和普通工作树「审阅草稿」，使用默认卡片。'
      },
      { type: '范围', description: '检查本次操作后的分组与固定状态，未验证重启留存或右键菜单。' }
    ]
  },
  async ({ workbenchPage, seededRepoPath }, info) => {
    const workspace = await prepareActions(workbenchPage, seededRepoPath)
    const { card, pin, unpin, group, checkGroup } = workspace
    const proof = await evidence(workbenchPage, info)
    try {
      await expect(card).toHaveAttribute(group, /^(?!pinned$).+/)
      const original = (await card.getAttribute(group))!
      await proof.check('悬停普通卡片', '卡片在普通列表，提供固定按钮。', card, () =>
        checkGroup(original)
      )
      await proof.check(
        '点击固定',
        '同一张卡片进入已固定区，提供取消固定按钮。',
        card,
        async () => {
          // The screenshot from the previous step can span a sidebar reflow.
          await hoverActions(card, pin)
          await pin.click()
          return checkGroup('pinned')
        },
        ['M039/pin/pin']
      )
      await proof.check(
        '点击取消固定',
        '卡片回到原分组，重新提供固定按钮。',
        card,
        async () => {
          await hoverActions(card, unpin)
          await unpin.click()
          return checkGroup(original)
        },
        ['M039/pin/unpin']
      )
    } finally {
      await proof.close()
    }
  }
)
