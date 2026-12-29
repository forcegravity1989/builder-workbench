import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { test, evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { groups, prepareTeams } from '../../support/team-directory'

test(
  'M139-01 · 团队设置连续保存失败，两条通知的详情都能展开且保留原输入',
  {
    annotation: [
      ...pointNotes('M139', ['details', 'stack']),
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description:
          '隔离配置，从项目墙绑定测试研发组 101。本机群目录拒绝写入，错误为「只读样本」。'
      },
      {
        type: '场景',
        description: '修改成员甲的地址，保存后展开错误，在通知消失前重试并操作两条详情。'
      },
      { type: '范围', description: '核对弹窗内通知点击、排列和输入保留，不写真实群目录。' }
    ]
  },
  async ({ electronApp, workbenchPage: page }, info) => {
    const ui = await prepareTeams(electronApp, page)
    await ui.multi([groups[0]])
    await ui.submit.click()
    await ui.detail(groups[0])
    const original = await ui.dialog.elementHandle()
    const draft = 'fixture-101-edited'
    const save = ui.dialog.getByRole('button', { name: '保存到群空间', exact: true })
    const notices = page.locator('[data-sonner-toast][data-visible="true"]').filter({
      hasText: 'WeLink 群空间写入失败'
    })
    const expanded = notices.locator('details[open]')
    async function unchanged(writes: number) {
      expect((await ui.observed()).writes).toBe(writes)
      expect(await ui.dialog.evaluate((node, old) => node === old, original)).toBe(true)
      await expect(ui.address).toBeEditable()
      await expect(ui.address).toHaveValue(draft)
      await expect(save).toBeEnabled()
    }
    const proof = await evidence(page, info)
    try {
      await proof.check(
        '修改甲的地址，保存并点击失败通知里的查看详情',
        '显示「只读样本」错误，原弹窗仍可编辑，地址没有还原。',
        notices,
        async () => {
          await expect(notices).toHaveCount(0)
          await ui.address.fill(draft)
          await save.click()
          await expect(notices).toHaveCount(1)
          await expect(expanded).toHaveCount(0)
          await notices.locator('summary').click()
          await expect(expanded.locator('div')).toContainText('只读样本')
          await expect(expanded.locator('div')).toBeVisible()
          await unchanged(1)
          return `写入一次，详情显示「只读样本」，原弹窗地址仍为 ${await ui.address.inputValue()}`
        }
      )
      await proof.check(
        '保留第一条详情再次保存，展开第二条，再收起并展开第一条',
        '两条通知显示相同的具体错误，均可操作且展开后不重叠，地址不变。',
        page.locator('body'),
        async () => {
          await expect(expanded).toHaveCount(1)
          await save.click()
          await expect(notices).toHaveCount(2)
          await notices.first().hover()
          await expect(expanded).toHaveCount(1)
          const old = await expanded.locator('summary').elementHandle()
          await notices.locator('details:not([open]) summary').click()
          await expect(expanded).toHaveCount(2)
          await old.click()
          await expect(expanded).toHaveCount(1)
          await old.click()
          await expect(expanded).toHaveCount(2)
          for (const item of [expanded.first(), expanded.last()]) {
            await expect(item.locator('div')).toContainText('只读样本')
            await expect(item.locator('div')).toBeInViewport({ ratio: 1 })
          }
          const gap = () =>
            notices.evaluateAll((rows) => {
              if (rows.length !== 2) {
                return -1
              }
              const [upper, lower] = rows
                .map((row) => row.getBoundingClientRect())
                .sort((a, b) => a.top - b.top)
              return lower.top - upper.bottom
            })
          await expect.poll(gap).toBeGreaterThanOrEqual(0)
          await unchanged(2)
          const distance = await gap()
          expect(distance).toBeGreaterThanOrEqual(0)
          return `两次写入失败，两条详情均已展开，间距 ${distance} 像素，地址仍为 ${await ui.address.inputValue()}。`
        }
      )
    } finally {
      await proof.close()
    }
  }
)
