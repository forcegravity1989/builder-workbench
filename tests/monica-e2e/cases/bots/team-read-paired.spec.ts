import { callPairedRuntime } from '../../../e2e/app-fixtures/paired-client-host-session'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { desktopPair } from '../../support/full-desktop-pair'
import { withLocalBots } from '../../support/local-bots'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const discover = '展开侧栏查看只读配对的助手'
const filter = '只选协作主机查看团队助手'
const search = '搜索协作主机上的助手'
const locate = '点选搜索结果定位团队名片'
const withdraw = '主人把研发助手改回个人后查看原筛选'
const offline = '恢复团队可见后断开连接，从本机移除名片再重连'
const host = '协作主机乙'

test.use({ trace: 'off' })
test(
  'M527852586876898678815984845751-01 · 只读访客按主机筛选和搜索时只能找到团队助手',
  {
    annotation: [
      ...pointNotes('M527852586876898678815984845751', {
        'discovery/sidebar': [discover, filter, withdraw, offline],
        'discovery/search': [search, locate]
      }),
      { type: '环境', description: '本机双进程' },
      { type: '场景', description: '访客筛选协作主机，再按共同名字搜索团队和个人助手。' },
      {
        type: '前提',
        description: 'Windows 本机回环只读配对，访客有本地助手，主人仅公开团队助手。'
      },
      {
        type: '范围',
        description:
          '核对只读名单、侧栏、名称搜索、断连移除和重连。不含物理双机、命令行或模型执行。'
      }
    ]
  },
  async ({ pair }, info) => {
    const page = pair.guest.page
    await withLocalBots(page, ['本地助手'], async ([local]) => {
      await withLocalBots(pair.host.page, ['研发助手', '私人助手'], async ([team, personal]) => {
        const setVisibility = async (teamVisibility: 'team' | 'personal') => {
          const saved = await pair.host.page.evaluate(
            async ({ botId, teamVisibility }) => {
              const reply = await window.api.runtime.call({
                method: 'bots.update',
                params: { botId, updates: { teamVisibility } }
              })
              return reply && typeof reply === 'object' && 'ok' in reply && reply.ok
            },
            { botId: team.id, teamVisibility }
          )
          expect(saved).toBe(true)
        }
        await setVisibility('team')
        const pairing = await desktopPair(pair, host, 'team-read')
        const proof = await evidence(page, info)
        try {
          const environment = await pairing.connect(false)
          const directory = await callPairedRuntime<{ bots: { id: string }[] }>(
            page,
            environment,
            'bots.list',
            {}
          )
          expect(directory.bots).toEqual([
            expect.objectContaining({
              id: team.id,
              teamVisibility: 'team',
              folderWorkspaceId: '',
              chatSessionId: null
            })
          ])
          const list = page.locator('[data-bot-sidebar-list]')
          const expand = page.getByRole('button', { name: /展开 Bots|Expand Bots/i })
          await expect(list.or(expand).filter({ visible: true }).first()).toBeVisible()
          if (await expand.isVisible()) {
            await expand.click()
          }
          const key = `runtime:${encodeURIComponent(environment)}/${team.id}`
          const row = list.locator(`[data-bot-sidebar-entry="${key}"]`)
          await proof.check(
            discover,
            '本地助手和协作主机乙的研发助手可见，私人助手不可见。',
            list,
            async () => {
              await expect(list.getByText(local.name)).toBeVisible()
              await expect(row.getByText(team.name)).toBeVisible({ timeout: 20000 })
              await expect(row.getByText(host)).toBeVisible()
              await expect(list.getByText(personal.name)).toHaveCount(0)
              return '只读名单中只有研发助手，侧栏可见本地和协作主机的名称。'
            },
            ['M527852586876898678815984845751/discovery/sidebar']
          )
          await proof.check(
            filter,
            '只剩协作主机乙的研发助手，个人助手和本地助手都不显示。',
            list,
            async () => {
              const options = page.getByRole('button', { name: /^Bot (选项|options)/i })
              await options.hover()
              await options.click()
              const hosts = page
                .getByRole('menuitem')
                .filter({ has: page.getByText(/^(主机|Hosts)$/i) })
              await hosts.focus()
              await page.keyboard.press('ArrowRight')
              const item = page.getByRole('menuitemcheckbox', { name: host })
              await item.click()
              await expect(item).toHaveAttribute('aria-checked', 'true')
              await proof.screen('主机筛选')
              await page.keyboard.press('Escape')
              await expect(item).toBeHidden()
              if (await hosts.isVisible()) {
                await page.keyboard.press('Escape')
              }
              await expect(hosts).toBeHidden()
              await expect(list.getByText(local.name)).toHaveCount(0)
              await expect(list.getByText(personal.name)).toHaveCount(0)
              await expect(row.getByText(team.name)).toBeVisible()
              return '只读名单只返回研发助手且不含工作区地址，筛选后侧栏只显示协作主机乙的研发助手。'
            },
            ['M527852586876898678815984845751/discovery/sidebar']
          )
          const panel = page.locator('[data-bot-sidebar-search]')
          await proof.check(
            search,
            '搜索“助手”只命中研发助手。',
            panel,
            async () => {
              await page.locator('[data-bot-sidebar-search-toggle]').click()
              await panel.getByRole('searchbox').fill('助手')
              const results = panel.locator('[data-bot-search-result]')
              await expect(results).toHaveCount(1)
              await expect(results).toHaveAttribute('data-bot-search-result', key)
              await expect(results).toContainText(team.name)
              return '以三个助手的共同名字搜索，唯一结果为研发助手。'
            },
            ['M527852586876898678815984845751/discovery/search']
          )
          await proof.check(
            locate,
            '收起搜索并聚焦侧栏只读名片，没有工作区或管理按钮。',
            row,
            async () => {
              await panel.locator('[data-bot-search-result]').click()
              await expect(panel).toBeHidden()
              await expect(row.getByText(team.name)).toBeFocused()
              await expect(row).toContainText(/只读|read.only/i)
              await expect(row.locator('button, a, [role="button"]')).toHaveCount(0)
              return '侧栏焦点停在研发助手，名片标注只读，没有打开或管理操作。'
            },
            ['M527852586876898678815984845751/discovery/search']
          )
          await proof.check(
            withdraw,
            '同一只读连接的名单清空，所选主机不再显示任何助手。',
            list,
            async () => {
              await setVisibility('personal')
              const updated = await callPairedRuntime<{ bots: unknown[] }>(
                page,
                environment,
                'bots.list',
                {}
              )
              expect(updated.bots).toEqual([])
              await expect(row).toHaveCount(0, { timeout: 20000 })
              await expect(
                list.getByText(/所选主机没有 Bots|No bots on the selected hosts/i)
              ).toBeVisible()
              return '只读名单已空，原侧栏显示所选主机没有 Bots。'
            },
            ['M527852586876898678815984845751/discovery/sidebar']
          )
          await proof.check(
            offline,
            '断连仅能从本机移除，重连后同一张团队名片重新出现。',
            row,
            async () => {
              await setVisibility('team')
              await expect(row.getByText(team.name)).toBeVisible({ timeout: 20000 })
              await page.evaluate(async (selector) => {
                await window.api.runtimeEnvironments.disconnect({ selector })
              }, environment)
              await expect(row).toContainText(/离线|Offline/i)
              await row.click({ button: 'right' })
              const remove = /从本机移除|Remove from this computer/i
              const item = page.getByRole('menuitem')
              await expect(item).toHaveCount(1)
              await expect(item).toHaveAccessibleName(remove)
              await proof.screen('断开后的本机移除菜单')
              await item.click()
              const dialog = page
                .locator('[role="dialog"],[role="alertdialog"]')
                .filter({ hasText: team.name })
              await expect(dialog).toContainText(host)
              await dialog.getByRole('button', { name: remove }).click()
              await expect(row).toHaveCount(0)
              await page.evaluate(async (selector) => {
                await window.api.runtimeEnvironments.connect({ selector })
              }, environment)
              await expect(row.getByText(team.name)).toBeVisible({ timeout: 20000 })
              await expect(row).not.toContainText(/离线|Offline/i)
              await expect(list.getByText(personal.name)).toHaveCount(0)
              return '移除后名片消失，重连后原助手恢复，私人助手仍不可见。'
            },
            ['M527852586876898678815984845751/discovery/sidebar']
          )
        } finally {
          await proof.close()
          await pairing.revoke()
        }
      })
    })
  }
)
