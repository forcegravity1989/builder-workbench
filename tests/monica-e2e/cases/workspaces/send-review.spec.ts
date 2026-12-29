import { pointNotes } from '../../support/point-notes'
import { test, evidence } from '../../support/evidence'
import { prepareCard } from '../../support/card'
import { openMenu, showReview } from '../../support/send-review'
import { expect } from '../../../e2e/app-fixtures/workbench-app'

test(
  'M078-01 · 右键工作树选择「发送评审」，弹窗显示卡片当前的 PR #42',
  {
    annotation: [
      ...pointNotes('M078', ['cardReview']),
      { type: '场景', description: '卡片显示关联的 PR 后，右键查看发送评审并打开弹窗。' },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description:
          '临时 Git 项目为普通工作树保留旧关联 #41，并预置两分钟前的当前 PR #42，开放时本地提交与远端不同。'
      },
      {
        type: '范围',
        description:
          '隔离桌面运行真壳，受控 PR 数据，未验证 GitHub 网络或 CodeHub，未实际邀请同事。'
      }
    ]
  },
  async ({ workbenchPage: page, seededRepoPath }, info) => {
    // A cold Windows launch can consume most of the case budget before
    // the 12 menu and dialog checks. Keep each interaction's timeout intact.
    test.setTimeout(150_000)
    const { card } = await prepareCard(page, seededRepoPath)
    const proof = await evidence(page, info)
    const menu = page.getByRole('menuitem', { name: /发送评审/ })
    try {
      await proof.check('查看卡片关联', '卡片显示当前开放的 #42 与旧关联 #41。', card, async () => {
        await showReview(card, 'open')
        return '当前 PR #42 开放，卡片仍保留 #41。'
      })
      for (const label of ['首次', '再次', '草稿', '卡片开放且旧详情已关闭']) {
        if (label === '草稿') {
          await showReview(card, 'draft')
        } else if (label === '卡片开放且旧详情已关闭') {
          await showReview(card, 'open', 'closed')
        }
        await proof.check(`${label}右键工作树`, '发送评审首次显示即能点击。', menu, () =>
          openMenu(card)
        )
        const dialog = page.getByRole('dialog', { name: '发送评审' })
        await proof.check(`${label}点击发送评审`, '弹窗展示卡片对应的 PR。', dialog, async () => {
          await menu.click()
          await expect(dialog).toContainText('example/docs #42 · 整理文档目录')
          return '弹窗显示 example/docs #42 · 整理文档目录。'
        })
        await dialog.getByRole('button', { name: '取消' }).click()
      }
      for (const [state, reason] of [
        ['merged', 'PR 已合入'],
        ['closed', 'PR 已关闭'],
        ['unknown', 'PR 状态未知']
      ] as const) {
        await showReview(card, state, 'open')
        await proof.check(
          `旧详情开放、卡片${reason}时右键工作树`,
          '发送评审不可点击并说明原因。',
          menu,
          () => openMenu(card, reason)
        )
        await page.keyboard.press('Escape')
      }
    } finally {
      await proof.close()
    }
  }
)
