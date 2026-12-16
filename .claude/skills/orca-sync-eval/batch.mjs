import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { cases } from './cases.mjs'
import { configuration } from './environment.mjs'
import { createFixture } from './fixture.mjs'
import { checkSource, launchShell, runCase } from './batch-shell.mjs'
import { requireFixture, until } from './support.mjs'

const sidebar = ['M036', 'M037', 'M038', 'M039', 'M040', 'M042', 'M043', 'M044', 'M142']
const help = ['M003', 'M007', 'M009', 'M010', 'M012', 'M058', 'M157']
const supported = [
  ...sidebar,
  ...help,
  'M004',
  'M013',
  'M014',
  'M016',
  'M051',
  'M052',
  'M054',
  'M055',
  'M061',
  'M103',
  'M139',
  'M150',
  'M151',
  'M153',
  'M181',
  'M183',
  'M185'
]
const firstRun = ['M003', 'M007', 'M009']
const read = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))

function prepare(file, requested) {
  requireFixture(process.platform === 'win32', '批量启动器需要 Windows 真机')
  requireFixture(file, '用法 node batch.mjs <批量配置.json> [编号 ...]')
  file = path.resolve(file)
  const raw = read(file)
  const fields = ['environment', 'target', 'sha', 'catalog', 'stage', 'renderer', 'output']
  requireFixture(
    fields.every((key) => typeof raw[key] === 'string' && raw[key]) &&
      Object.keys(raw).every((key) => fields.includes(key)),
    '批量配置需要 environment、target、sha、catalog、stage、renderer、output'
  )
  requireFixture(
    /^[a-f0-9]{40}$/.test(raw.sha) &&
      /^[a-f0-9]{40}$/.test(raw.catalog) &&
      ['base', 'first', 'repair'].includes(raw.stage),
    '源码版本、目录版本或阶段无效'
  )
  const renderer = new URL(raw.renderer)
  requireFixture(
    renderer.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(renderer.hostname) &&
      renderer.origin === raw.renderer &&
      renderer.port,
    'renderer 必须是带独立端口的 HTTP 回环 origin'
  )
  const ids = requested.length ? requested : supported
  requireFixture(
    ids.every((id) => supported.includes(id) && Object.hasOwn(cases, id)) &&
      new Set(ids).size === ids.length,
    '检查编号不在批量范围内或有重复'
  )
  const registered = configuration(file)
  requireFixture(
    typeof registered.fixture === 'string' &&
      registered.fixture.trim() &&
      registered.profile === 'local-default',
    '本机环境须登记夹具版本和空白实例使用的 local-default profile'
  )
  const environment = path.resolve(path.dirname(file), raw.environment)
  const target = realpathSync(path.resolve(path.dirname(file), raw.target))
  const output = path.resolve(path.dirname(file), raw.output)
  requireFixture(!existsSync(path.join(output, 'frozen.json')), '本轮已冻结，请另建目录')
  const { M003 } = read(environment)
  return {
    ids,
    settings: { ...raw, environment, target, output },
    fixture: registered.fixture,
    M003
  }
}

async function prepareActiveRepo(page, out, count) {
  const repos = Array.from({ length: count }, () => createFixture(out))
  for (const repo of repos) {
    await page.evaluate((location) => window.__store.getState().addRepoPath(location), repo)
  }
  const worktree = await until(() =>
    page.evaluate(
      ({ location, expectedCount }) => {
        const normalize = (value) => value.replaceAll(String.fromCharCode(92), '/').toLowerCase()
        const trees = Object.values(window.__store.getState().worktreesByRepo).flat()
        const match = trees.find((tree) => normalize(tree.path) === normalize(location))
        return trees.length >= expectedCount && match && CSS.escape(match.id)
      },
      { location: repos[0], expectedCount: count }
    )
  )
  await page.locator(`[role="option"][data-worktree-id=${worktree}]:visible`).click()
  return { repo: repos[0] }
}

