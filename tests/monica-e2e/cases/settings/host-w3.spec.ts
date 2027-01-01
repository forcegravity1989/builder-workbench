import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, expect, test, type Browser, type Page } from '@playwright/test'
import { pointNotes } from '../../support/point-notes'

const action = '在甲的 Git 设置选乙再切回甲，每次进入内网账户对照两端的 W3，返回 Git 设置核对主机'
const env = process.env
const remote = '协作主机乙'
const selected =
  process.platform === 'win32' &&
  env.MONICA_E2E_PRIVATE_DESKTOP === '1' &&
  env.MONICA_E2E_CASE === 'M140-03' &&
  env.MONICA_E2E_W3_TEST === 'authorized-pair'

function target(value: string | undefined) {
  if (!value || !/^[1-9]\d{0,8}:[1-9]\d{3,4}$/.test(value)) {
    throw new Error('两端均需指定测试进程和调试端口')
  }
  const [pid, port] = value.split(':').map(Number)
  if (port < 1024 || port > 65535) {
    throw new Error('调试端口无效')
  }
  return { pid, port }
}

// Reject a personal desktop or an unrelated listener before opening either debug endpoint.
function checkMachine() {
  if (
    !env.SystemRoot ||
    env.DEBUG ||
    env.PWDEBUG ||
    env.ORCA_E2E_FORWARD_APP_LOGS === '1' ||
    env.ORCA_E2E_RECORD_VIDEO === '1'
  ) {
    throw new Error('不能在录制或调试模式下核对账户')
  }
  const a = target(env.MONICA_E2E_W3_A)
  const b = target(env.MONICA_E2E_W3_B)
  if (a.pid === b.pid || a.port === b.port) {
    throw new Error('须使用不同的两个应用进程')
  }
  const script = String.raw`
    $ErrorActionPreference='Stop'
    $who=[Security.Principal.WindowsIdentity]::GetCurrent()
    if ($who.Name -ine $env:MONICA_E2E_DISPOSABLE_USER -or
        $who.Name -notmatch ('^'+[regex]::Escape($env:COMPUTERNAME)+'\\MonicaE2E[A-Za-z0-9_-]*$') -or
        ([Security.Principal.WindowsPrincipal]::new($who)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {throw 'Account'}
    if((Get-CimInstance Win32_ComputerSystem).Model -notmatch '^(Virtual Machine|VirtualBox|VMware Virtual Platform|KVM|Standard PC.*)$'){throw 'VM'}
    foreach ($item in @($env:MONICA_E2E_W3_A,$env:MONICA_E2E_W3_B)) {
      $id,$port=$item.Split(':')
      $app=Get-CimInstance Win32_Process -Filter "ProcessId=$id"
      if ($app.ExecutablePath -ine $env:EXPECTED_ELECTRON -or
          (Invoke-CimMethod -InputObject $app -MethodName GetOwnerSid).Sid -ne $who.User.Value) {throw 'Process'}
      $bindings=@(Get-NetTCPConnection -State Listen -LocalPort $port)
      if ($bindings.Count -ne 1 -or $bindings[0].LocalAddress -ne '127.0.0.1' -or $bindings[0].OwningProcess -ne $id) {throw 'Listener'}
    }
    'ok'
  `
  try {
    const result = execFileSync(
      resolve(env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', script],
      {
        windowsHide: true,
        timeout: 30000,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        env: {
          ...env,
          EXPECTED_ELECTRON: realpathSync.native('node_modules/electron/dist/electron.exe')
        }
      }
    )
    if (result.trim() === 'ok') {
      return [a, b]
    }
  } catch {
    // Never forward process details or native account diagnostics to the report.
  }
  throw new Error('无法确认专机、一次性账户、工作树和仅本机监听的进程')
}

async function attach({ pid, port }: ReturnType<typeof target>, connections: Browser[]) {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 12000 })
  connections.push(browser)
  const session = await browser.newBrowserCDPSession()
  const { processInfo } = await session.send('SystemInfo.getProcessInfo')
  await session.detach()
  if (processInfo.find((p) => p.type === 'browser')?.id !== pid) {
    throw new Error('调试进程已更换')
  }
  const entry = pathToFileURL(resolve('out/renderer/index.html')).href
  const pages = browser
    .contexts()
    .flatMap((c) => c.pages())
    .filter((p) => p.url().split(/[?#]/)[0] === entry)
  if (pages.length !== 1) {
    throw new Error('未找到唯一工作树主窗口')
  }
  return pages[0]
}

async function paired(a: Page, b: Page) {
  const device = await b.evaluate(async () => {
    const { grants } = await window.api.mobile.listRuntimeAccessGrants()
    return grants.length === 1 && grants[0].accessMode === 'full' ? grants[0].deviceId : null
  })
  if (!device) {
    return false
  }
  return a.evaluate(
    async ({ device, name }) => {
      const api = window.api.runtimeEnvironments
      const list = await api.list()
      const store = window.__store!.getState()
      if (
        list.length !== 1 ||
        !store.activeWorktreeId ||
        !store.repos.some(
          (r) =>
            r.executionHostId === `runtime:${encodeURIComponent(list[0].id)}` &&
            store.worktreesByRepo[r.id]?.some((w) => w.id === store.activeWorktreeId)
        )
      ) {
        return false
      }
      const state = (await api.getStatusSnapshots()).find((s) => s.environmentId === list[0]?.id)
      return (
        list.length === 1 &&
        list[0].name === name &&
        list[0].endpoints.length > 0 &&
        list[0].endpoints.every((e) => new URL(e.endpoint).hostname === '127.0.0.1') &&
        state?.transport === 'ready' &&
        state.verification === 'verified' &&
        state.status?.pairedDeviceId === device &&
        state.status.accessMode === 'full'
      )
    },
    { device, name: remote }
  )
}

// Only a per-run salted comparison value leaves the renderer. Never pass identity text to a locator.
async function identity(page: Page, salt: string, visible: boolean) {
  return page.evaluate(
    async ({ salt, visible }) => {
      const status = await window.api.w3Account.status('settings')
      if (
        status.state !== 'signed-in' ||
        !status.identity?.employeeNo.trim() ||
        !status.identity.displayName.trim()
      ) {
        return null
      }
      const { employeeNo, displayName } = status.identity
      if (visible) {
        const card = document.getElementById('internal-accounts-w3')
        const field = card?.querySelector('strong')
        const number = card?.querySelector('p')
        if (
          !field?.getClientRects().length ||
          !number?.getClientRects().length ||
          field.innerText.trim() !== displayName.trim() ||
          number.innerText.trim() !== `工号 ${employeeNo}` ||
          !card?.innerText.includes('已登录')
        ) {
          return null
        }
      }
      const bytes = new TextEncoder().encode(`${salt}|${employeeNo.trim()}`)
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).join('.')
    },
    { salt, visible }
  )
}

const picker = (page: Page) => page.getByRole('combobox', { name: /^(主机|Host)$/i })
async function choose(page: Page, name: string | RegExp) {
  await picker(page).click({ timeout: 5000 })
  await page
    .getByRole('option')
    .filter({ has: page.getByText(name, { exact: true }) })
    .click({ timeout: 5000 })
  await picker(page).getByText(name, { exact: true }).waitFor({ state: 'visible', timeout: 5000 })
}

test.use({ trace: 'off', video: 'off', screenshot: 'off' })
test(
  'M140-03 · 在甲切换设置主机时，甲乙的 W3 账户各自保持不变',
  {
    annotation: [
      ...pointNotes('M140', { 'accounts/w3': action }),
      { type: '环境', description: '企业网络专机' },
      {
        type: '场景',
        description: '甲已打开乙的共享项目。两个已配对桌面分别登录不同的 W3 测试身份。'
      },
      {
        type: '前提',
        description:
          '一次性 Windows 虚拟机，两份独立配置，甲仅连接协作主机乙，乙只有甲一份完全访问授权。'
      },
      {
        type: '范围',
        description:
          '只切换设置主机，核对本机 W3 状态与页面姓名和工号。无截图，不登录或退出，不验证 Bot、物理双机或持久化。'
      }
    ]
  },
  async ({ browserName }, info) => {
    test.skip(!selected, '仅在预配两个独立 W3 测试身份的专机显式执行')
    expect(browserName).toBe('chromium')
    info.setTimeout(150000)
    await test.step(action, async () => {
      await info.attach('预期', {
        body: JSON.stringify({
          action,
          expected:
            '甲选择本机、乙、本机后，各自仍显示本机的 W3。返回 Git 设置时保留刚才选择的主机。'
        }),
        contentType: 'application/json'
      })
      const connections: Browser[] = []
      let stage = '专机和进程核验'
      try {
        const [first, second] = checkMachine()
        const a = await attach(first, connections)
        const b = await attach(second, connections)
        stage = '核对配对和两个独立的登录状态'
        expect(await paired(a, b)).toBe(true)
        const salt = randomUUID()
        const left = await identity(a, salt, false)
        const right = await identity(b, salt, false)
        if (!left || !right || left === right) {
          throw new Error('缺少独立身份')
        }
        for (const page of [a, b]) {
          await page.evaluate(() => {
            const store = window.__store!.getState()
            store.openSettingsTarget({
              pane: 'internal-accounts',
              repoId: null,
              sectionId: 'internal-accounts-w3'
            })
            store.openSettingsPage()
          })
          await page.locator('#internal-accounts-w3').waitFor({ state: 'visible', timeout: 10000 })
        }
        // The account pane hides the host picker. Navigate in the same settings window.
        const git = a.getByRole('button', { name: /^(Git 和源代码控制|Git & Source Control)$/i })
        const accounts = a.getByRole('button', { name: '内网账户', exact: true })
        const card = a.locator('#internal-accounts-w3')
        await git.click({ timeout: 10000 })
        await card.waitFor({ state: 'hidden', timeout: 10000 })
        const local = /^(本地 Windows|Local Windows)$/i
        for (const [name, label] of [
          [local, '甲的本机设置'],
          [remote, '甲切到乙'],
          [local, '甲切回本机']
        ] as const) {
          stage = label
          await choose(a, name)
          await accounts.click({ timeout: 10000 })
          await card.waitFor({ state: 'visible', timeout: 10000 })
          expect(await paired(a, b)).toBe(true)
          for (const [page, expected] of [
            [a, left],
            [b, right]
          ] as const) {
            await expect
              .poll(async () => (await identity(page, salt, true)) === expected, { timeout: 10000 })
              .toBe(true)
          }
          await git.click({ timeout: 10000 })
          await card.waitFor({ state: 'hidden', timeout: 10000 })
          await picker(a)
            .getByText(name, { exact: true })
            .waitFor({ state: 'visible', timeout: 10000 })
        }
        await info.attach('实测', {
          body: '甲乙测试身份不同。甲选择本机、乙、本机时，甲乙页面姓名和工号分别与各自本机 W3 状态一致，返回 Git 设置后主机选择未变，原配对保持完全访问。',
          contentType: 'text/plain'
        })
        await info.attach('已核对条件', {
          body: JSON.stringify({ action, ids: ['M140/accounts/w3'] }),
          contentType: 'application/json'
        })
      } catch {
        throw new Error(`${stage}未通过。请在专机检查对应窗口与测试身份。`)
      } finally {
        for (const browser of connections) {
          await browser.close()
        }
      }
    })
  }
)
