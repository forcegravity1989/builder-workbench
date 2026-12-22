import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import path from 'node:path'
import { startOwned, windowsJobs } from './m084-windows-job.mjs'
import { requireFixture, until } from './support.mjs'

const tool = import.meta.dirname
const git = (cwd, ...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 15000 }).trim()
const normalize = (value) => path.win32.normalize(value).toLowerCase()

export function checkSource(target, sha) {
  const revision = git(tool, 'rev-parse', 'HEAD')
  return () => {
    for (const [root, expected] of [
      [target, sha],
      [tool, revision]
    ]) {
      requireFixture(
        git(root, 'rev-parse', 'HEAD') === expected &&
          !git(root, 'status', '--porcelain', '--untracked-files=no'),
        '源码版本或工作树不符'
      )
    }
  }
}

function availablePort(port) {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', (error) => {
      if (error.code === 'EADDRINUSE') {
        resolve(false)
      } else {
        reject(error)
      }
    })
    server.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
      const chosen = server.address().port
      server.close((error) => (error ? reject(error) : resolve(chosen)))
    })
  })
}

function childEnvironment() {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !/^(?:NODE_OPTIONS$|ORCA_|VITE_|CODEX_HOME$|GIT_|ELECTRON_|REMOTE_DEBUGGING_PORT$)/i.test(
          key
        ) && !/(?:TOKEN|API_?KEY|PASSWORD|CREDENTIAL|SECRET|PAIRING)/i.test(key)
    )
  )
}

export async function launchShell({ target, renderer }, id, out, firstRun) {
  const profileDir = path.join(out, 'profile')
  const portFile = path.join(profileDir, 'DevToolsActivePort')
  const executable = path.join(target, 'node_modules/electron/dist/electron.exe')
  const { chromium } = createRequire(path.join(target, 'package.json'))('playwright-core')
  const jobs = windowsJobs(target)
  mkdirSync(profileDir)
  // Native relaunch cases must reconnect on the original port.
  const requestedPort = ['M009', 'M014'].includes(id) ? await availablePort(0) : 0
  let port = requestedPort
  const owned = await startOwned(
    jobs,
    executable,
    [
      target,
      '--remote-debugging-address=127.0.0.1',
      `--remote-debugging-port=${requestedPort}`,
      '--lang=zh-CN',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--disable-background-timer-throttling'
    ],
    {
      cwd: target,
      env: {
        ...childEnvironment(),
        NODE_ENV: 'development',
        ORCA_DEV_SHOW_FIRST_RUN_EDUCATION: firstRun ? '1' : '0',
        WORKBENCH_SHELL: '1',
        VITE_WORKBENCH_SHELL: '1',
        ORCA_PRODUCT_NAME: 'Workbench',
        ORCA_BACKGROUND_LAUNCH: '1',
        ORCA_DEV_USER_DATA_PATH: profileDir,
        ORCA_DEV_REPO_ROOT: target,
        ELECTRON_RENDERER_URL: renderer
      }
    },
    path.join(out, 'electron.log')
  )
  let browser
  async function stop() {
    try {
      await owned.stop()
      if (port) {
        await until(() => availablePort(port), 10000)
      }
    } finally {
      if (browser?.isConnected()) {
        void browser.close().catch(() => {})
      }
    }
  }

  try {
    const endpoint = await until(async () => {
      requireFixture(!owned.result && owned.owns(owned.pid), '独立实例提前退出')
      let socket
      if (!requestedPort) {
        if (!existsSync(portFile)) {
          return false
        }
        const [value, endpointPath] = readFileSync(portFile, 'utf8').trim().split(/\r?\n/)
        const candidate = Number(value)
        socket = endpointPath
        if (!Number.isInteger(candidate) || candidate <= 0 || candidate >= 65536 || !socket) {
          return false
        }
        port = candidate
      }
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
        redirect: 'error',
        signal: AbortSignal.timeout(1200)
      }).catch(() => null)
      if (!response?.ok) {
        return false
      }
      const url = new URL((await response.json()).webSocketDebuggerUrl)
      requireFixture(
        url.origin === `ws://127.0.0.1:${port}` &&
          /^\/devtools\/browser\/[a-f0-9-]+$/i.test(url.pathname) &&
          !url.username &&
          !url.password &&
          !url.search &&
          !url.hash &&
          (!socket || url.pathname === socket),
        'CDP WebSocket 归属不符'
      )
      return url.href
    }, 35000)
    browser = await chromium.connectOverCDP(endpoint, { timeout: 7000 })
    const session = await browser.newBrowserCDPSession()
    const { processInfo } = await session.send('SystemInfo.getProcessInfo')
    await session.detach()
    requireFixture(
      processInfo.find((item) => item.type === 'browser')?.id === owned.pid &&
        owned.owns(owned.pid),
      'CDP 进程不属于本轮实例'
    )
    const page = await until(() => {
      const pages = browser
        .contexts()
        .flatMap((context) => context.pages())
        .filter((candidate) => new URL(candidate.url()).origin === renderer)
      requireFixture(pages.length <= 1, '无法唯一识别 renderer')
      return pages[0]
    }, 25000)
    page.setDefaultTimeout(8000)
    await page.waitForFunction(
      () => {
        const state = window.__store?.getState()
        return (
          state?.workspaceSessionReady &&
          state.persistedUIReady &&
          state.contextualToursAutoEligible !== null
        )
      },
      null,
      { timeout: 35000 }
    )
    const actual = await page.evaluate(async () => ({
      identity: await window.api.app.getIdentity(),
      profile: window.__store.getState().activeOrcaProfileId,
      repos: window.__store.getState().repos.length,
      hidden: document.hidden
    }))
    requireFixture(
      actual.identity.isDev &&
        actual.identity.devRepoRoot &&
        normalize(actual.identity.devRepoRoot) === normalize(target) &&
        actual.profile === 'local-default' &&
        actual.repos === 0 &&
        !actual.hidden,
      '需要指定开发树中可见的空白本地 profile'
    )
    return { pid: owned.pid, port, page, profileDir, stop, jobs, owns: owned.owns }
  } catch (error) {
    try {
      await stop()
    } catch (cleanup) {
      throw Object.assign(new Error(error.message, { cause: error }), {
        cleanupError: cleanup.message
      })
    }
    throw error
  }
}

export async function runCase(shell, file, id, out) {
  const runner = await startOwned(
    shell.jobs,
    process.execPath,
    [path.join(tool, 'run.mjs'), file, id],
    { cwd: tool, env: childEnvironment() },
    path.join(out, 'runner.log')
  )
  try {
    // M010 visits every journey chapter, interacts with native video, and captures seven screenshots.
    const timeout = ['M010', 'M014'].includes(id) ? 300000 : 140000
    return await until(() => runner.result, timeout)
  } finally {
    await runner.stop().catch((error) => {
      throw Object.assign(error, { cleanupError: error.message })
    })
  }
}
