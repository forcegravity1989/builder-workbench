import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { writeOfflineProviders } from '../../support/local-desktop'
import { getTerminalContentForPtyId } from '../../../e2e/terminal/lifecycle/terminal-pty-readiness'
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
const prepareLogin = '保持选中协作主机，点击 CodeHub 登录，先不按回车'
const login = '在卡内终端按回车，等待 CodeHub 自动复查'
const remoteName = '协作主机乙'
const localName = /^(本地 Windows|Local Windows)$/i

// Only the external CLI replies differ. The desktop runs its own discovery, auth probes and IPC.
function tools(root: string, local: boolean) {
  const bin = join(root, local ? 'desktop-a' : 'desktop-b')
  writeOfflineProviders(bin)
  const replies: Record<string, string> = {
    gh: local ? 'Logged in' : '',
    'codehub-cli': local ? '' : 'LOGIN yes',
    'welink-cli': local ? 'User Token' : '',
    cb: local ? '' : 'Token Expires'
  }
  for (const [command, reply] of Object.entries(replies)) {
    writeFileSync(
      join(bin, `${command}-fixture.cjs`),
      `
const fs = require('node:fs')
const args = process.argv.slice(2).join(' ')
const codehub = '${command}' === 'codehub-cli'
const receipt = __dirname+'/login.txt'
if (args==='--version' || args==='version') console.log('2.51.0')
else if (codehub && args==='auth login --all') {
  fs.appendFileSync(receipt, 'login\\n')
} else if (args==='auth status') {
  if (codehub && fs.existsSync(receipt)) {
    fs.appendFileSync(receipt, 'checked\\n')
    console.log('LOGIN yes')
    process.exit(0)
  }
  fs.appendFileSync(__dirname+'/checks.txt', '${command}\\n')
  console.log('${reply}')
  process.exitCode=codehub ? 0 : ${reply ? 0 : 1}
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
  'M140-01 · 分别保存两台主机的 Git 前缀，重连后切换主机，四张集成卡和 CodeHub 登录仍在本机',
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
            'desktop/cloudbuild': cards,
            'desktop/login': [prepareLogin, login]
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
        description:
          '在本机打开协作项目，切换设置主机写入不同前缀，重启两端后核对偏好和集成，再从协作主机设置登录本机 CodeHub。'
      },
      {
        type: '范围',
        description:
          '本机双进程，真实卡内终端执行离线 CodeHub 登录并自动复查。未验真实账号、安装、物理双机、其他卡登录、W3、Bot 或历史偏好。'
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
      // Leave the landing page before counting checks. It periodically refreshes CLI status.
      await selectMain(host.page, repo, null)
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
        const codehubChecks = (bin: string) =>
          readFileSync(join(bin, 'checks.txt'), 'utf8')
            .split(/\r?\n/)
            .filter((name) => name === 'codehub-cli').length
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
              const checks = () => codehubChecks(desktopBins.guest)
              const count = checks()
              const hostBefore = codehubChecks(desktopBins.host)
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
              expect(codehubChecks(desktopBins.host)).toBe(hostBefore)
              return 'GitHub、WeLink 已连接，CodeHub、CloudBuild 未通过身份验证，与本机四项检测相符。协作主机没有新增 CodeHub 查询。'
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
        const codehub = section.locator('#integrations-codehub')
        const terminal = codehub.locator('[data-pty-id]')
        const hostBeforeLogin = codehubChecks(desktopBins.host)
        const receipt = join(desktopBins.guest, 'login.txt')
        const remoteReceipt = join(desktopBins.host, 'login.txt')
        const selected = page.getByRole('combobox', { name: /^(主机|Host)$/i })
        await after.check(
          prepareLogin,
          '选中的仍是协作主机。CodeHub 卡内预填完整登录命令，两端都还没有执行。',
          codehub,
          async () => {
            await expect(selected.getByText(remoteName, { exact: true })).toBeVisible()
            await codehub.getByRole('button', { name: /^(登录|Log in)$/i }).click()
            await expect(terminal).toHaveAttribute('data-pty-id', /.+/, { timeout: 30000 })
            const id = await terminal.getAttribute('data-pty-id')
            if (!id) {
              throw new Error('CodeHub 卡内没有可核对的终端')
            }
            await expect
              .poll(
                async () => {
                  const text = await getTerminalContentForPtyId(page, id, 8192)
                  return stripVTControlCharacters(text)
                    .replace(/[\r\n]/g, '')
                    .trimEnd()
                    .endsWith('codehub-cli auth login --all')
                },
                { timeout: 30000 }
              )
              .toBe(true)
            expect(existsSync(receipt)).toBe(false)
            expect(existsSync(remoteReceipt)).toBe(false)
            return '卡内终端已填 codehub-cli auth login --all，两端登录记录均为空。'
          },
          ['M019/desktop/login']
        )
        await after.check(
          login,
          '只有本机执行一次登录并重新检测，卡片自动变为已连接，协作主机没有登录请求。',
          codehub,
          async () => {
            await terminal.locator('.xterm-helper-textarea').press('Enter')
            await expect(codehub.getByText(/^(已连接|Connected)$/i)).toBeVisible({ timeout: 30000 })
            await expect(terminal).toHaveCount(0)
            await expect(selected.getByText(remoteName, { exact: true })).toBeVisible()
            const log = readFileSync(receipt, 'utf8').trim().split(/\r?\n/)
            expect(log[0]).toBe('login')
            expect(log.filter((entry) => entry === 'login')).toHaveLength(1)
            expect(log).toContain('checked')
            expect(codehubChecks(desktopBins.host)).toBe(hostBeforeLogin)
            expect(existsSync(remoteReceipt)).toBe(false)
            return '本机执行一次登录并重新检测，CodeHub 已连接，卡内终端已关闭，协作主机无登录记录。'
          },
          ['M019/desktop/login']
        )
      } finally {
        await after.close()
      }
    } finally {
      await pairing.revoke()
    }
  }
)
