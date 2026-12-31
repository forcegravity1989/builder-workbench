import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { reserveFreeLoopbackPort } from '../../e2e/app-fixtures/headless-paired-runtime-host'
import path from 'node:path'
import { chromium, type Browser, type Page, type TestInfo } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { createElectronHomeIsolation } from '../../e2e/desktop/electron-fixtures/electron-home-isolation'
import { createRestartSession } from '../../e2e/desktop/electron-fixtures/orca-restart'
import {
  forceKillProcessTree,
  waitForExit,
  cleanupE2EDaemons
} from '../../e2e/desktop/electron-fixtures/electron-process-shutdown'
import { removeUserDataDirAfterShutdown } from '../../e2e/app-fixtures/windows-ime-profile-cleanup'
import { workbenchFrameFlags } from '../../e2e/app-fixtures/workbench-launch-args'
import { writeWindowsCliLaunchers } from '../../e2e/app-fixtures/windows-cli-launchers'
import { waitForStartupWorktreeRefresh } from '../../e2e/desktop/renderer-probes/store'
import { observePage } from './evidence'

const providers = ['gh', 'glab', 'codehub-cli', 'welink-cli', 'cb']

// A failed version probe tries later Windows PATH entries. An absent glab may also probe WSL.
export function writeOfflineProviders(bin: string) {
  mkdirSync(bin)
  writeWindowsCliLaunchers(bin, providers)
  for (const name of providers) {
    writeFileSync(
      path.join(bin, `${name}-fixture.cjs`),
      `if (['--version', 'version'].includes(process.argv[2])) console.log('2.51.0')
else process.exitCode = 1
`
    )
  }
}

export function offlineProviderEnv(bin: string, root: string) {
  const key = Object.keys(process.env).find((name) => name.toLowerCase() === 'path') ?? 'Path'
  const remaining = (process.env[key] ?? '')
    .split(path.delimiter)
    .filter(
      (dir) =>
        path.isAbsolute(dir) &&
        !dir.includes('%') &&
        !providers.some((name) =>
          ['', '.cmd', '.exe', '.bat', '.com', '.ps1'].some((ext) =>
            existsSync(path.join(dir, name + ext))
          )
        )
    )
  const env = {
    [key]: [bin, ...remaining].join(path.delimiter),
    GH_CONFIG_DIR: path.join(root, 'gh'),
    GLAB_CONFIG_DIR: path.join(root, 'glab'),
    GH_TOKEN: '',
    GITHUB_TOKEN: '',
    GITLAB_TOKEN: '',
    GLAB_TOKEN: '',
    HTTP_PROXY: 'http://127.0.0.1:1',
    HTTPS_PROXY: 'http://127.0.0.1:1',
    NO_PROXY: 'localhost,127.0.0.1'
  }
  const child = { env: { ...process.env, ...env }, windowsHide: true }
  const where = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'where.exe')
  for (const name of providers) {
    const exe = path.join(bin, `${name}.exe`)
    const found = execFileSync(where, [name], child).toString().trim().split(/\r?\n/)
    if (found.length !== 1 || path.relative(found[0], exe) !== '') {
      throw new Error(`无法确认 ${name} 仅从隔离目录解析`)
    }
    execFileSync(exe, [name === 'cb' ? 'version' : '--version'], child)
  }
  return env
}

export type LocalDesktop = {
  page: Page
  pid: number
  userDataDir: string
  restart: (betweenProcesses?: () => Promise<void>) => Promise<Page>
}

