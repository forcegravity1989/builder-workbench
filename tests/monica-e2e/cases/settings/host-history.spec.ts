import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { selectMain } from '../../support/paired-worktree'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const remote = '历史协作机'
const choices = [
  {
    key: 'codexShareHistoryAcrossAccounts',
    name: /在账户之间共享 Codex 历史记录|Share Codex history across accounts/i,
    pane: 'agents',
    action: '重启两端，切换主机查看 Codex 跨账号共享历史',
    id: 'preferences/codex',
    local: true
  },
  {
    key: 'terminalScopeHistoryByWorktree',
    name: /按工作区保存 Shell 历史记录|Save shell history by workspace/i,
    pane: 'terminal',
    action: '切换主机查看按工作区保存 Shell 历史',
    id: 'preferences/shell',
    local: false
  }
] as const
type Choice = (typeof choices)[number]

async function switchOn(page: Page, choice: Choice, local: boolean) {
  await page.evaluate((pane) => {
    const s = window.__store!.getState()
    s.openSettingsTarget({ pane, repoId: null })
    s.openSettingsPage()
  }, choice.pane)
  const selector = page.getByRole('combobox', { name: /^(主机|Host)$/i })
  const name = local ? /^(本地 Windows|Local Windows)$/i : remote
  await selector.click()
  await page
    .getByRole('option')
    .filter({ has: page.getByText(name, { exact: true }) })
    .click()
  await expect(selector.getByText(name, { exact: true })).toBeVisible()
  const control = page.getByRole('switch', { name: choice.name })
  await expect(control).toBeEnabled()
  await control.scrollIntoViewIfNeeded()
  return control
}

test.use({ trace: 'off' })
test(
  'M140-02 · 两台电脑使用相反的 Codex 和 Shell 历史设置，重启后各自保留',
  {
    annotation: [
      ...pointNotes('M140', Object.fromEntries(choices.map((c) => [c.id, c.action]))),
      { type: '环境', description: '本机双进程' },
      {
        type: '场景',
        description:
          '在本机打开 Codex 跨账号共享历史、关闭按工作区保存 Shell 历史。将协作机设成相反值。'
      },
      {
        type: '前提',
        description:
          'Windows 两个独立配置，通过仅本机的临时链接完全访问。先将开关调到目标值的反面，再分别切换。'
      },
      {
        type: '范围',
        description:
          '检查设置页切换和重启后两个主机各自的保存值。未登录真实账号，未执行历史同步或 Shell 命令。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    test.skip(process.platform !== 'win32', '核对 Windows 的本机入口')
    info.setTimeout(300000)
    const { guest, host } = pair
    const repo = await host.page.evaluate(async (folder) => {
      const result = await window.api.repos.add({ path: folder })
      if ('error' in result) {
        throw new Error('协作项目登记失败')
      }
      return result.repo.displayName
    }, projects.A)
    const pairing = await fullDesktopPair(pair, remote)
    try {
      const environment = await pairing.connect(false)
      await selectMain(guest.page, repo, environment)
      const own = (page: Page, c: Choice) =>
        page.evaluate(async (key) => (await window.api.settings.get())[key], c.key)
      const values = (c: Choice) => Promise.all([own(guest.page, c), own(host.page, c)])
      for (const c of choices) {
        for (const local of [true, false]) {
          const expected = local ? c.local : !c.local
          const control = await switchOn(guest.page, c, local)
          const owner = local ? guest : host
          const other = local ? host : guest
          const previous = await own(other.page, c)
          if ((await control.getAttribute('aria-checked')) === String(expected)) {
            await control.click()
            await expect.poll(() => own(owner.page, c)).toBe(!expected)
          }
          await expect(control).toHaveAttribute('aria-checked', String(!expected))
          await expect(control).toBeEnabled()
          await control.click()
          await expect.poll(() => own(owner.page, c)).toBe(expected)
          await expect(control).toHaveAttribute('aria-checked', String(expected))
          expect(await own(other.page, c)).toBe(previous)
        }
        await expect.poll(() => values(c)).toEqual([c.local, !c.local])
      }
      await guest.restart(async () => {
        await host.restart()
      })
      await selectMain(host.page, repo, null)
      expect(await pairing.connect(true)).toBe(environment)
      await selectMain(guest.page, repo, environment)
      const proof = await evidence(guest.page, info)
      try {
        for (const c of choices) {
          const control = guest.page.getByRole('switch', { name: c.name })
          const result = c.local ? '本机开启、协作机关闭' : '本机关闭、协作机开启'
          await proof.check(
            c.action,
            `${result}，两端各自读回值与切换显示一致。`,
            control,
            async () => {
              await expect.poll(() => values(c)).toEqual([c.local, !c.local])
              for (const local of [true, false]) {
                const current = await switchOn(guest.page, c, local)
                await expect(current).toHaveAttribute(
                  'aria-checked',
                  String(local ? c.local : !c.local)
                )
              }
              return `重连原电脑后，${result}。两端设置记录和开关显示均一致。`
            },
            [`M140/${c.id}`]
          )
        }
      } finally {
        await proof.close()
      }
    } finally {
      await pairing.revoke()
    }
  }
)
