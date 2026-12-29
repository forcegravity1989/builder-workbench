import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { getGoldenStubAgentLaunchEnv } from '../../../e2e/app-fixtures/golden-stub-agent'
import { evidence, FailedObservation, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { withRefreshPage } from '../../support/refresh'

test.use({ launchEnv: getGoldenStubAgentLaunchEnv() })

test(
  'M104-01 · 从网页批注查看新智能体，保留可用的 Codex 并排除需要安装的选项',
  {
    annotation: [
      ...pointNotes('M104', {
        'agent/menu': ['查看新标签页中的安装提示', '展开网页批注的发送菜单']
      }),
      { type: '场景', description: '对照同一工作树的新标签菜单和批注发送菜单。' },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '本机测试工具提供 Codex，新标签菜单另有至少一个需要安装的智能体。'
      },
      {
        type: '范围',
        description:
          '只核对可启动和需安装的对照项，不启动智能体、不发送消息，不涉及工作台批注浮窗。'
      }
    ]
  },
  async ({ workbenchPage: page }, info) => {
    const proof = await evidence(page, info)
    const setup = /^(需要安装|Install required)$/i
    const label = page.getByText(setup)
    let missing = ''
    try {
      await page.evaluate(async () => {
        await window.__store!.getState().updateSettings({
          agentDefaultSurface: 'chat',
          nativeChatProviders: { codex: false }
        })
      })
      const launch = page.locator('[data-agent-launch-row]:visible').filter({ has: label }).first()
      await proof.check(
        '查看新标签页中的安装提示',
        '工作区中有 Codex，也有一项明确标为需要安装的其他智能体。',
        launch,
        async () => {
          await page
            .getByRole('button', { name: /^(新标签页|New tab)$/i })
            .first()
            .click()
          const codex = page
            .locator('[data-agent-launch-row]:visible')
            .locator('button, span[role="button"]')
            .filter({ has: page.getByText('Codex', { exact: true }) })
            .first()
          await expect(codex).toBeVisible({ timeout: 15_000 })
          await expect(codex).toBeEnabled()
          await expect(codex).not.toHaveAttribute('aria-disabled', 'true')
          await expect(codex.getByText(setup)).toHaveCount(0)
          try {
            await launch.waitFor({ state: 'visible', timeout: 10_000 })
          } catch (error) {
            if (!(error instanceof Error) || error.name !== 'TimeoutError') {
              throw error
            }
            throw new FailedObservation(
              '环境前提未满足。已找到可用的 Codex，但当前电脑的新标签菜单没有标为「需要安装」的对照项，未验证筛选。'
            )
          }
          const install = launch.locator('button, span[role="button"]').filter({ has: label })
          await expect(install).toBeVisible()
          missing = (await install.locator('span.truncate.text-left').innerText()).trim()
          expect(missing).not.toMatch(/Codex/i)
          expect(missing.length).toBeGreaterThan(0)
          return `已确认 Codex 可用，需要安装的是 ${missing}。`
        },
        ['M104/agent/menu']
      )
      await page.keyboard.press('Escape')
      await expect(launch).toBeHidden()
      await withRefreshPage(page, async ({ web, read }) => {
        await expect.poll(read).toBe('文档 1')
        const pane = page
          .locator('[data-browser-overlay-tab-id]')
          .filter({ has: page.locator('webview:visible') })
        const tool = pane.locator('[data-browser-standalone-annotate-button]')
        const tray = page.locator('[data-slot=browser-annotation-tray]:visible')
        const note = '请检查这里的标题'
        await proof.check(
          '点选当前网页正文并添加批注',
          '批注托盘中显示刚才保存的意见。',
          tray,
          async () => {
            await tool.click()
            const awaiting = () =>
              web.evaluate((guest: Electron.WebviewTag) =>
                guest.executeJavaScript(
                  "!!document.getElementById('__orca-grab-host')?.hasAttribute('data-orca-grab-awaiting')"
                )
              )
            await expect.poll(awaiting).toBe(true)
            const zoom = await web.evaluate((guest: Electron.WebviewTag) => guest.getZoomFactor())
            await web.click({ position: { x: 35 * zoom, y: 30 * zoom } })
            const input = page.locator('#browser-annotation-comment')
            const card = page.getByRole('dialog').filter({ has: input })
            await input.fill(note)
            await card.getByRole('button', { name: /^(Add|添加)( |$)/i }).click()
            await expect(input).toBeHidden()
            if (await awaiting()) {
              await tool.click()
            }
            await expect.poll(awaiting).toBe(false)
            await expect(tray).toBeVisible()
            const header = tray.locator('button[aria-expanded]:not([aria-haspopup])')
            if ((await header.getAttribute('aria-expanded')) === 'false') {
              await header.click()
            }
            await expect(tray).toContainText(note)
            return '当前网页的批注托盘包含「请检查这里的标题」。'
          }
        )
        const newAgents = page.locator('[data-slot="dropdown-menu-label"]').filter({
          hasText: /^(新智能体|新代理|New agent)$/i
        })
        const menu = page.getByRole('menu').filter({ has: newAgents })
        // Existing conversation targets precede the New agent label in this menu.
        const choices = newAgents.locator('xpath=following-sibling::*[@role="menuitem"]')
        await proof.check(
          '展开网页批注的发送菜单',
          '新智能体中 Codex 可选，刚才需要安装的智能体不在名单中。',
          menu,
          async () => {
            await tray.locator('[data-send-notes-slot] button[aria-haspopup=menu]').click()
            await expect(newAgents).toBeVisible()
            const codex = choices.filter({ has: page.getByText(/^Codex(?:\s|$)/i) })
            await expect(codex).toBeVisible()
            await expect(codex).toBeEnabled()
            const primary = codex.locator('span[role="button"]').filter({ hasText: /Codex/i })
            if (await primary.count()) {
              await expect(primary).toBeVisible()
              await expect(primary).toBeEnabled()
              await expect(primary).not.toHaveAttribute('aria-disabled', 'true')
            }
            await expect(choices.filter({ hasText: missing })).toHaveCount(0)
            await expect(choices.filter({ has: label })).toHaveCount(0)
            return `Codex 可选。${missing} 和安装提示均未出现。`
          },
          ['M104/agent/menu']
        )
        await page.keyboard.press('Escape')
        await expect(menu).toBeHidden()
      })
    } finally {
      await proof.close()
    }
  }
)
