import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { cases } from './cases.mjs'
import { registeredTeam, verifyTeamEndpoint } from './team-live.mjs'
import { setTimeout as wait } from 'node:timers/promises'
import { configuration } from './environment.mjs'
import { until, requireFixture, diagnostic } from './support.mjs'

const [, , configFile, id] = process.argv
const config = configuration(configFile)
const { stage, sha, target, fixture, profile, port, renderer } = config
const restartConfig = id === 'M084' ? config.M084 : undefined
const restartMode = restartConfig?.restart ?? 'native'
requireFixture(['native', 'supervised'].includes(restartMode), 'M084 重启方式无效')

const restartPorts = restartConfig?.restartPorts ?? [port, port]
if (id === 'M084' && config.M084?.restartPorts !== undefined) {
  requireFixture(
    restartMode === 'supervised' &&
      Array.isArray(restartPorts) &&
      restartPorts.length === 2 &&
      new Set([port, ...restartPorts]).size === 3 &&
      restartPorts.every((p) => Number.isInteger(p) && p > 0 && p < 65536),
    '监督重启需要两个独立的 CDP 端口'
  )
}

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const tool = git(import.meta.dirname, 'rev-parse', 'HEAD')
requireFixture(Object.hasOwn(cases, id) && /^(base|first|repair)$/.test(stage), '检查编号和阶段')
requireFixture(
  config.isolated === true &&
    /^[0-9a-f]{40}$/.test(config.catalog) &&
    fixture &&
    profile &&
    renderer &&
    target &&
    port &&
    Number.isInteger(config.pid) &&
    config.pid > 0,
  '仅限专用测试环境'
)
function checkSource() {
  for (const [root, revision] of [
    [target, sha],
    [import.meta.dirname, tool]
  ]) {
    requireFixture(
      git(root, 'rev-parse', 'HEAD') === revision &&
        !git(root, 'status', '--porcelain', '--untracked-files=no'),
      '源码版本或工作树不符'
    )
  }
}
if (id === 'M086') {
  registeredTeam(config)
}
const dir = path.resolve(config.output, stage, id)
requireFixture(
  !existsSync(path.resolve(config.output, 'frozen.json')),
  '评测报告已冻结，请另开输出目录'
)
mkdirSync(path.dirname(dir), { recursive: true })
mkdirSync(dir)
const result = {
  stage,
  sha,
  tool,
  fixture,
  catalog: config.catalog,
  id,
  ...(id === 'M084' ? { restartMode } : {}),
  start: Date.now(),
  ...(id === 'M086' ? { partial: true } : {}),
  quota: null,
  steps: [],
  issues: [],
  events: [],
  checks: [],
  shots: [],
  instances: []
}
const save = () => writeFileSync(path.join(dir, 'result.json'), JSON.stringify(result, null, 2))
const browsers = new Set()
let restartSequence = 0

function processExited(pid) {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    if (error.code === 'ESRCH') {
      return true
    }
    throw error
  }
}

