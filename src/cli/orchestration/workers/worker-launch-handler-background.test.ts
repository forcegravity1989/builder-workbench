import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { spawnProcess } from '@orca/process-host'
import type { ProcessSpec } from '@orca/process-host/process-spec'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { parseArgs, validateCommandAndFlags } from '../../arguments/args'
import type { RuntimeClient } from '../../runtime/client'
import { COMMAND_SPECS } from '../../specs'
import { ORCHESTRATION_WORKER_LAUNCH_HANDLER } from './worker-launch-handler'
import { WORKER_START_BACKGROUND_CHILD_ENV } from './worker-start-background'

type SpawnedProcess = ReturnType<typeof spawnProcess>
const spawn = vi.hoisted(() => vi.fn<(spec: ProcessSpec) => SpawnedProcess>())
const clearStdHandleInheritance = vi.hoisted(() => vi.fn(() => []))
vi.mock('@orca/process-host', () => ({ spawnProcess: spawn }))
vi.mock('../../../shared/secure-storage/windows-security-addon', () => ({
  loadWindowsSecurity: () => ({
    addon: { hasNativeExport: () => true, clearStdHandleInheritance }
  })
}))

class FakeChild extends EventEmitter {
  unref = vi.fn()

  constructor(readonly pid?: number) {
    super()
  }
}

function queueChild(child: FakeChild, error?: Error) {
  spawn.mockImplementationOnce(() => {
    queueMicrotask(() => (error ? child.emit('error', error) : child.emit('spawn')))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler uses only the event, pid and unref surface.
    return child as unknown as SpawnedProcess
  })
}

let profile: string
let logDir: string

