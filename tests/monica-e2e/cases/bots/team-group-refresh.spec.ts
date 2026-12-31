import { dirname } from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { workbenchFrameFlags } from '../../../e2e/app-fixtures/workbench-launch-args'
import { createRestartSession } from '../../../e2e/desktop/electron-fixtures/orca-restart'
import { evidence } from '../../support/evidence'
import { withLocalBots } from '../../support/local-bots'
import { withLocalDesktop, type LocalDesktop } from '../../support/local-desktop'
import { checkMode, withMembers } from '../../support/permission-pair'
import { pointNotes } from '../../support/point-notes'
import { projectTest as test } from '../../support/project-links'
import { withGroupProvider } from './group-new-member'
import { addItem, holdList, itemLauncher, listen, owner } from './team-group-refresh'

const feature = 'M527852586876898678815984845751'
const lower = '暂缓含私人新名字的完整名单，降权后在原窗口重连，再放行旧结果'
const withdraw = '收回最后一位团队助手，两位私人助手各新建待办，核对访客的通知和空名单'
const key = `${feature}/discovery/refresh`
const marker = '迟到的笔记名'

async function watch(page: Page, personal: string, team: string, token: string) {
  return page.evaluateHandle(
    ({ personal, team, marker, token }) => {
      const exposed = (text: string | null) =>
        [marker, token, '私有待办终点'].some((s) => text?.includes(s))
      let bad = false
      let privateGone = false
      let withdrawn = false
      const inspect = (node: Node) => {
        if (exposed(node.textContent)) {
          bad = true
        }
        if (node instanceof Element) {
          const has = (selector: string) => node.matches(selector) || !!node.querySelector(selector)
          if ((privateGone && has(personal)) || (withdrawn && has(team))) {
            bad = true
          }
        }
      }
      const observer = new MutationObserver((changes) => {
        for (const change of changes) {
          if (change.type === 'characterData') {
            inspect(change.target)
            if (exposed(change.oldValue)) {
              bad = true
            }
          }
          change.addedNodes.forEach(inspect)
        }
      })
      observer.observe(document.body, {
        childList: true,
        characterData: true,
        characterDataOldValue: true,
        subtree: true
      })
      return {
        privateGone() {
          privateGone = true
        },
        withdrawn() {
          withdrawn = true
        },
        bad: () => bad,
        stop: () => observer.disconnect()
      }
    },
    { personal, team, marker, token }
  )
}

