import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { configuration } from './environment.mjs'
import { startOwned, windowsJobs } from './m084-windows-job.mjs'
import { Blocked, diagnostic, requireFixture, until } from './support.mjs'

const validPort = (port) => Number.isInteger(port) && port > 0 && port < 65536
const normalize = (value) => path.normalize(value).toLowerCase()
const read = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const sameFile = (left, right) => normalize(left) === normalize(right)
const runnerPath = fileURLToPath(new URL('./run.mjs', import.meta.url))
const restartLimit = 10 * 60 * 1000

function available(port) {
  return new Promise((resolve) => {
    const socket = createServer()
    socket.once('error', () => resolve(false))
    socket.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
      socket.close((error) => resolve(!error))
    })
  })
}

function live(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if (error.code === 'ESRCH') {
      return false
    }
    throw error
  }
}

export function takeRequest(dir, expected) {
  const file = path.join(dir, `restart-${expected.sequence}.request`)
  if (!existsSync(file)) {
    return false
  }
  const consumed = `${file}.consumed`
  requireFixture(!existsSync(consumed), '本轮重启请求已消费')
  renameSync(file, consumed)
  const request = read(consumed)
  requireFixture(
    Object.entries(expected).every(([key, value]) => request?.[key] === value),
    '重启请求与本轮实例不符'
  )
  return true
}

function prepare(configFile, directory) {
  requireFixture(process.platform === 'win32', 'M084 监督启动器需要 Windows')
  requireFixture(
    configFile && directory && /^[A-Za-z]:[\\/]/.test(directory),
    '请提供配置和绝对专用数据目录'
  )
  const config = configuration(path.resolve(configFile))
  delete config.environment
  requireFixture(
    config.isolated === true &&
      config.M084?.restart === 'supervised' &&
      /^(base|first|repair)$/.test(config.stage) &&
      /^[0-9a-f]{40}$/.test(config.sha) &&
      /^[0-9a-f]{40}$/.test(config.catalog) &&
      config.fixture &&
      config.profile &&
      config.output &&
      config.target &&
      validPort(config.port),
    '需要完整的隔离 M084 supervised 配置'
  )
  const renderer = new URL(config.renderer)
  requireFixture(
    renderer.protocol === 'http:' &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(renderer.hostname) &&
      renderer.origin === config.renderer &&
      renderer.port,
    'renderer 必须是专用回环 origin'
  )
  const restartPorts = config.M084.restartPorts ?? [config.port, config.port]
  if (config.M084.restartPorts !== undefined) {
    requireFixture(
      Array.isArray(restartPorts) &&
        restartPorts.length === 2 &&
        restartPorts.every(validPort) &&
        new Set([config.port, ...restartPorts]).size === 3,
      '监督重启需要两个独立的备用 CDP 端口'
    )
  }
  const ports = [...new Set([config.port, ...restartPorts])]
  requireFixture(!ports.includes(Number(renderer.port)), 'CDP 端口与 renderer 重叠')
  const data = realpathSync(directory)
  requireFixture(statSync(data).isDirectory() && data !== path.parse(data).root, '需要专用数据目录')
  config.target = realpathSync(config.target)
  config.output = path.resolve(config.output)
  requireFixture(!existsSync(path.join(config.output, 'frozen.json')), '本轮已冻结，请使用新目录')
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: config.target,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
  requireFixture(
    git('rev-parse', 'HEAD') === config.sha &&
      !git('status', '--porcelain', '--untracked-files=no'),
    '被测工作树版本或状态不符'
  )
  const executable = path.join(config.target, 'node_modules', 'electron', 'dist', 'electron.exe')
  const entry = read(path.join(config.target, 'package.json')).main
  requireFixture(
    existsSync(executable) &&
      typeof entry === 'string' &&
      existsSync(path.resolve(config.target, entry)),
    '被测工作树缺少 Electron 或 main 构建'
  )
  const stem = path.join(config.output, config.stage)
  const cases = path.join(stem, 'M084')
  const logs = path.join(stem, 'M084-launcher')
  requireFixture(!existsSync(cases) && !existsSync(logs), '本轮输出目录已有证据')
  const runtime = path.join(data, 'orca-runtime.json')
  const runtimePid = () => {
    if (!existsSync(runtime)) {
      return undefined
    }
    const { pid } = read(runtime)
    requireFixture(Number.isInteger(pid) && pid > 0, '专用目录的运行时 PID 无效')
    return pid
  }
  const lock = path.join(data, '.orca-sync-eval-m084.lock')
  const env = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) =>
          !/^(?:NODE_OPTIONS$|ORCA_|VITE_|CODEX_HOME$|GIT_|ELECTRON_)/i.test(key) &&
          !/(?:TOKEN|API_?KEY|PASSWORD|CREDENTIAL|SECRET|PAIRING)/i.test(key)
      )
    ),
    NODE_ENV: 'development',
    WORKBENCH_SHELL: '1',
    VITE_WORKBENCH_SHELL: '1',
    ORCA_PRODUCT_NAME: 'Workbench',
    ORCA_DEV_USER_DATA_PATH: data,
    ORCA_DEV_REPO_ROOT: config.target,
    ELECTRON_RENDERER_URL: config.renderer
  }

  const { chromium } = createRequire(path.join(config.target, 'package.json'))('playwright-core')
  return {
    config,
    restartPorts,
    ports,
    data,
    executable,
    cases,
    logs,
    lock,
    runtimePid,
    env,
    chromium
  }
}

