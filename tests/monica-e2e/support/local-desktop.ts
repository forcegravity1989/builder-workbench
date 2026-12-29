import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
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
import { observePage } from './evidence'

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
  fixtureBin?: string
) {
  info.setTimeout(180000)
  const port = await reserveFreeLoopbackPort()
  const { userDataDir } = createRestartSession(info)
  const { ELECTRON_RUN_AS_NODE: unused, ...inheritedEnv } = process.env
  void unused
  if (fixtureBin) {
    // Keep the offline CLI directory and the two desktops' account homes separate across restarts.
    const key = Object.keys(inheritedEnv).find((name) => name.toLowerCase() === 'path') ?? 'Path'
    // The native detector can fall through a failed version probe to another copy on PATH.
    const commands = ['gh', 'codehub-cli', 'welink-cli', 'cb']
    const remaining = (inheritedEnv[key] ?? '')
      .split(path.delimiter)
      .filter(
        (dir) =>
          path.isAbsolute(dir) &&
          !commands.some((name) =>
            ['', '.cmd', '.exe', '.bat', '.com', '.ps1'].some((ext) =>
              existsSync(path.join(dir, name + ext))
            )
          )
      )
    inheritedEnv[key] = [fixtureBin, ...remaining].join(path.delimiter)
    inheritedEnv.GH_CONFIG_DIR = path.join(userDataDir, 'gh')
    inheritedEnv.GH_TOKEN = ''
    inheritedEnv.GITHUB_TOKEN = ''
    inheritedEnv.HTTP_PROXY = 'http://127.0.0.1:1'
    inheritedEnv.HTTPS_PROXY = 'http://127.0.0.1:1'
    inheritedEnv.NO_PROXY = 'localhost,127.0.0.1'
  }
  const { env } = createElectronHomeIsolation({
    inheritedEnv,
    userDataDir,
    extraEnv: {},
    launchEnv: {
      NODE_ENV: 'development',
      ORCA_BACKGROUND_LAUNCH: '1',
      ORCA_E2E_HEADLESS: '1',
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
