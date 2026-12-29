import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { writeWindowsCliLaunchers } from '../../../e2e/app-fixtures/windows-cli-launchers'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { selectMain } from '../../support/paired-worktree'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const save = '在同一设置页分别给本机和协作主机填写 Git 前缀'
const restore = '重启两端，重连原主机并逐台读回分支前缀'
const localCards = '在协作项目里选本机，对照两端工具检查四张集成卡'
const remoteCards = '切到协作主机，再次比对四张集成卡'
const cards = [localCards, remoteCards]
const remoteName = '协作主机乙'
const localName = /^(本地 Windows|Local Windows)$/i

// Only the external CLI replies differ. The desktop runs its own discovery, auth probes and IPC.
function tools(root: string, local: boolean) {
  const bin = join(root, local ? 'desktop-a' : 'desktop-b')
  mkdirSync(bin)
  const replies: Record<string, string> = {
    gh: local ? 'Logged in' : '',
    'codehub-cli': local ? '' : 'LOGIN yes',
    'welink-cli': local ? 'User Token' : '',
    cb: local ? '' : 'Token Expires'
  }
  writeWindowsCliLaunchers(bin, Object.keys(replies))
  for (const [command, reply] of Object.entries(replies)) {
    writeFileSync(
      join(bin, `${command}-fixture.cjs`),
      `
const args=process.argv.slice(2).join(' ')
if (args==='--version' || args==='version') console.log('2.51.0')
else if (args==='auth status') {
  require('node:fs').appendFileSync(__dirname+'/checks.txt', '${command}\\n')
  console.log('${reply}')
  process.exitCode=${reply ? 0 : 1}
} else process.exitCode=1
`
    )
  }
  return bin
}

test.use({
  trace: 'off',
  desktopBins: async ({ projects }, provide) => {
    test.skip(
      process.platform !== 'win32' || process.env.MONICA_E2E_PAIRED !== '1',
      '仅用于 Windows 本机配对'
    )
    const root = dirname(projects.A)
    await provide({ guest: tools(root, true), host: tools(root, false) })
  }
})

async function gitSettings(page: Page) {
  await page.evaluate(() => {
    const state = window.__store!.getState()
    state.openSettingsTarget({ pane: 'git', repoId: null })
    state.openSettingsPage()
  })
  const field = page.getByRole('textbox', { name: /^(分支前缀|Branch prefix)$/i })
  const custom = page
    .locator('[data-settings-search-title="分支前缀"],[data-settings-search-title="Branch prefix"]')
    .getByRole('button', { name: /^(自定义|Custom)$/i })
  await expect(custom).toBeVisible()
  return { field, custom }
}

async function choose(page: Page, local: boolean) {
  const picker = page.getByRole('combobox', { name: /^(主机|Host)$/i })
  await picker.click()
  const name = local ? localName : remoteName
  await page
    .getByRole('option')
    .filter({ has: page.getByText(name, { exact: true }) })
    .click()
  await expect(picker.getByText(name, { exact: true })).toBeVisible()
}

async function prefix(page: Page) {
  return page.evaluate(async () => {
    const s = await window.api.settings.get()
    return s.branchPrefix === 'custom' ? s.branchPrefixCustom : null
  })
}

async function checkTools(page: Page, bin: string, local: boolean) {
  const connected = { installed: true, authenticated: local }
  const other = { installed: true, authenticated: !local }
  const status = await page.evaluate(() => window.api.preflight.check({ force: true }))
  expect(status).toMatchObject({
    gh: connected,
    codehub: other,
    welink: connected,
    cloudbuild: other
  })
  const reads = readFileSync(join(bin, 'checks.txt'), 'utf8').split(/\r?\n/)
  expect(reads).toEqual(expect.arrayContaining(['gh', 'codehub-cli', 'welink-cli', 'cb']))
}