test.use({ trace: 'off' })
test(
  'M527852586876898678815984845751-10 · 只读重连后迟到的完整名单不生效，收回最后一位助手再建待办也不泄露',
  {
    annotation: [
      ...pointNotes(feature, { 'discovery/refresh': [lower, withdraw] }),
      { type: '环境', description: '本机双进程' },
      {
        type: '场景',
        description: '主人给私人助手改名，降权后访客重连，检查迟到的旧名单，再收回另一位助手。'
      },
      {
        type: '前提',
        description: 'Windows 隔离回环配对，同版 build:cli 产物，未配置 Claude 凭据或外部服务。'
      },
      {
        type: '范围',
        description:
          '只延迟访客主进程已收到的真实名单，不改响应。助手用离线程序在自己会话调用命令行创建待办，未调用真实模型或跨物理机。'
      }
    ]
  },
  async ({ projects }, info) => {
    test.skip(
      process.platform !== 'win32' || process.env.MONICA_E2E_PAIRED !== '1',
      '须显式选择 Windows 回环配对'
    )
    if (
      process.env.ORCA_PAIRING_CODE ||
      process.env.ORCA_REMOTE_PAIRING ||
      process.env.ORCA_ENVIRONMENT ||
      process.env.ORCA_CLI_COMMAND ||
      process.env.ORCA_USER_DATA_PATH
    ) {
      throw new Error('不可继承其他桌面或主机')
    }
    const root = dirname(projects.A)
    await withGroupProvider(root, () =>
      withLocalDesktop(info, async (host) => {
        info.setTimeout(420000)
        const { token, command } = itemLauncher(root, host.userDataDir)
        await host.page.evaluate(
          (wrapper) =>
            window.__store!.getState().updateSettingsOrThrow({
              nativeChatProviders: { claude: true, codex: true },
              defaultTuiAgent: 'claude',
              claudeCodeThemeSyncOffer: 'settled',
              agentCmdOverrides: { claude: wrapper }
            }),
          command
        )
        expect(
          await host.page.evaluate(
            async () => (await window.api.settings.get()).agentCmdOverrides?.claude
          )
        ).toBe(command)
        const session = createRestartSession(info, {
          WORKBENCH_SHELL: '1',
          VITE_WORKBENCH_SHELL: '1',
          ORCA_PRODUCT_NAME: 'Workbench',
          MONICA_E2E_DESKTOP_NETWORK: '1',
          ORCA_BACKGROUND_LAUNCH: '1'
        })
        const launch = async () => {
          const opened = await session.launch({ extraArgs: [...workbenchFrameFlags] })
          try {
            await opened.page.waitForFunction(
              () => window.__store?.getState().workspaceSessionReady
            )
            return opened
          } catch (error) {
            await session.close(opened.app)
            throw error
          }
        }
        let current = await launch().catch(async (error) => {
          await session.dispose()
          throw error
        })
        const guest: LocalDesktop = {
          get page() {
            return current.page
          },
          get pid() {
            return current.app.process().pid!
          },
          userDataDir: session.userDataDir,
          async restart() {
            await session.close(current.app)
            current = await launch()
            return current.page
          }
        }
        const pair = { host, guest }
        try {
          await withMembers(pair, projects.A, async ({ first }) => {
            const page = guest.page
            const { environmentId: selector, deviceId } = first.target
            const mode = async (accessMode: 'team-read' | 'full') => {
              expect(
                await host.page.evaluate((args) => window.api.mobile.setRuntimeAccessMode(args), {
                  deviceId,
                  accessMode
                })
              ).toMatchObject({ accessMode })
              await checkMode(pair, first, accessMode)
            }
            await withLocalBots(page, ['笔记'], async ([here]) =>
              withLocalBots(host.page, ['笔记', '研发'], async ([personal, team]) => {
                const set = (botId: string, updates: Record<string, string>) =>
                  owner(host.page, 'bots.update', { botId, updates })
                await set(team.id, { teamVisibility: 'team' })
                const list = page.locator('[data-bot-sidebar-list]')
                const expand = page.getByRole('button', { name: /展开 Bots|Expand Bots/i })
                await expect(list.or(expand).filter({ visible: true }).first()).toBeVisible()
                if (await expand.isVisible()) {
                  await expand.click()
                }
                const entry = (id: string) =>
                  `[data-bot-sidebar-entry="runtime:${encodeURIComponent(selector)}/${id}"]`
                const local = list.locator(`[data-bot-sidebar-entry="local/${here.id}"]`)
                const secret = list.locator(entry(personal.id))
                const publicRow = list.locator(entry(team.id))
                await expect(local).toContainText(here.name)
                await expect(publicRow).toContainText(team.name, { timeout: 30000 })
                await expect(secret).toHaveCount(0)
                await mode('full')
                await expect(secret).toContainText(personal.name, { timeout: 30000 })
                const proof = await evidence(page, info)
                const monitor = await watch(page, entry(personal.id), entry(team.id), token)
                try {
                  await proof.check(
                    lower,
                    '原窗口中私人新名字从未出现，新名单仅有远端研发，本机同名助手仍在。',
                    list,
                    async () => {
                      const gate = await holdList(
                        current.app,
                        selector,
                        personal.id,
                        marker,
                        team.id
                      )
                      try {
                        await set(personal.id, { name: marker })
                        await expect
                          .poll(() => gate.evaluate((g) => g.state.held), { timeout: 30000 })
                          .toBe(true)
                        await mode('team-read')
                        await page.evaluate(
                          (selector) => window.api.runtimeEnvironments.disconnect({ selector }),
                          selector
                        )
                        await expect
                          .poll(() =>
                            host.page.evaluate(
                              async (id) =>
                                (await window.api.mobile.listRuntimeAccessGrants()).grants.find(
                                  (g) => g.deviceId === id
                                )?.connected,
                              deviceId
                            )
                          )
                          .toBe(false)
                        expect(
                          await page.evaluate(
                            (selector) => window.api.runtimeEnvironments.connect({ selector }),
                            selector
                          )
                        ).toMatchObject({ ok: true })
                        await checkMode(pair, first, 'team-read')
                        await gate.evaluate((g) => g.release())
                        await expect
                          .poll(() => gate.evaluate((g) => g.state.fresh), { timeout: 30000 })
                          .toBe(true)
                        expect(await gate.evaluate((g) => g.state)).toEqual({
                          held: true,
                          released: true,
                          overlap: false,
                          fresh: true
                        })
                        await page.evaluate(
                          () =>
                            new Promise<void>((resolve) =>
                              setTimeout(() => setTimeout(resolve, 0), 0)
                            )
                        )
                        expect(await monitor.evaluate((m) => m.bad())).toBe(false)
                        await gate.evaluate((g) => g.resume())
                        await expect(secret).toHaveCount(0, { timeout: 30000 })
                        await monitor.evaluate((m) => m.privateGone())
                        await expect(publicRow).toContainText(team.name)
                        await expect(publicRow).toContainText(/只读|read.only/i)
                        await expect(local).toContainText(here.name)
                        expect(await monitor.evaluate((m) => m.bad())).toBe(false)
                        return '完整名单确含私人新名。降为只读后同一成员断开再连，旧响应释放后新读取只含研发。私人新名未上屏。'
                      } finally {
                        await gate.evaluate((g) => g.restore())
                      }
                    },
                    [key]
                  )
                  await proof.check(
                    withdraw,
                    '两条待办均归原助手和原会话，访客只收到刷新通知，名单和计数不含私人信息。',
                    list,
                    async () => {
                      const probe = await listen(page, selector)
                      const empty = async () => {
                        for (const [method, expected] of [
                          ['bots.list', { botsEnabled: true, bots: [] }],
                          ['bots.roster', { bots: [] }],
                          ['pairedServerAsks.list', { cards: [] }]
                        ] as const) {
                          const reply = await page.evaluate(
                            (args) => window.api.runtimeEnvironments.call(args),
                            { selector, method, params: {} }
                          )
                          expect(reply.ok && reply.result).toEqual(expected)
                        }
                        await expect(secret).toHaveCount(0)
                        await expect(publicRow).toHaveCount(0)
                        await expect(local).toContainText(here.name)
                        expect(await monitor.evaluate((m) => m.bad())).toBe(false)
                      }
                      try {
                        const before = await probe.count()
                        await set(team.id, { teamVisibility: 'personal' })
                        await expect.poll(probe.count, { timeout: 30000 }).toBeGreaterThan(before)
                        await expect(publicRow).toHaveCount(0, { timeout: 30000 })
                        await monitor.evaluate((m) => m.withdrawn())
                        await empty()
                        const reads = []
                        for (const [i, bot] of [personal, team].entries()) {
                          reads.push(await addItem(host.page, bot.id, `${token}-${i + 1}`))
                          // Item-only notices are suppressed for read-only members. A later rename provides a delivery barrier.
                          const mark = await probe.count()
                          await set(bot.id, { name: `私有待办终点${i + 1}` })
                          await expect.poll(probe.count, { timeout: 20000 }).toBeGreaterThan(mark)
                          const denied = await page.evaluate(
                            (args) => window.api.runtimeEnvironments.call(args),
                            { selector, method: 'bots.items.owner.list', params: { botId: bot.id } }
                          )
                          expect(denied).toMatchObject({ ok: false, error: { code: 'forbidden' } })
                          expect(denied).not.toHaveProperty('result')
                          expect(JSON.stringify(denied)).not.toContain(bot.id)
                          expect(JSON.stringify(denied)).not.toContain(token)
                          await empty()
                        }
                        for (const read of reads) {
                          await read()
                        }
                        await checkMode(pair, first, 'team-read')
                        await empty()
                        return `主人复读两条不同待办及所属聊天。访客两次请求明细均被拒绝，远端为空，本机笔记保留。收到 ${await probe.count()} 条不带明细的助手刷新。`
                      } finally {
                        await probe.close()
                      }
                    },
                    [key]
                  )
                } finally {
                  await monitor.evaluate((m) => m.stop()).finally(() => proof.close())
                }
              })
            )
          })
        } finally {
          await session.dispose(current.app)
        }
      })
    )
  }
)