async function connect(launch, instance, signal) {
  const { config, chromium, runtimePid } = launch
  const { pid, port } = instance
  let browser
  await until(async () => {
    signal.throwIfAborted()
    requireFixture(!instance.result && instance.owns(pid), '专用 Electron 已退出')
    if (runtimePid() !== pid) {
      return false
    }
    let response
    try {
      response = await fetch(`http://127.0.0.1:${port}/json/version`, {
        signal: AbortSignal.timeout(1500)
      })
    } catch {
      return false
    }
    if (!response.ok) {
      return false
    }
    const endpoint = new URL((await response.json()).webSocketDebuggerUrl)
    requireFixture(
      endpoint.origin === `ws://127.0.0.1:${port}` &&
        endpoint.pathname.startsWith('/devtools/browser/'),
      'CDP WebSocket 归属不符'
    )
    try {
      browser = await chromium.connectOverCDP(endpoint.href, { timeout: 3000 })
    } catch {
      return false
    }
    return true
  }, 30000)
  try {
    const session = await browser.newBrowserCDPSession()
    const { processInfo } = await session.send('SystemInfo.getProcessInfo')
    await session.detach()
    requireFixture(
      processInfo.find((p) => p.type === 'browser')?.id === pid &&
        runtimePid() === pid &&
        instance.owns(pid),
      'CDP、数据目录与本轮进程归属不符'
    )
    const page = await until(() => {
      signal.throwIfAborted()
      const pages = browser
        .contexts()
        .flatMap((context) => context.pages())
        .filter((candidate) => new URL(candidate.url()).origin === config.renderer)
      requireFixture(pages.length <= 1, '无法唯一识别专用 renderer')
      return pages[0]
    }, 15000)
    await page.waitForFunction(
      () =>
        window.__store?.getState().workspaceSessionReady === true && Boolean(window.api?.mobile),
      null,
      { timeout: 15000 }
    )
    const { identity, profile } = await page.evaluate(async () => ({
      identity: await window.api.app.getIdentity(),
      profile: window.__store.getState().activeOrcaProfileId
    }))
    requireFixture(
      identity.isDev &&
        identity.devRepoRoot &&
        sameFile(identity.devRepoRoot, config.target) &&
        profile === config.profile,
      '专用开发树或活动 profile 不符'
    )
    return { browser, page }
  } catch (error) {
    await browser.close().catch(() => {})
    throw error
  }
}

function grants(page) {
  return page.evaluate(async () => (await window.api.mobile.listRuntimeAccessGrants()).grants)
}

async function releasePort(port) {
  await until(() => available(port), 10000)
}

