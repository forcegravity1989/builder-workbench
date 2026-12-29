import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test } from '../../support/evidence'
import { withLocalBots } from '../../support/local-bots'
import { pointNotes } from '../../support/point-notes'

test(
  'M123-01 · 展开助手列表，两位不同名的助手都不显示序号',
  {
    annotation: [
      ...pointNotes('M123', { 'ordinal/unique': '在侧栏对照两位助手的名字和序号' }),
      { type: '场景', description: '展开 Bots，对照两个助手的名字，检查旁边有没有多余的序号。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '本机先创建 Review，再创建 Writer。两个助手尚未开始对话。' },
      { type: '范围', description: '仅验证不同名时不标号。跨主机同名排序、筛选和紧凑模式另验。' }
    ]
  },
  async ({ workbenchPage: page }, info) => {
    await withLocalBots(page, ['Review', 'Writer'], async ([first, second]) => {
      expect(second.id).not.toBe(first.id)
      const list = page.locator('[data-bot-sidebar-list]')
      const row = (id: string) =>
        list.locator(`[data-bot-sidebar-entry="local/${id}"] [data-worktree-card-surface]`).first()
      const expand = page.getByRole('button', { name: /展开 Bots|Expand Bots/i })
      await expect(list.or(expand).filter({ visible: true }).first()).toBeVisible({
        timeout: 15000
      })
      if (await expand.isVisible()) {
        await expand.click()
      }
      const proof = await evidence(page, info)
      try {
        await proof.check(
          '在侧栏对照两位助手的名字和序号',
          'Review 和 Writer 都保留原名，旁边没有序号。',
          list,
          async () => {
            const names = []
            for (const bot of [first, second]) {
              const title = row(bot.id).getByText(bot.name, { exact: true })
              await expect(title).toBeVisible()
              await expect(title).toBeInViewport()
              names.push(await title.innerText())
            }
            const badge = 'span[title].tabular-nums'
            await expect(row(first.id).locator(badge)).toHaveCount(0)
            await expect(row(second.id).locator(badge)).toHaveCount(0)
            return `${names.join(' 和 ')} 旁都没有序号。`
          },
          ['M123/ordinal/unique']
        )
      } finally {
        await proof.close()
      }
    })
  }
)
