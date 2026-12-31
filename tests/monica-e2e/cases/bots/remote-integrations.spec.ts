import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { withLocalBots } from '../../support/local-bots'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const local = '从本机助手打开连接器，确认本机设置入口'
const remote = '切换到配对主机的助手，再次打开连接器'

test.use({ trace: 'off' })
test(
  'M124-05 · 查看配对主机助手的连接器，保留执行机说明且不能跳转到本机集成',
  {
    annotation: [
      ...pointNotes('M124', { 'open/remote': [local, remote] }),
      { type: '环境', description: '本机双进程' },
      { type: '场景', description: '在同一窗口依次查看本机和另一台主机的助手，区分设置归属。' },
      { type: '前提', description: 'Windows 回环完全配对，两端各一位可编辑助手。' },
      {
        type: '范围',
        description: '只查两端助手面板的跳转权限，不登录服务。团队只读共享和连接计数另验。'
      }
    ]
  },
  async ({ pair }, info) => {
    const page = pair.guest.page
    await withLocalBots(page, ['本机起草助手'], async ([a]) => {
      await withLocalBots(pair.host.page, ['远端校对助手'], async ([b]) => {
        const link = await fullDesktopPair(pair, '校对主机')
        try {
          const environment = await link.connect(false)
          const list = page.locator('[data-bot-sidebar-list]')
          const expand = page.getByRole('button', { name: /展开 Bots|Expand Bots/i })
          await expect(list.or(expand).filter({ visible: true }).first()).toBeVisible()
          if (await expand.isVisible()) {
            await expand.click()
          }
          const proof = await evidence(page, info)
          try {
            const note = page.getByText(
              /Bot 沿用其执行机上的集成|Bots use the integrations on their computer/
            )
            const jump = page.getByRole('button', { name: /^(打开集成设置|Open Integrations)$/i })
            const header = page.locator('[data-bot-panel-gear]').locator('xpath=../..')
            for (const [bot, host, here] of [
              [a, 'local', true],
              [b, `runtime:${encodeURIComponent(environment)}`, false]
            ] as const) {
              const row = list.locator(`[data-bot-sidebar-entry="${host}/${bot.id}"]`)
              await proof.check(
                here ? local : remote,
                here
                  ? '显示本机助手的执行机说明和可用的集成按钮。'
                  : '显示远端助手的执行机说明，没有本机设置和新增连接器按钮。',
                note.locator('..'),
                async () => {
                  await expect(row.getByText(bot.name, { exact: true })).toBeVisible({
                    timeout: 30000
                  })
                  if (!here) {
                    await expect(row.getByText('校对主机', { exact: true })).toBeVisible()
                  }
                  await row.getByText(bot.name, { exact: true }).click()
                  await expect(header.getByText(bot.name, { exact: true })).toBeVisible()
                  await page.getByRole('button', { name: /^(连接器|Connectors)$/i }).click()
                  await expect(note).toBeVisible()
                  if (here) {
                    await expect(jump).toBeVisible()
                    await expect(jump).toBeEnabled()
                  } else {
                    await expect(jump).toHaveCount(0)
                  }
                  await expect(
                    page.getByRole('button', { name: /添加连接器|Add a connector/i })
                  ).toHaveCount(0)
                  return `${bot.name}显示「${await note.innerText()}」，打开集成设置按钮有 ${await jump.count()} 个。`
                },
                ['M124/open/remote']
              )
            }
          } finally {
            await proof.close()
          }
        } finally {
          await link.revoke()
        }
      })
    })
  }
)
