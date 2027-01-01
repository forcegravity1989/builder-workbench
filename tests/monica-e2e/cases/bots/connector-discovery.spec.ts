import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { test, evidence, FailedObservation } from '../../support/evidence'
import { withLocalBots } from '../../support/local-bots'
import { pointNotes } from '../../support/point-notes'
import { checkCopyPreview } from './copy-preview'

const control = '文档助手'
const enabled = ['Google', 'GitHub', 'Slack']
const excluded = ['Webhooks', 'Discord', 'Telegram', 'Linear']
const query = (name: string) => `在设置中搜索 ${name}`
test(
  'M124-03 · 搜索账号连接器能找到文档助手，搜索 Webhooks 和未启用服务找不到它',
  {
    annotation: [
      ...pointNotes('M124', { 'catalog/search': [control, ...enabled, ...excluded].map(query) }),
      { type: '场景', description: '不知道助手在哪里设置时，用服务名称找回它。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '本机只有一个名为「文档助手」的助手，名字不含服务名。' },
      {
        type: '范围',
        description: '检查设置搜索结果中的助手，不要求其他设置消失，不登录服务或读取真实账号。'
      }
    ]
  },
  async ({ workbenchPage: page }, info) => {
    await withLocalBots(page, ['文档助手'], async ([bot]) => {
      await page.evaluate(() => window.__store!.getState().openSettingsPage())
      const pane = page.locator('[data-settings-sidebar]')
      const field = pane.getByRole('combobox')
      const results = pane.getByRole('listbox')
      const proof = await evidence(page, info)
      try {
        const failures: unknown[] = []
        for (const name of [control, ...enabled, ...excluded]) {
          const shown = name === control || enabled.includes(name)
          try {
            await proof.check(
              query(name),
              shown ? '结果中有文档助手。' : '结果中没有文档助手。',
              pane,
              async () => {
                // Clear previous results so a slow search cannot satisfy a negative check.
                await field.fill('')
                await expect(results).toHaveCount(0)
                await field.fill(name)
                await expect(field).toHaveValue(name)
                const none = pane.getByRole('status').filter({ hasText: name })
                const ready = pane.locator('[role=listbox][aria-busy=false]')
                await expect(ready.or(none)).toBeVisible()
                const item = results.getByRole('option').filter({ hasText: bot.name })
                const count = await item.count()
                if (!shown) {
                  await expect(
                    pane.getByText(/继续输入以缩小范围|keep typing to narrow/i)
                  ).toHaveCount(0)
                }
                if (shown && count === 0) {
                  throw new FailedObservation(
                    `搜索 ${name} 后显示 ${await results.getByRole('option').count()} 项，未找到文档助手。`
                  )
                }
                await (shown ? expect(item).toBeVisible() : expect(item).toHaveCount(0))
                return `搜索 ${name}，文档助手出现 ${await item.count()} 次。`
              },
              ['M124/catalog/search']
            )
          } catch (error) {
            if (name === control) {
              throw error
            }
            failures.push(error)
          }
        }
        if (failures.length) {
          throw new AggregateError(failures, '连接器搜索未符合预期，见各关键词结果')
        }
      } finally {
        await proof.close()
      }
    })
  }
)

const menuAction = '打开文档助手右侧面板的更多菜单'
const preview = '在更多菜单中选择分享助手或发送副本，查看预览'
const open = '在文档助手右侧选择连接器'
const jump = '从面板打开集成设置'
test(
  'M124-04 · 从助手更多菜单预览副本，再从连接器面板进入本机集成核对 GitHub 和 CodeHub',
  {
    annotation: [
      ...pointNotes(
        'M124',
        { 'open/panel': [open, jump] },
        { M138: { 'entry/panel': [menuAction, preview] } }
      ),
      { type: '场景', description: '在助手页面查看连接器，再进入本机集成。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '文档助手在本机创建，未连接外部服务。' },
      { type: '范围', description: '隔离模拟自建服务列表，只打开副本预览，不发布、不配置账号。' }
    ]
  },
  async ({ workbenchPage: page, electronApp }, info) => {
    await withLocalBots(page, ['文档助手'], async ([bot]) => {
      const list = page.locator('[data-bot-sidebar-list]')
      const unfold = page.getByRole('button', { name: /展开 Bots|Expand Bots/i })
      await expect(unfold.or(list).filter({ visible: true }).first()).toBeVisible()
      if (await unfold.isVisible()) {
        await unfold.click()
      }
      const button = page.getByRole('button', { name: /^(打开集成设置|Open Integrations)$/i })
      const proof = await evidence(page, info)
      try {
        const header = page.locator('[data-bot-panel-gear]').locator('xpath=../..')
        const menu = page.getByRole('menu')
        const copy = menu.getByRole('menuitem', {
          name: /^(分享 bot|发送副本|Share bot|Send a copy)(…|\.\.\.)?$/i
        })
        await proof.check(
          menuAction,
          '显示暂停或恢复助手的操作，只有一个副本分享入口，没有与队友分享。',
          menu,
          async () => {
            await list.getByText(bot.name, { exact: true }).click()
            await expect(header.getByText(bot.name, { exact: true })).toBeVisible()
            await header.getByRole('button', { name: /^(更多|More)$/i }).click()
            await expect(
              menu.getByRole('menuitem', { name: /^(暂停 bot|恢复 bot|Pause bot|Resume bot)$/i })
            ).toBeVisible()
            await expect(copy).toBeVisible()
            await expect(
              menu.getByRole('menuitem', { name: /分享|Share|发送副本|Send a copy/i })
            ).toHaveCount(1)
            return `「${bot.name}」菜单只有「${await copy.innerText()}」一个分享入口。`
          },
          ['M138/entry/panel']
        )
        await checkCopyPreview(electronApp, proof, copy, bot.name, preview, 'M138/entry/panel')
        await proof.check(
          open,
          '面板说明沿用助手执行机的集成，提供打开集成设置入口。',
          button.locator('..'),
          async () => {
            await expect(header.getByText(bot.name, { exact: true })).toBeVisible()
            await page.getByRole('button', { name: /^(连接器|Connectors)$/i }).click()
            await expect(
              page.getByText(/Bot 沿用其执行机上的集成|Bots use the integrations on their computer/)
            ).toBeVisible()
            await expect(button).toBeEnabled()
            await expect(button).toBeVisible()
            await expect(
              page.getByRole('button', { name: /添加连接器|Add a connector/i })
            ).toHaveCount(0)
            return '打开集成设置按钮可用，未出现额外的添加入口。'
          },
          ['M124/open/panel']
        )
        const heading = page.getByRole('heading', { name: /^(代码托管|Code hosting)$/i })
        await proof.check(
          jump,
          '设置打开到代码托管，列出 GitHub 和 CodeHub。',
          heading.locator('..'),
          async () => {
            await button.click()
            await expect(heading).toBeVisible()
            for (const provider of ['github', 'codehub']) {
              await expect(page.locator(`#integrations-${provider}`)).toBeVisible()
            }
            return '已进入代码托管，GitHub 和 CodeHub 两项都可见。'
          },
          ['M124/open/panel']
        )
      } finally {
        await proof.close()
      }
    })
  }
)