beforeEach(() => {
  profile = mkdtempSync(join(tmpdir(), 'orca-worker-start-test-'))
  logDir = join(profile, 'background-worker-starts')
  vi.stubEnv('ORCA_USER_DATA_PATH', profile)
  vi.stubEnv(WORKER_START_BACKGROUND_CHILD_ENV, undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  clearStdHandleInheritance.mockClear()
  spawn.mockReset()
  rmSync(profile, { recursive: true, force: true })
})

const start = ORCHESTRATION_WORKER_LAUNCH_HANDLER['orchestration worker-start']
const commandPaths = COMMAND_SPECS.map(({ path }) => path)
function context(...args: string[]) {
  const rawArgs = ['orchestration', 'worker-start', ...args, '--from', 'orca_session_id:fixture']
  const parsed = parseArgs(rawArgs, commandPaths, COMMAND_SPECS)
  validateCommandAndFlags(COMMAND_SPECS, parsed)
  const call = vi.fn(async (method: string) => {
    if (method === 'orchestration.workerStart') {
      return { result: { dispatchId: 'ctx_fixture', taskId: 'task_fixture', state: 'ready' } }
    }
    throw new Error(`Unexpected method ${method}`)
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: worker start only needs call and isRemote.
  const client = { call, isRemote: false } as unknown as RuntimeClient
  return {
    flags: parsed.flags,
    rawArgs,
    json: parsed.flags.has('json'),
    cwd: profile,
    client,
    call
  }
}

test('queues only after OS spawn, without contacting the host or waiting for child exit', async () => {
  const child = new FakeChild(43210)
  const atSpawn = Promise.withResolvers<void>()
  spawn.mockImplementationOnce(() => {
    atSpawn.resolve()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler uses only the event, pid and unref surface.
    return child as unknown as SpawnedProcess
  })
  const output = vi.spyOn(console, 'log').mockImplementation(() => {})
  const ctx = context('--background=true', '--spec=--background=fixture', '--item', '7', '--json')
  const pending = start(ctx)
  await atSpawn.promise
  expect(clearStdHandleInheritance).toHaveBeenCalledTimes(process.platform === 'win32' ? 1 : 0)
  expect(output).not.toHaveBeenCalled()
  child.emit('spawn')
  await pending

  const [[spec]] = spawn.mock.calls
  expect(spec).toMatchObject({
    program: process.execPath,
    detached: true,
    env: { [WORKER_START_BACKGROUND_CHILD_ENV]: '1' },
    stdio: ['ignore', expect.any(Number), expect.any(Number)]
  })
  expect(spec.args).toEqual([
    ...process.execArgv,
    process.argv[1],
    ...ctx.rawArgs.filter((arg) => arg !== '--background=true')
  ])
  expect(spec.stdio?.[1]).toBe(spec.stdio?.[2])
  expect(ctx.call).not.toHaveBeenCalled()
  expect(child.unref).toHaveBeenCalledOnce()
  const [log] = readdirSync(logDir)
  expect(JSON.parse(output.mock.lastCall?.[0])).toMatchObject({
    ok: true,
    result: { state: 'queued', pid: 43210, logPath: join(logDir, log) }
  })
})

test('explicit false and 0 restore the foreground path, even in a detached child', async () => {
  vi.stubEnv(WORKER_START_BACKGROUND_CHILD_ENV, '1')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  for (const value of ['false', '0']) {
    const ctx = context(
      '--background',
      `--background=${value}`,
      '--task',
      'task_fixture',
      '--json',
      '--full'
    )
    await start(ctx)
    expect(ctx.call).toHaveBeenCalledWith(
      'orchestration.workerStart',
      expect.objectContaining({ task: 'task_fixture' })
    )
  }
  expect(spawn).not.toHaveBeenCalled()
})

test('rejects invalid switches, recursive launches and stdin without touching the runtime or logs', async () => {
  expect(() => context('--background=maybe')).toThrow(/does not take a value/)
  const nested = context('--background', '--task', 'task_fixture')
  vi.stubEnv(WORKER_START_BACKGROUND_CHILD_ENV, '1')
  await expect(start(nested)).rejects.toThrow(/Nested --background/)
  vi.stubEnv(WORKER_START_BACKGROUND_CHILD_ENV, undefined)
  const piped = context('--background', '--spec-file', '-')
  await expect(start(piped)).rejects.toThrow(/--background cannot read --spec-file -/)
  await expect(start({ ...nested, rawArgs: undefined })).rejects.toThrow(/normal CLI invocation/)
  expect(nested.call).not.toHaveBeenCalled()
  expect(piped.call).not.toHaveBeenCalled()
  expect(spawn).not.toHaveBeenCalled()
  expect(existsSync(logDir)).toBe(false)
})

test('keeps the fresh log and its visible path while reaping expired and excess logs', async () => {
  const now = new Date('2026-12-30T10:00:00Z')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  const createLog = (ageMs: number) => {
    const name = `worker-start-${randomUUID()}.log`
    const path = join(logDir, name)
    writeFileSync(path, 'prior result')
    const time = new Date(now.getTime() - ageMs)
    utimesSync(path, time, time)
    return name
  }
  mkdirSync(logDir)
  const expired = createLog(25 * 60 * 60 * 1000)
  const excess = createLog(120_000)
  const retained = Array.from({ length: 99 }, () => createLog(10_000))
  writeFileSync(join(logDir, 'unrelated.log'), 'unrelated')
  const output = vi.spyOn(console, 'log').mockImplementation(() => {})
  queueChild(new FakeChild(54321))
  const ctx = context('--background', '--spec-file', 'task spec.md')
  await start(ctx)
  expect(spawn.mock.calls[0][0].args).toContain('task spec.md')
  const files = readdirSync(logDir)
  expect(files).not.toContain(expired)
  expect(files).not.toContain(excess)
  const fresh = files.filter((file) => file !== 'unrelated.log' && !retained.includes(file))
  expect(fresh).toHaveLength(1)
  expect(files).toHaveLength(101)
  expect(output).toHaveBeenCalledWith(expect.stringContaining(join(logDir, fresh[0])))
})

test('synchronous, asynchronous and pid-less spawn failures publish no queued receipt and reclaim the new log', async () => {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {})
  const ctx = context('--background', '--task', 'task_fixture', '--json')
  const failing = new FakeChild()
  const pidless = new FakeChild()
  spawn.mockImplementationOnce(() => {
    throw new Error('sync spawn failure')
  })
  queueChild(failing, new Error('async ENOENT'))
  queueChild(pidless)

  for (const message of ['sync spawn failure', 'async ENOENT', 'no process ID']) {
    await expect(start(ctx)).rejects.toMatchObject({
      code: 'runtime_unavailable',
      message: expect.stringContaining(message)
    })
    expect(readdirSync(logDir)).toEqual([])
  }
  expect(failing.unref).not.toHaveBeenCalled()
  expect(pidless.unref).not.toHaveBeenCalled()
  expect(output).not.toHaveBeenCalled()
  expect(ctx.call).not.toHaveBeenCalled()
})