async function supervise(configFile, directory) {
  const launch = prepare(configFile, directory)
  const { config, cases, logs, ports, runtimePid, restartPorts } = launch
  const jobs = windowsJobs(config.target)
  writeFileSync(launch.lock, String(process.pid), { flag: 'wx' })
  const stop = new AbortController()
  const onSignal = () => stop.abort(new Blocked('收到中断'))
  process.on('SIGINT', onSignal)
  process.on('SIGTERM', onSignal)
  const noAbort = new AbortController().signal
  const record = { instances: [], requests: [], cleanup: { errors: [] } }
  const save = () => {
    const file = path.join(logs, 'supervision.json')
    writeFileSync(`${file}.tmp`, JSON.stringify(record, null, 2))
    renameSync(`${file}.tmp`, file)
  }
  let logging = false
  let temporary
  let current
  let runner
  let runnerAttempted = false
  let initialGrantsKnown = false
  const visit = async (instance, signal, action) => {
    const { browser, page } = await connect(launch, instance, signal)
    try {
      return await action(page)
    } finally {
      await browser.close().catch(() => {})
    }
  }
  const start = async (port, generation) => {
    await releasePort(port)
    const instance = await startOwned(
      jobs,
      launch.executable,
      [config.target, `--remote-debugging-port=${port}`],
      { cwd: config.target, env: launch.env },
      path.join(logs, `electron-${generation}.log`)
    )
    current = {
      ...instance,
      get result() {
        return instance.result
      },
      port
    }
    record.instances.push({ generation, pid: instance.pid, port })
    save()
    return current
  }
  const stopCurrent = async () => {
    if (current) {
      const { port } = current
      await current.stop()
      current = undefined
      await releasePort(port)
    }
  }
  const cleanup = async (label, action) => {
    try {
      await action()
      return true
    } catch (error) {
      record.cleanup.errors.push({ label, reason: diagnostic(error) })
      return false
    }
  }

  try {
    const pid = runtimePid()
    requireFixture(!pid || !live(pid), '专用数据目录已有活动运行时')
    for (const port of ports) {
      requireFixture(await available(port), '本轮 CDP 端口已占用')
    }
    mkdirSync(path.dirname(logs), { recursive: true })
    mkdirSync(logs)
    logging = true
    await start(config.port, 0)
    await visit(current, stop.signal, async (page) => {
      record.initialGrants = (await grants(page)).length
      save()
      requireFixture(record.initialGrants === 0, '专用 profile 起始授权必须为空')
      initialGrantsKnown = true
    })
    stop.signal.throwIfAborted()
    temporary = mkdtempSync(path.join(tmpdir(), 'orca-m084-'))
    const file = path.join(temporary, 'run.json')
    writeFileSync(file, JSON.stringify({ ...config, pid: current.pid }), { flag: 'wx' })
    runnerAttempted = true
    runner = await startOwned(
      jobs,
      process.execPath,
      [runnerPath, file, 'M084'],
      { cwd: process.cwd() },
      path.join(logs, 'runner.log')
    )
    record.runner = { pid: runner.pid }
    save()
    const deadline = Date.now() + restartLimit
    for (let sequence = 1; sequence <= 2; sequence++) {
      const previous = current
      const expected = {
        sequence,
        mode: 'supervised',
        previousPid: previous.pid,
        port: restartPorts[sequence - 1],
        renderer: config.renderer,
        profile: config.profile
      }
      const requested = await until(
        () => {
          stop.signal.throwIfAborted()
          if (takeRequest(cases, expected)) {
            return 'request'
          }
          return runner.result && 'runner'
        },
        Math.max(0, deadline - Date.now())
      )
      requireFixture(requested === 'request', '用例在发布下一次重启请求前退出')
      requireFixture(!live(previous.pid), '重启请求发布时旧 PID 仍在运行')
      await stopCurrent()
      const observed = {
        sequence,
        previousPid: previous.pid,
        previousPort: previous.port,
        previousPortReleased: true
      }
      record.requests.push(observed)
      save()
      stop.signal.throwIfAborted()
      await start(expected.port, sequence)
      await visit(current, stop.signal, async () => {})
      observed.currentPid = current.pid
      observed.currentPort = current.port
      save()
    }
    await until(
      () => {
        stop.signal.throwIfAborted()
        return runner.result
      },
      Math.max(0, deadline - Date.now())
    )
    requireFixture(runner.result.code === 0, 'M084 用例执行未通过')
  } catch (error) {
    record.error = diagnostic(error)
  } finally {
    if (runner) {
      const halted = await cleanup('结束用例进程', () => runner.stop())
      record.runner = { pid: runner.pid, ...runner.result, halted }
    }
    if (initialGrantsKnown && runnerAttempted && (!runner || record.runner.halted)) {
      const clear = (instance) =>
        visit(instance, noAbort, async (page) => {
          const before = await grants(page)
          record.cleanup.before ??= before.length
          for (const { deviceId } of before) {
            await page.evaluate(
              (id) => window.api.mobile.revokeRuntimeAccess({ deviceId: id }),
              deviceId
            )
          }
          const after = (await grants(page)).length
          record.cleanup.remaining = after
          requireFixture(after === 0, '专用 profile 授权未清零')
        })
      let cleared = false
      if (current && !current.result && current.owns(current.pid)) {
        try {
          await clear(current)
          cleared = true
        } catch (error) {
          record.cleanup.retryReason = diagnostic(error)
        }
      }
      if (!cleared) {
        await cleanup('恢复专用实例并撤销授权', async () => {
          await stopCurrent()
          const pid = runtimePid()
          requireFixture(!pid || !live(pid), '专用数据目录已有活动运行时')
          await clear(await start(config.port, 'cleanup'))
        })
      }
    }
    await cleanup('结束专用 Electron', stopCurrent)
    if (logging) {
      await cleanup('核对本轮 CDP 端口释放', async () => {
        for (const port of ports) {
          await releasePort(port)
        }
        record.cleanup.releasedPorts = ports
      })
    }
    if (temporary) {
      await cleanup('删除临时配置', () => rmSync(path.join(temporary, 'run.json'), { force: true }))
      await cleanup('删除空配置目录', () => rmdirSync(temporary))
    }
    await cleanup('释放专用数据目录锁', () => rmSync(launch.lock))
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    if (logging) {
      save()
    }
  }

  if (record.error || record.cleanup.errors.length) {
    throw new Blocked(record.error ?? 'M084 独立清理未完成')
  }
  console.log('M084 监督重启和独立清理完成')
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  supervise(process.argv[2], process.argv[3]).catch((error) => {
    console.error(diagnostic(error))
    process.exitCode = 2
  })
}
