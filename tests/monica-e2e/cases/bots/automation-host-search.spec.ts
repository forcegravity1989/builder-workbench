import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'
import { handleStatusNotice } from '../../support/status-notice'

const match = '在自动化筛选器里搜索两个授权方各有的同名主机'
const retain = '选中配对主机后清空查询，再核对展开项、勾选和任务'
const twin = 'Zebra Build'
const local = '访客的停用周报'
const remote = '协作方的停用周报'
const condition = 'M129/host/search'

test.use({ trace: 'off' })
test(
  'M129-03 · 超过 50 个主机选项时搜索同名项，清空搜索仍只选中协作方的主机',
  {
    annotation: [
      ...pointNotes('M129', { 'host/search': [match, retain] }),
      { type: '环境', description: '本机双进程' },
      {
        type: '场景',
        description: '本机的一个 SSH 目标与配对主机同名，两份隔离档案各有一条停用的自动化。'
      },
      {
        type: '前提',
        description: 'Windows 隔离双进程，使用本机回环配对和 51 个未连接的回环地址。'
      },
      {
        type: '范围',
        description:
          '只保存测试主机资料，不连接 SSH 或执行任务。结束时释放配对，随桌面销毁临时配置。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    const page = pair.guest.page
    await handleStatusNotice(page)
    for (const [desktop, path, name] of [
      [pair.guest, projects.A, local],
      [pair.host, projects.B, remote]
    ] as const) {
      await desktop.page.evaluate(
        async ({ path, name }) => {
          const added = await window.api.repos.add({ path })
          if ('error' in added) {
            throw new Error('未登记本次测试仓库')
          }
          const reply = await window.api.runtime.call({
            method: 'automation.create',
            params: {
              name,
              repo: `id:${added.repo.id}`,
              prompt: 'Test only',
              agentId: 'codex',
              rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
              dtstart: Date.parse('2099-01-01T09:00:00Z'),
              timezone: 'UTC',
              enabled: false
            }
          })
          if (!reply.ok) {
            throw new Error('未能新建停用的测试任务')
          }
          await window.__store!.getState().fetchRepos({ runtimeEnvironmentId: null })
        },
        { path, name }
      )
    }
    // Save through the same registry as the SSH settings pane. No connect or credential request.
    const count = await page.evaluate(async (twin) => {
      const ssh = window.api.ssh
      if ((await ssh.listTargets()).length) {
        throw new Error('需要空白主机配置')
      }
      const ids = new Set<string>()
      for (let i = 0; i < 51; i++) {
        const { target } = await ssh.addTarget({
          target: {
            host: '127.0.0.1',
            port: 51000 + i,
            username: 'fixture',
            label: i === 50 ? twin : `Build ${i}`,
            reconnectOnLaunch: false,
            source: 'manual',
            allowRemoteCliControl: false
          }
        })
        ids.add(target.id)
      }
      const targets = await ssh.listTargets()
      if (targets.some((t) => !ids.has(t.id) || t.reconnectOnLaunch !== false)) {
        throw new Error('主机资料与测试配置不符')
      }
      const state = window.__store!.getState()
      state.setSshTargetsMetadata(targets)
      await state.updateSettingsOrThrow({ showAutomationsButton: true })
      return new Set(targets.map((t) => t.id)).size
    }, twin)
    expect(count).toBe(51)
    const link = await fullDesktopPair(pair, twin)
    try {
      await link.connect(false)
      await page.getByRole('button', { name: /^(自动化|Automations)$/i }).click()
      const rows = page.locator('[data-automation-row-id]:visible')
      await expect(rows).toHaveCount(2, { timeout: 30000 })
      for (const name of [local, remote]) {
        await expect(rows.filter({ hasText: name })).toHaveCount(1)
      }
      const menu = page
        .getByRole('menu')
        .filter({ has: page.getByRole('menuitemcheckbox', { name: /^(所有主机|All hosts)$/i }) })
      const groups = menu.locator('[role=menuitem][aria-expanded]')
      const input = menu.getByRole('textbox')
      const twins = menu.getByRole('menuitemcheckbox', { name: twin, exact: true })
      const proof = await evidence(page, info)
      try {
        await proof.check(
          match,
          '起初折叠的两组都展开，各出现一个同名选项。',
          menu,
          async () => {
            await page.locator('[data-rail-page-filter]:visible').click()
            await page.getByRole('menuitem', { name: /^(主机|Host)$/i }).press('ArrowRight')
            await expect(groups).toHaveCount(2)
            for (const group of [groups.first(), groups.last()]) {
              await expect(group).toHaveAttribute('aria-expanded', 'false')
            }
            await expect(groups.first()).toContainText('52')
            await expect(groups.last().getByText(twin, { exact: true })).toBeVisible()
            await input.fill(twin)
            await expect(twins).toHaveCount(2)
            for (const group of [groups.first(), groups.last()]) {
              await expect(group).toHaveAttribute('aria-expanded', 'true')
              await expect(
                group
                  .locator('xpath=following-sibling::*[1]')
                  .getByRole('menuitemcheckbox', { name: twin, exact: true })
              ).toBeVisible()
            }
            return '本机及 51 个保存的地址与配对主机分成两组，搜索后两组都展开，各有一个 Zebra Build。'
          },
          [condition]
        )
        await proof.check(
          retain,
          '清空后仅协作组展开并保持勾选，列表只剩协作方的周报。',
          menu,
          async () => {
            await twins.last().click()
            await expect(twins.last()).toHaveAttribute('aria-checked', 'true')
            await input.fill('')
            await expect(input).toHaveValue('')
            await expect(groups.first()).toHaveAttribute('aria-expanded', 'false')
            await expect(groups.last()).toHaveAttribute('aria-expanded', 'true')
            await expect(twins).toHaveCount(1)
            await expect(twins).toHaveAttribute('aria-checked', 'true')
            await expect(rows).toHaveCount(1)
            await expect(rows).toContainText(remote)
            await expect(rows.filter({ hasText: local })).toHaveCount(0)
            return `本机组收起，协作方组展开，唯一勾选为配对主机；唯一可见任务为${remote}。`
          },
          [condition]
        )
      } finally {
        await proof.close()
      }
    } finally {
      await link.revoke()
    }
  }
)