async function connect(endpoint = config, restarting = false) {
  requireFixture(
    Number.isInteger(endpoint.port) && endpoint.port > 0 && endpoint.port < 65536,
    'CDP 端口无效'
  )
  const { chromium } = createRequire(path.resolve(target, 'package.json'))('playwright-core')
  const cdpOrigin = `http://127.0.0.1:${endpoint.port}`
  let websocket
  if (id === 'M086' || id === 'M058' || (id === 'M084' && restartMode === 'supervised')) {
    const response = await fetch(`${cdpOrigin}/json/version`, {
      signal: AbortSignal.timeout(4000),
      redirect: 'error'
    })
    requireFixture(response.ok, '无法读取 CDP 端点')
    websocket = (await response.json()).webSocketDebuggerUrl
    const url = new URL(websocket)
    requireFixture(
      url.origin === `ws://127.0.0.1:${endpoint.port}` &&
        url.pathname.startsWith('/devtools/browser/'),
      'CDP WebSocket 归属不符'
    )
  }
  if (id === 'M086') {
    verifyTeamEndpoint(config, websocket)
  }
  const browser = await chromium.connectOverCDP(websocket ?? cdpOrigin, { timeout: 8000 })
  browsers.add(browser)
  try {
    const pages = browser
      .contexts()
      .flatMap((c) => c.pages())
      .filter((p) => new URL(p.url()).origin === endpoint.renderer)
    requireFixture(pages.length === 1, '无法唯一识别 renderer')
    const page = pages[0]
    page.setDefaultTimeout(8000)
    await page.waitForFunction(
      () =>
        window.__store?.getState().workspaceSessionReady === true && Boolean(window.api?.mobile),
      null,
      { timeout: 20000 }
    )
    const { identity, active } = await page.evaluate(async () => ({
      identity: await window.api.app.getIdentity(),
      active: window.__store.getState().activeOrcaProfileId
    }))
    const normalize = (p) => path.win32.normalize(p).toLowerCase()
    requireFixture(
      identity.isDev &&
        identity.devRepoRoot &&
        normalize(identity.devRepoRoot) === normalize(endpoint.target) &&
        active &&
        active === endpoint.profile,
      '实际开发树或活动 profile 不符'
    )
    const session = await browser.newBrowserCDPSession()
    const { processInfo } = await session.send('SystemInfo.getProcessInfo')
    const pid = processInfo.find((p) => p.type === 'browser')?.id
    await session.detach()
    requireFixture(pid && (restarting || endpoint.pid === pid), 'CDP 进程归属不符')
    result.instances.push({
      port: endpoint.port,
      pid,
      renderer: endpoint.renderer,
      profile: active,
      sourceMatched: true
    })
    return { page, browser, pid, websocket }
  } catch (error) {
    await browser.close().catch(() => {})
    browsers.delete(browser)
    throw error
  }
}
const ctx = {
  config,
  connect,
  event(label, actual) {
    result.events.push({ label, actual, at: Date.now() })
    save()
  },
  issue(label, error) {
    result.issues.push({ label, reason: diagnostic(error), at: Date.now() })
    save()
  },
  async attempt(label, fn, capture = false) {
    try {
      await fn()
    } catch (error) {
      ctx.issue(label, error)
      if (capture) {
        await ctx.shot(`${label} · 中断`)
      }
    }
  },
  step(label) {
    result.steps.push(label)
    save()
  },
  check(label, ok, actual) {
    result.checks.push({ label, ok: Boolean(ok), actual, at: Date.now() })
    save()
  },
  async shot(label, locator = ctx.page) {
    const file = `${String(result.shots.length + 1)}.png`
    let digest
    try {
      const bytes = await locator.screenshot({ path: path.join(dir, file), timeout: 8000 })
      digest = createHash('sha256').update(bytes).digest('hex')
    } catch (error) {
      ctx.issue(`截图缺失 · ${label}`, error)
      return false
    }
    result.shots.push({ label, file, digest, at: Date.now() })
    save()
    return true
  },
  async restart() {
    const old = ctx.host
    const sequence = ++restartSequence
    const supervised = restartMode === 'supervised'
    const nonce = await old.page.evaluate(() => {
      const token = crypto.randomUUID()
      localStorage.setItem('orca-eval-restart', token)
      return token
    })
    if (supervised) {
      let quitError
      try {
        await old.page.evaluate(() => window.api.app.quit())
      } catch (error) {
        // The renderer can disappear before the quit response is delivered.
        quitError = error
      }
      await until(() => processExited(old.pid), 15000).catch((error) => {
        throw quitError ?? error
      })
      ctx.event('重启前进程已退出', { sequence, mode: restartMode, previous: old.pid })
      const request = path.join(dir, `restart-${sequence}.request`)
      const temporary = `${request}.tmp`
      writeFileSync(
        temporary,
        JSON.stringify(
          {
            sequence,
            mode: restartMode,
            previousPid: old.pid,
            port: restartPorts[sequence - 1],
            renderer,
            profile
          },
          null,
          2
        ),
        { flag: 'wx' }
      )
      renameSync(temporary, request)
    } else {
      await old.page.evaluate(() => window.api.app.relaunch())
    }
    await until(() => !old.browser.isConnected(), 15000)
    let lastError
    await until(
      async () => {
        let next
        try {
          next = await connect({ ...config, port: restartPorts[sequence - 1] }, true)
          lastError = undefined
        } catch (error) {
          lastError = error
          return false
        }
        if (next.pid === old.pid || (supervised && next.websocket === old.websocket)) {
          await next.browser.close().catch(() => {})
          browsers.delete(next.browser)
          return false
        }
        requireFixture(
          (await next.page.evaluate(() => localStorage.getItem('orca-eval-restart'))) === nonce,
          '重启 profile 变化'
        )
        ctx.page = next.page
        ctx.host = next
        return true
      },
      60000,
      1000
    ).catch((error) => {
      throw lastError ?? error
    })
    const next = ctx.host
    ctx.event('重启后连接', {
      sequence,
      mode: restartMode,
      previous: old.pid,
      current: next.pid,
      ...(supervised ? { websocketChanged: next.websocket !== old.websocket } : {})
    })
    await wait(5000)
    requireFixture(
      next.browser.isConnected() &&
        !next.page.isClosed() &&
        (!supervised || !processExited(next.pid)),
      '重启后进程或页面在稳定观察期间退出'
    )
    await next.page.evaluate(() => localStorage.removeItem('orca-eval-restart'))
  }
}
save()
try {
  checkSource()
  ctx.host = await connect()
  ctx.page = ctx.host.page
  await cases[id](ctx, config[id] || {})
  requireFixture(result.checks.length && result.shots.length, '缺少断言或截图')
  result.complete = !result.issues.length
} catch (error) {
  result.block = diagnostic(error)
  save()
  if (ctx.page && ['M014', 'M026', 'M096', 'M099'].includes(id)) {
    await ctx.shot('中断现场').catch(() => {})
  }
} finally {
  if (id === 'M091') {
    result.topology = ctx.verifiedTopology
    if (!ctx.permissionsCleared) {
      result.block = [result.block, 'M091 未确认清理，须手动核对并回收'].filter(Boolean).join(' · ')
      result.complete = false
    }
  }
  for (const browser of browsers) {
    await browser.close().catch(() => {})
  }
  try {
    checkSource()
  } catch {
    if (result.block) {
      ctx.issue('版本核对前的异常', new Error(result.block))
    }
    result.invalid = true
    result.block = '执行中版本发生变化'
  }
  if (result.issues.length) {
    result.block ??= '部分步骤或取证未完成'
  }
  result.end = Date.now()
  result.status = result.invalid
    ? '阻断'
    : result.checks.some((c) => !c.ok)
      ? '失败'
      : result.block
        ? '阻断'
        : '通过'
  save()
  console.log(id, result.status, result.block || '', dir)
  if (result.status !== '通过') {
    process.exitCode = 2
  }
}