// Playwright's Electron loader adds --use-mock-keychain. Like launch-m084.mjs, connect
// after startup so Windows protects the throwaway grant with its real credential store.
export async function withLocalDesktop(
  info: TestInfo,
  provideDesktop: (s: LocalDesktop) => Promise<void>,
  fixtureBin?: string,
  headfulGuest = false,
  cloneTrace?: string
) {
  if (
    headfulGuest &&
    (process.env.MONICA_E2E_PRIVATE_DESKTOP !== '1' ||
      process.env.ORCA_BACKGROUND_LAUNCH === '1' ||
      process.env.ORCA_E2E_HEADLESS === '1' ||
      process.env.ORCA_E2E_FOREGROUND === '1' ||
      process.env.ORCA_ORCAD_SIDECAR === '1')
  ) {
    throw new Error(
      '请用 run-windows.py 在隔离桌面运行悬停用例，并清除强制前台、后台或无窗口的启动设置'
    )
  }
  info.setTimeout(180000)
  const port = await reserveFreeLoopbackPort()
  const { userDataDir } = createRestartSession(info)
  const { ELECTRON_RUN_AS_NODE: unused, ...inheritedEnv } = process.env
  void unused
  if (fixtureBin) {
    Object.assign(inheritedEnv, offlineProviderEnv(fixtureBin, userDataDir))
  }
  const { env } = createElectronHomeIsolation({
    inheritedEnv,
    userDataDir,
    extraEnv: {},
    launchEnv: {
      NODE_ENV: 'development',
      ...(cloneTrace
        ? {
            GIT_TRACE2_EVENT: cloneTrace,
            GIT_TERMINAL_PROMPT: '0',
            NO_PROXY: '127.0.0.1,localhost'
          }
        : {}),
      // Like workbench-app on a virtual display, map only the tagged guest via showInactive.
      // Background flags alone cannot advance hover transitions in a never-shown window.
      ...(headfulGuest
        ? { ORCA_E2E_HEADFUL: '1' }
        : { ORCA_BACKGROUND_LAUNCH: '1', ORCA_E2E_HEADLESS: '1' }),
      WORKBENCH_SHELL: '1',
      VITE_WORKBENCH_SHELL: '1',
      ORCA_PRODUCT_NAME: 'Workbench',
      MONICA_E2E_DESKTOP_NETWORK: '1',
      ORCA_E2E_RUNTIME_WS_PORT: String(port)
    }
  })
  let current: ReturnType<typeof spawn> | undefined
  let browser: Browser | undefined
  let page: Page | undefined
  async function launch() {
    const proc = spawn(
      path.resolve('node_modules/electron/dist/electron.exe'),
      [
        ...workbenchFrameFlags,
        '--remote-debugging-address=127.0.0.1',
        '--remote-debugging-port=0',
        process.cwd()
      ],
      { env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }
    )
    current = proc
    let endpoint = ''
    let tail = ''
    let failure: Error | undefined
    proc.once('error', (error) => {
      failure = error
    })
    proc.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      if (endpoint) {
        return
      }
      tail = (tail + chunk).slice(-4096)
      const url = tail.match(
        /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-f0-9-]{36})/i
      )
      if (url) {
        endpoint = url[1]
        tail = ''
      }
    })
    await expect
      .poll(
        () => {
          if (failure) {
            throw failure
          }
          if (proc.exitCode !== null) {
            throw new Error('隔离应用提前退出')
          }
          return Boolean(endpoint)
        },
        { timeout: 30000 }
      )
      .toBe(true)
    browser = await chromium.connectOverCDP(endpoint, { timeout: 12000 })
    const cdp = await browser.newBrowserCDPSession()
    const { processInfo } = await cdp.send('SystemInfo.getProcessInfo')
    await cdp.detach()
    expect(processInfo.find((p) => p.type === 'browser')?.id).toBe(proc.pid)
    const context = browser.contexts()[0]
    const entry = pathToFileURL(path.resolve('out/renderer/index.html')).href
    const renderer = () => context.pages().find((p) => p.url().split(/[?#]/)[0] === entry)
    await expect.poll(() => Boolean(renderer()), { timeout: 30000 }).toBe(true)
    const next = renderer()!
    page = next
    observePage(info, next)
    await next.waitForFunction(() => window.__store?.getState().workspaceSessionReady)
    // Session hydration schedules a separate catalog refresh. Let it settle before registering projects.
    await waitForStartupWorktreeRefresh(next)
    if (headfulGuest) {
      await next.waitForFunction(() => document.visibilityState === 'visible')
    }
    return next
  }
  const failures: unknown[] = []
  async function attempt(action: () => Promise<unknown>) {
    try {
      await action()
    } catch (error) {
      failures.push(error)
    }
  }
  async function stop() {
    const proc = current
    if (!proc) {
      return
    }
    current = undefined
    if (page && !page.isClosed()) {
      await page
        .evaluate(() => {
          void window.api.app.quit()
        })
        .catch(() => {})
    }
    page = undefined
    const connection = browser
    browser = undefined
    try {
      if (proc.pid && !(await waitForExit(proc, 40000))) {
        await forceKillProcessTree(proc)
        throw new Error('隔离应用 40 秒内未能正常退出，不能作为通过证据')
      }
      expect([proc.exitCode, proc.signalCode, proc.killed]).toEqual([0, null, false])
    } finally {
      if (connection) {
        await attempt(() => connection.close())
      }
      if (proc.pid && proc.exitCode === null && proc.signalCode === null) {
        current = proc
      }
    }
  }
  try {
    const first = await launch()
    await provideDesktop({
      get page() {
        return page ?? first
      },
      get pid() {
        return current!.pid!
      },
      userDataDir,
      async restart(betweenProcesses) {
        const old = current!.pid
        await stop()
        await betweenProcesses?.()
        const next = await launch()
        expect(current!.pid).not.toBe(old)
        return next
      }
    })
  } catch (error) {
    failures.unshift(error)
  } finally {
    if (page || browser) {
      await attempt(stop)
    }
    if (current?.pid && current.exitCode === null && current.signalCode === null) {
      const proc = current
      await attempt(() => forceKillProcessTree(proc))
    }
    if (current?.pid && current.exitCode === null && current.signalCode === null) {
      failures.push(new Error('无法确认测试进程退出，保留本次隔离目录'))
    } else {
      await attempt(() => cleanupE2EDaemons(userDataDir))
      await attempt(() => removeUserDataDirAfterShutdown(userDataDir, 'restart'))
    }
  }
  if (failures.length === 1) {
    throw failures[0]
  }
  if (failures.length > 1) {
    throw new AggregateError(failures, '本机链接验证或清理失败，首项为原始错误')
  }
}
