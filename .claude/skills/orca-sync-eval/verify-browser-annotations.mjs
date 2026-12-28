import { checkSource, launchShell } from './batch-shell.mjs'
import { createFixture } from './fixture.mjs'
import { until } from './support.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { runCases } from './annotation-cases.mjs'

const supported = ['M109', 'M110', 'M162']
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const detail = (error) => error.stack ?? String(error)

async function activateFixture(page, repo, until) {
  const onboarding = await page.evaluate(() => window.api.onboarding.get())
  if (!onboarding.closedAt) {
    await page.evaluate(() =>
      window.api.onboarding.update({
        flowVersion: 4,
        closedAt: Date.now(),
        outcome: 'dismissed',
        lastCompletedStep: -1,
        checklist: { dismissed: true }
      })
    )
    await page.reload()
    await page.waitForFunction(() => window.__store?.getState().workspaceSessionReady)
  }
  const added = await page.evaluate(
    (location) =>
      window.__store.getState().addRepoPath(location, 'git', { runtimeEnvironmentId: null }),
    repo
  )
  assert(added?.id, '合成仓登记失败')
  const id = await until(() =>
    page.evaluate(({ id, path }) => {
      const normalize = (value) => value.replaceAll(String.fromCharCode(92), '/').toLowerCase()
      return window.__store
        .getState()
        .worktreesByRepo[id]?.find((entry) => normalize(entry.path) === normalize(path))?.id
    }, added)
  )
  const escaped = await page.evaluate((value) => CSS.escape(value), id)
  await page.locator(`[role="option"][data-worktree-id=${escaped}]:visible`).click()
  await page.waitForFunction((id) => window.__store.getState().activeWorktreeId === id, id)
}

export async function verifyBrowserAnnotations({
  target,
  sha,
  renderer,
  output,
  stage = 'base',
  catalog,
  ids = supported
}) {
  assert.equal(process.platform, 'win32', '真壳启动器需要 Windows')
  assert.match(sha, /^[a-f0-9]{40}$/)
  assert(['base', 'first', 'repair'].includes(stage))
  catalog ??= stage === 'base' ? sha : undefined
  assert.match(catalog, /^[a-f0-9]{40}$/, '请提供 --catalog <冻结矩阵完整 SHA>')
  assert(
    ids.length && new Set(ids).size === ids.length && ids.every((id) => supported.includes(id))
  )
  const origin = new URL(renderer)
  assert.equal(origin.origin, renderer)
  assert(
    origin.protocol === 'http:' &&
      origin.port &&
      ['localhost', '127.0.0.1'].includes(origin.hostname)
  )
  const root = await realpath(target)
  const toolRoot = import.meta.dirname
  output = path.resolve(output)
  const checkSourceIdentity = checkSource(root, sha)
  await mkdir(output)
  const evidence = {
    ids,
    start: Date.now(),
    catalog,
    fixture: 'desktop-browser-annotations-v1',
    stage,
    sha,
    toolSha: git(toolRoot, 'rev-parse', 'HEAD'),
    renderer,
    environment: 'Windows Electron 开发壳、空白本机资料、合成本地 Git 仓和回环网页',
    status: 'blocked',
    cases: {},
    issues: [],
    cleanup: {}
  }
  const save = () =>
    writeFile(path.join(output, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`)
  let step = '验前检查'
  let shell
  try {
    checkSourceIdentity()
    const response = await fetch(renderer, { redirect: 'error', signal: AbortSignal.timeout(3500) })
    assert.equal(response.status, 200, '开发 renderer 未就绪')
    step = '启动隔离 Electron 并激活合成仓'
    shell = await launchShell({ target: root, renderer }, 'browser-annotations', output, false)
    evidence.instance = { pid: shell.pid, port: shell.port, profileDir: shell.profileDir }
    await activateFixture(shell.page, createFixture(output), until)
    step = '检查网页批注'
    await runCases({ page: shell.page, target: root, ids, until }, async (id, run) => {
      const result = {
        start: Date.now(),
        steps: [],
        status: 'blocked',
        checks: [],
        issues: [],
        skipped: [],
        screenshots: []
      }
      evidence.cases[id] = result
      let currentStep = '准备回环网页'
      const shot = async (name, locator = shell.page) => {
        const file = `${id}-${result.screenshots.length + 1}.png`
        const bytes = await locator.screenshot({
          path: path.join(output, file),
          animations: 'disabled'
        })
        result.screenshots.push({
          name,
          file,
          sha256: createHash('sha256').update(bytes).digest('hex')
        })
      }
      try {
        await run({
          step: (name) => {
            currentStep = name
            result.steps.push(name)
          },
          skip: (name, reason) => result.skipped.push({ name, reason }),
          check: (name, ok, observed) => result.checks.push({ name, ok: Boolean(ok), observed }),
          shot
        })
      } catch (error) {
        result.issues.push({ step: currentStep, error: detail(error) })
        await shot('最后观察到的页面').catch(() => {})
      }
      if (result.checks.some(({ ok }) => ok)) {
        result.status =
          result.skipped.length || result.issues.length || result.checks.some(({ ok }) => !ok)
            ? 'partial'
            : 'pass'
      } else if (result.checks.length) {
        result.status = 'failed'
      }
      result.end = Date.now()
      await save()
    })
    const statuses = ids.map((id) => evidence.cases[id]?.status)
    evidence.status = statuses.every((status) => status === 'pass')
      ? 'pass'
      : statuses.some((status) => ['pass', 'partial'].includes(status))
        ? 'partial'
        : statuses.includes('failed')
          ? 'failed'
          : 'blocked'
  } catch (error) {
    evidence.issues.push({ step, error: detail(error) })
  } finally {
    if (shell) {
      try {
        await shell.stop()
        evidence.cleanup.ownedShellStopped = true
      } catch (error) {
        evidence.cleanup.ownedShellStopped = false
        evidence.issues.push({ step: '清理隔离 Electron', error: detail(error) })
      }
    }
    try {
      checkSourceIdentity()
      evidence.cleanup.trackedSourceUnchanged = true
    } catch (error) {
      evidence.cleanup.trackedSourceUnchanged = false
      evidence.issues.push({ step: '复核源码版本和跟踪文件', error: detail(error) })
    }
    if (evidence.status === 'pass' && evidence.issues.length) {
      evidence.status = 'partial'
    }
    evidence.end = Date.now()
    await save()
  }
  return evidence
}

const usage =
  '用法 node verify-browser-annotations.mjs <源码工作树> <SHA> <renderer 回环 origin> <新输出目录> [base|first|repair] [M109 M110 M162] [--catalog <K>]'
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2)
  if (args[0] === '--help') {
    console.log(usage)
  } else {
    const { positionals, values } = parseArgs({
      args,
      allowPositionals: true,
      options: { catalog: { type: 'string' } }
    })
    const [target, sha, renderer, output, stage, ...ids] = positionals
    assert(target && sha && renderer && output, usage)
    const evidence = await verifyBrowserAnnotations({
      target,
      sha,
      renderer,
      output,
      catalog: values.catalog,
      stage,
      ids: ids.length ? ids : supported
    })
    console.log(JSON.stringify({ status: evidence.status, output }))
    process.exitCode = evidence.status === 'pass' ? 0 : evidence.status === 'partial' ? 2 : 1
  }
}