async function main() {
  const [, , file, ...requested] = process.argv
  const { ids, settings, fixture, M003 } = prepare(file, requested)
  const tool = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: import.meta.dirname,
    encoding: 'utf8'
  }).trim()
  const check = checkSource(settings.target, settings.sha)
  check()
  const response = await fetch(settings.renderer, {
    redirect: 'error',
    signal: AbortSignal.timeout(3500)
  })
  requireFixture(response.status === 200, 'renderer 没有返回 HTTP 200')
  mkdirSync(settings.output, { recursive: true })
  const parent = realpathSync(settings.output)
  const batch = mkdtempSync(path.join(parent, 'batch-'))
  const rows = []
  const record = (row) => {
    rows.push(row)
    writeFileSync(path.join(batch, 'batch.json'), JSON.stringify(rows, null, 2))
    console.log(row.id, row.status, row.output)
    if (row.status !== '通过') {
      process.exitCode = 2
    }
  }

  for (const id of ids) {
    requireFixture(!existsSync(path.join(parent, 'frozen.json')), '本轮已冻结，停止批跑')
    const startedAt = Date.now()
    let runnerStartedAt
    const out = path.join(batch, id)
    mkdirSync(out)
    const row = {
      id,
      stage: settings.stage,
      sha: settings.sha,
      catalog: settings.catalog,
      fixture,
      tool,
      start: startedAt,
      output: out,
      status: '阻断'
    }
    let shell
    try {
      check()
      if (id === 'M003') {
        requireFixture(
          [M003?.workspaceDir, M003?.projectsDir].every(
            (value) => typeof value === 'string' && path.isAbsolute(value)
          ),
          '请在本机环境登记 M003.workspaceDir 和 M003.projectsDir 的预期绝对路径'
        )
      }
      shell = await launchShell(settings, id, out, firstRun.includes(id))
      row.launchMs = Date.now() - startedAt
      const config = {
        ...settings,
        output: out,
        isolated: true,
        pid: shell.pid,
        port: shell.port
      }
      if (id === 'M003') {
        config.M003 = { workspaceDir: M003.workspaceDir, projectsDir: M003.projectsDir }
      }
      if (id === 'M058') {
        config.M058 = { userData: shell.profileDir }
      }
      if (id === 'M013' || id === 'M103') {
        config[id] = await prepareActiveRepo(shell.page, out, id === 'M013' ? 1 : 2)
      }
      const configFile = path.join(out, 'runner.json')
      writeFileSync(configFile, JSON.stringify(config, null, 2), { flag: 'wx' })
      runnerStartedAt = Date.now()
      const outcome = await runCase(shell, configFile, id, out)
      row.runnerMs = Date.now() - runnerStartedAt
      const result = read(path.join(out, settings.stage, id, 'result.json'))
      requireFixture(
        result.id === id &&
          result.stage === settings.stage &&
          result.sha === settings.sha &&
          result.catalog === settings.catalog &&
          Number.isFinite(result.end) &&
          ['通过', '失败', '阻断'].includes(result.status) &&
          outcome.code === (result.status === '通过' ? 0 : 2),
        'runner 退出码与正式结果不符'
      )
      if (id === 'M009' || id === 'M014') {
        const restarts = result.instances.slice(1)
        const expected = id === 'M014' ? 2 : 1
        requireFixture(
          (restarts.length === expected ||
            (result.status !== '通过' && result.block !== '部分步骤或取证未完成')) &&
            new Set(result.instances.map(({ pid }) => pid)).size === result.instances.length &&
            (!restarts.length || shell.owns(restarts.at(-1).pid)),
          '重启后的 Electron 未确认属于本轮 Job'
        )
      }
      check()
      row.status = result.status
      if (result.block) {
        row.block = result.block
      }
      if (result.issues?.length) {
        row.issues = result.issues
      }
    } catch (error) {
      row.error = error.message
      if (error.cleanupError) {
        row.cleanupError = error.cleanupError
      }
      if (error.cause instanceof AggregateError) {
        row.cleanupError = error.cause.errors.at(-1)?.message ?? error.cause.message
      }
    } finally {
      if (runnerStartedAt !== undefined) {
        row.runnerMs ??= Date.now() - runnerStartedAt
      }
      try {
        await shell?.stop()
      } catch (error) {
        row.status = '阻断'
        row.cleanupError = error.message
      }
      row.end = Date.now()
      row.elapsedMs = row.end - startedAt
      record(row)
    }
    requireFixture(!row.cleanupError, '独立实例回收未完成，批量执行停止')
  }
}

await main().catch((error) => {
  console.error(error)
  process.exitCode = 2
})