test(
  'M140-01 · 分别保存两台主机的 Git 前缀，重连后切换主机，四张集成卡仍显示本机状态',
  {
    annotation: [
      ...pointNotes(
        'M140',
        { 'preferences/git': [save, restore], 'accounts/desktop': cards },
        {
          M019: {
            'desktop/github': cards,
            'desktop/codehub': cards,
            'desktop/welink': cards,
            'desktop/cloudbuild': cards
          }
        }
      ),
      { type: '环境', description: '本机双进程' },
      {
        type: '前提',
        description:
          'Windows 两个临时配置回环配对，完全访问。两套离线命令行工具分别报告相反的登录状态。'
      },
      {
        type: '场景',
        description: '在本机打开协作项目，切换设置主机写入不同前缀，重启两端后核对偏好和集成。'
      },
      {
        type: '范围',
        description:
          '只验本机双进程的 Git 偏好与四张卡，不安装工具、不登录、不接入真实服务，未验物理双机、W3、Bot 或历史偏好。'
      }
    ]
  },
  async ({ pair, projects, desktopBins }, info) => {
    if (!desktopBins) {
      throw new Error('缺少隔离工具目录')
    }
    info.setTimeout(360000)
    const { guest, host } = pair
    const repo = await host.page.evaluate(async (path) => {
      const result = await window.api.repos.add({ path })
      if ('error' in result) {
        throw new Error('未能登记临时项目')
      }
      return result.repo.displayName
    }, projects.A)
    const pairing = await fullDesktopPair(pair, remoteName)
    const saved = async () => {
      await expect
        .poll(() => Promise.all([prefix(guest.page), prefix(host.page)]), { timeout: 20000 })
        .toEqual(['desktop-a', 'desktop-b'])
    }
    try {
      const environment = await pairing.connect(false)
      await selectMain(guest.page, repo, environment)
      const before = await evidence(guest.page, info)
      try {
        const { field, custom } = await gitSettings(guest.page)
        await before.check(
          save,
          '本机写入 desktop-a，协作主机写入 desktop-b，互不覆盖。',
          field,
          async () => {
            const original = await prefix(host.page)
            for (const local of [true, false]) {
              await choose(guest.page, local)
              await custom.click()
              await expect(field).toBeEditable()
              await field.fill(local ? 'desktop-a' : 'desktop-b')
              if (local) {
                await expect.poll(() => prefix(guest.page)).toBe('desktop-a')
                expect(await prefix(host.page)).toBe(original)
              }
            }
            await saved()
            return '两端从各自设置读回 desktop-a 和 desktop-b。'
          },
          ['M140/preferences/git']
        )
      } finally {
        await before.close()
      }
      await guest.restart(async () => {
        await host.restart()
      })
      const page = guest.page
      expect(await pairing.connect(true)).toBe(environment)
      await selectMain(page, repo, environment)
      const after = await evidence(page, info)
      try {
        const { field } = await gitSettings(page)
        await after.check(
          restore,
          '两端保存值与设置页逐台切换显示的前缀一致。',
          field,
          async () => {
            await saved()
            for (const local of [true, false]) {
              await choose(page, local)
              await expect(field).toBeEditable()
              await expect(field).toHaveValue(local ? 'desktop-a' : 'desktop-b')
            }
            return '复用原配对记录，本机仍是 desktop-a，协作主机仍是 desktop-b。'
          },
          ['M140/preferences/git']
        )
        const section = page.locator('[data-settings-section="integrations"]')
        await page
          .locator('[data-settings-sidebar]')
          .getByText(/^(集成|Integrations)$/i)
          .click()
        for (const local of [true, false]) {
          await after.check(
            local ? localCards : remoteCards,
            '两端状态相反。四张卡均与本机一致，GitHub、WeLink 已连接，CodeHub、CloudBuild 未通过身份验证。',
            section,
            async () => {
              await choose(page, local)
              await checkTools(page, desktopBins.guest, true)
              await checkTools(host.page, desktopBins.host, false)
              const codehub = section.locator('#integrations-codehub')
              await expect(codehub.getByText(/^(未通过身份验证|Not authenticated)$/i)).toBeVisible({
                timeout: 30000
              })
              const expand = codehub
                .locator('button[aria-expanded="false"]')
                .filter({ hasText: 'CodeHub' })
              if (await expand.isVisible()) {
                await expand.click()
              }
              const checks = () =>
                readFileSync(join(desktopBins.guest, 'checks.txt'), 'utf8')
                  .split(/\r?\n/)
                  .filter((name) => name === 'codehub-cli').length
              const count = checks()
              await codehub.getByRole('button', { name: /^(重新检查|Re-check)$/i }).click()
              await expect.poll(checks, { timeout: 30000 }).toBeGreaterThan(count)
              for (const id of ['github', 'codehub', 'welink', 'cloudbuild']) {
                const expected =
                  id === 'github' || id === 'welink'
                    ? /^(已连接|Connected)$/i
                    : /^(未通过身份验证|Not authenticated)$/i
                await expect(
                  section.locator(`#integrations-${id}`).getByText(expected)
                ).toBeVisible({ timeout: 30000 })
              }
              return 'GitHub、WeLink 已连接，CodeHub、CloudBuild 未通过身份验证，与本机四项检测相符。'
            },
            [
              'M140/accounts/desktop',
              'M019/desktop/github',
              'M019/desktop/codehub',
              'M019/desktop/welink',
              'M019/desktop/cloudbuild'
            ]
          )
        }
      } finally {
        await after.close()
      }
    } finally {
      await pairing.revoke()
    }
  }
)
