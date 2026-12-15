import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { browserPlacement, refresh } from './browser.mjs'
import { copyLink, permissions } from './sharing.mjs'
import { clone } from './clone.mjs'
import { until, requireFixture, Blocked } from './support.mjs'

const cases = {
  M096: browserPlacement,
  M099: refresh,
  M084: copyLink,
  M091: permissions,
  M026: clone
}
const [, , configFile, id] = process.argv
const config = JSON.parse(readFileSync(configFile, 'utf8'))
const { stage, sha, target, fixture, profile, port, renderer } = config

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const tool = git(import.meta.dirname, 'rev-parse', 'HEAD')
requireFixture(Object.hasOwn(cases, id) && /^(base|first|repair)$/.test(stage), '检查编号和阶段')
requireFixture(
  config.isolated === true &&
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
const dir = path.resolve(config.output, stage, id)
mkdirSync(path.dirname(dir), { recursive: true })
mkdirSync(dir)
const result = {
  stage,
  sha,
  tool,
  fixture,
  id,
  start: Date.now(),
  quota: null,
  steps: [],
  checks: [],
  shots: [],
  instances: []
}
const save = () => writeFileSync(path.join(dir, 'result.json'), JSON.stringify(result, null, 2))
const browsers = new Set()
async function connect(endpoint = config, restarting = false) {
  requireFixture(
    Number.isInteger(endpoint.port) && endpoint.port > 0 && endpoint.port < 65536,
    'CDP 端口无效'
  )
  const { chromium } = createRequire(path.resolve(target, 'package.json'))('playwright-core')
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${endpoint.port}`, {
    timeout: 8000
  })
  browsers.add(browser)
  const pages = browser
    .contexts()
    .flatMap((c) => c.pages())
    .filter((p) => new URL(p.url()).origin === endpoint.renderer)
  requireFixture(pages.length === 1, '无法唯一识别 renderer')
  const page = pages[0]
  page.setDefaultTimeout(8000)
  await page.waitForFunction(
    () => window.__store?.getState().workspaceSessionReady === true && Boolean(window.api?.mobile),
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
  return { page, browser, pid }
}
const ctx = {
  config,
  connect,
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
    await locator.screenshot({ path: path.join(dir, file), timeout: 8000 })
    result.shots.push({ label, file, at: Date.now() })
    save()
  },
  async restart() {
    const old = ctx.host
    const nonce = await old.page.evaluate(() => {
      const token = crypto.randomUUID()
      localStorage.setItem('orca-eval-restart', token)
      return token
    })
    await old.page.evaluate(() => window.api.app.relaunch())
    await until(() => !old.browser.isConnected(), 15000)
    await until(
      async () => {
        try {
          const next = await connect(config, true)
          if (next.pid === old.pid) {
            return false
          }
          requireFixture(
            (await next.page.evaluate(() => localStorage.getItem('orca-eval-restart'))) === nonce,
            '重启 profile 变化'
          )
          await next.page.evaluate(() => localStorage.removeItem('orca-eval-restart'))
          ctx.page = next.page
          ctx.host = next
          return true
        } catch {
          return false
        }
      },
      60000,
      1000
    )
  }
}
save()
try {
  checkSource()
  ctx.host = await connect()
  ctx.page = ctx.host.page
  await cases[id](ctx, config[id] || {})
  requireFixture(result.checks.length && result.shots.length, '缺少断言或截图')
  result.complete = true
} catch (error) {
  // Playwright call logs may contain clipboard values, local paths or pairing URLs.
  result.block =
    error instanceof Blocked
      ? error.message
      : `${error.name} · ${
          error.stack?.match(/(?:browser|sharing|clone|support|run)\.mjs:\d+:\d+/)?.[0] ||
          '检查当前步骤的控件或环境'
        }`
  if (ctx.page && !['M084', 'M091'].includes(id)) {
    await ctx.shot('中断现场').catch(() => {})
  }
} finally {
  for (const browser of browsers) {
    await browser.close().catch(() => {})
  }
  try {
    checkSource()
  } catch {
    result.invalid = true
    result.block = '执行中版本发生变化'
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
