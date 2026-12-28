import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test } from '../../support/evidence'
import { withLocalBots } from '../../support/local-bots'
import { pointNotes } from '../../support/point-notes'

for (const [id, key, entry, name] of [
  ['01', 'settings', 'connectors', '连接器'],
  ['02', 'empty', 'who-can-ask', '谁可以提问']
] as const) {
  const action = `打开助手设置里的「${name}」`
  const jump = '点击「打开集成设置」'
  test(
    `M124-${id} · 从本机助手的「${name}」进入集成设置，看到 GitHub 和 CodeHub`,
    {
      annotation: [
        ...pointNotes('M124', { [`open/${key}`]: [action, jump] }),
        {
          type: '场景',
          description: `从「${name}」查看助手使用哪台电脑的集成，再查看本机的代码托管选项。`
        },
        { type: '环境', description: '本机工作树' },
        { type: '前提', description: '已打开本机「文档助手」的设置，助手未连接外部服务。' },
        {
          type: '范围',
          description: '仅查看入口及目标页面，未登录、授权或连接外部服务。远端和只读权限另验。'
        }
      ]
    },
    async ({ workbenchPage: page }, info) => {
      await withLocalBots(page, ['文档助手'], async ([bot]) => {
        await page.evaluate((sectionId) => {
          const state = window.__store!.getState()
          state.openSettingsTarget({ pane: 'bots', repoId: null, sectionId })
          state.openSettingsPage()
        }, bot.id)
        const owner = page
          .locator('nav:visible:has(span[aria-current="page"])')
          .getByText(bot.name, { exact: true })
        await expect(owner).toBeVisible({ timeout: 15000 })
        const row = page.locator(`[data-bot-settings-root] [data-settings-page="${entry}"]:visible`)
        await expect(row).toBeVisible({ timeout: 15000 })
        const screen = page.getByRole('region', {
          name: key === 'settings' ? /^(连接器|Connectors)$/i : /^(谁可以提问|Who can ask)$/i
        })
        const button = screen.getByRole('button', { name: /^(打开集成设置|Open Integrations)$/i })
        const note = screen.getByText(
          /^(Bot 沿用其执行机上的集成。|Bots use the integrations on their computer\.)$/
        )
        const heading = page.getByRole('heading', { name: /^(代码托管|Code hosting)$/i })
        const points = [`M124/open/${key}`]
        const proof = await evidence(page, info)
        try {
          await proof.check(
            action,
            '说明助手使用执行机上的集成，可以打开集成设置，没有添加连接器的按钮。',
            button.locator('..'),
            async () => {
              await expect(row).toContainText(
                key === 'settings' ? /连接器|Connectors/i : /谁可以提问|Who can ask/i
              )
              await row.click()
              await expect(owner).toBeVisible()
              await expect(note).toBeVisible()
              await expect(button).toBeEnabled()
              await expect(button).toBeVisible()
              await expect(
                screen.getByRole('button', { name: /添加连接器|Add a connector/i })
              ).toHaveCount(0)
              await expect(heading).toBeHidden()
              return `「${await owner.innerText()}」中显示「${await note.innerText()}」 可点「${await button.innerText()}」，未显示添加连接器按钮。`
            },
            points
          )
          await proof.check(
            jump,
            '切换到集成设置，代码托管下同时列出 GitHub 和 CodeHub。',
            heading.locator('xpath=../..'),
            async () => {
              await button.click()
              await expect(heading).toBeVisible()
              await expect(note).toBeHidden()
              const names = []
              for (const provider of ['github', 'codehub']) {
                const card = page.locator(`#integrations-${provider}`)
                await expect(card).toBeVisible()
                const name = (await card.innerText()).match(new RegExp(provider, 'i'))?.[0]
                expect(name).toBeTruthy()
                names.push(name)
              }
              return `「${await heading.innerText()}」下可见 ${names.join('、')}。`
            },
            points
          )
        } finally {
          await proof.close()
        }
      })
    }
  )
}
