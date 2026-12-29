import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test } from '../../support/evidence'
import { withLocalBots } from '../../support/local-bots'
import { pointNotes } from '../../support/point-notes'
import { checkCopyPreview } from './copy-preview'

const preview = '从助手设置首页点击分享，查看副本预览'
const shareAction = '查看文档助手设置首页的分享入口'
const entries = [
  ['settings', 'connectors', '连接器'],
  ['empty', 'who-can-ask', '谁可以提问']
] as const
const actionFor = (name: string) => `打开助手设置里的「${name}」`
const jumpFor = (name: string) => `从「${name}」点击「打开集成设置」`

test(
  'M124-01 · 从助手设置预览副本，再从连接器和谁可以提问进入集成设置核对 GitHub 和 CodeHub',
  {
    annotation: [
      ...pointNotes(
        'M124',
        Object.fromEntries(
          entries.map(([key, , name]) => [`open/${key}`, [actionFor(name), jumpFor(name)]])
        ),
        { M138: { 'entry/bot': [shareAction, preview] } }
      ),
      { type: '场景', description: '从同一助手的两个设置入口分别查看执行机说明和代码托管选项。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '已打开本机「文档助手」的设置，助手未连接外部服务。' },
      {
        type: '范围',
        description:
          '核对助手设置与集成。隔离模拟自建服务列表，不发布。旧分享、授权、远端和只读权限另验。'
      }
    ]
  },
  async ({ workbenchPage: page, electronApp }, info) => {
    await withLocalBots(page, ['文档助手'], async ([bot]) => {
      const proof = await evidence(page, info)
      const failures: unknown[] = []
      try {
        for (const [key, entry, name] of entries) {
          const action = actionFor(name)
          const jump = jumpFor(name)
          try {
            await page.evaluate((sectionId) => {
              const state = window.__store!.getState()
              state.openSettingsTarget({ pane: 'bots', repoId: null, sectionId })
              state.openSettingsPage()
            }, bot.id)
            const owner = page
              .locator('nav:visible:has(span[aria-current="page"])')
              .getByText(bot.name, { exact: true })
            await expect(owner).toBeVisible({ timeout: 15000 })
            const row = page.locator(
              `[data-bot-settings-root] [data-settings-page="${entry}"]:visible`
            )
            await expect(row).toBeVisible({ timeout: 15000 })
            if (key === 'settings') {
              const root = page.locator('[data-bot-settings-root]:visible')
              const share = root.getByRole('button', { name: /^(分享|Share)$/i })
              await proof.check(
                shareAction,
                '文档助手和连接器入口可见，只显示一个分享按钮。',
                root.locator(':scope > div').first(),
                async () => {
                  await expect(owner).toHaveText(bot.name)
                  await expect(row).toContainText(/连接器|Connectors/i)
                  await expect(share).toBeVisible()
                  await expect(share).toBeEnabled()
                  await expect(root.locator('[data-settings-page="sharing"]')).toHaveCount(0)
                  await expect(
                    root.getByRole('button', { name: /分享|Share|发送副本|Send a copy/i })
                  ).toHaveCount(1)
                  return `当前助手「${await owner.innerText()}」，设置首页分享按钮 ${await share.count()} 个。`
                },
                ['M138/entry/bot']
              )
              await checkCopyPreview(electronApp, proof, share, bot.name, preview, 'M138/entry/bot')
            }
            const screen = page.getByRole('region', {
              name: key === 'settings' ? /^(连接器|Connectors)$/i : /^(谁可以提问|Who can ask)$/i
            })
            const button = screen.getByRole('button', {
              name: /^(打开集成设置|Open Integrations)$/i
            })
            const note = screen.getByText(
              /^(Bot 沿用其执行机上的集成。|Bots use the integrations on their computer\.)$/
            )
            const heading = page.getByRole('heading', { name: /^(代码托管|Code hosting)$/i })
            const points = [`M124/open/${key}`]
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
                for (const provider of ['github', 'codehub']) {
                  await expect(page.locator(`#integrations-${provider}`)).toBeHidden()
                }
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
          } catch (error) {
            failures.push(new Error(`「${name}」入口核对失败`, { cause: error }))
          }
        }
      } finally {
        await proof.close()
      }
      if (failures.length) {
        throw new AggregateError(failures, '助手集成入口核对失败')
      }
    })
  }
)
