import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { spawnProcess } from '@orca/process-host'
import type { ProcessSpec } from '@orca/process-host/process-spec'
import { parseArgs, validateCommandAndFlags } from '../../arguments/args'
import { ORCHESTRATION_WORKER_COMMAND_SPECS } from '../../specs/orchestration-worker-specs'
import { RuntimeClientError } from '../../runtime/connection/types'
import type { RuntimeClient } from '../../runtime/client'

type SpawnedProcess = ReturnType<typeof spawnProcess>

const spawnProcessMock = vi.hoisted(() => vi.fn<(spec: ProcessSpec) => SpawnedProcess>())

vi.mock('@orca/process-host', () => ({
  spawnProcess: spawnProcessMock
}))

import {
  ORCHESTRATION_WORKER_LAUNCH_HANDLER,
  WORKER_START_BACKGROUND_CHILD_ENV,
  isBackgroundRequested,
  pruneBackgroundWorkerLogs,
  stripBackgroundFlags
} from './worker-launch-handler'

class FakeChildProcess extends EventEmitter {
  pid: number | undefined
  unref = vi.fn()

  constructor(pid: number | undefined) {
    super()
    this.pid = pid
  }
}

function createFakeClient() {
  const calls: { method: string; params: Record<string, unknown> | undefined }[] = []
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: worker-start handler only invokes client.call.
  const client = {
    call: async (method: string, params?: Record<string, unknown>) => {
      calls.push({ method, params })
      if (method === 'status.get') {
        return {
          result: { capabilities: [] },
          meta: { runtimeId: 'rt_cli' }
        }
      }
      return {
        result: { dispatchId: 'ctx_fg', taskId: 'task_1', state: 'ready' },
        meta: { runtimeId: 'rt_cli' }
      }
    }
  } as unknown as RuntimeClient
  return { client, calls }
}

function parseQueuedReceipt(raw: unknown): {
  ok: boolean
  result: { state: string; pid: number; logPath: string }
} {
  const parsed: unknown = JSON.parse(String(raw))
  if (typeof parsed !== 'object' || parsed === null || !('ok' in parsed) || !('result' in parsed)) {
    throw new Error(`Unexpected receipt JSON: ${String(raw)}`)
  }
  const { ok, result } = parsed
  if (
    typeof ok !== 'boolean' ||
    typeof result !== 'object' ||
    result === null ||
    !('state' in result) ||
    !('pid' in result) ||
    !('logPath' in result) ||
    typeof result.state !== 'string' ||
    typeof result.pid !== 'number' ||
    typeof result.logPath !== 'string'
  ) {
    throw new Error(`Unexpected receipt payload: ${String(raw)}`)
  }
  return { ok, result: { state: result.state, pid: result.pid, logPath: result.logPath } }
}

const createdTempDirs: string[] = []
const createdLogPaths: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  spawnProcessMock.mockReset()
  delete process.env[WORKER_START_BACKGROUND_CHILD_ENV]
  for (const logPath of createdLogPaths.splice(0)) {
    rmSync(logPath, { force: true })
  }
  for (const dir of createdTempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('stripBackgroundFlags and background flag parsing', () => {
  test('removes every boolean assignment form and handles preceding boolean flags', () => {
    expect(
      stripBackgroundFlags([
        'orchestration',
        'worker-start',
        '--json',
        '--background',
        '--background=true',
        '--background=false',
        '--background=0',
        '--task',
        'task-1'
      ])
    ).toEqual(['orchestration', 'worker-start', '--json', '--task', 'task-1'])
  })

  test('preserves value-flag payloads and arguments after --', () => {
    expect(
      stripBackgroundFlags([
        'orchestration',
        'worker-start',
        '--spec',
        '--background=part-of-spec',
        '--task-title',
        '--background',
        '--background=true',
        '--',
        '--background=false'
      ])
    ).toEqual([
      'orchestration',
      'worker-start',
      '--spec',
      '--background=part-of-spec',
      '--task-title',
      '--background',
      '--',
      '--background=false'
    ])
  })

  test('isBackgroundRequested activates only for the parsed true boolean', () => {
    expect(isBackgroundRequested(true)).toBe(true)
    expect(isBackgroundRequested(false)).toBe(false)
    expect(isBackgroundRequested('false')).toBe(false)
    expect(isBackgroundRequested('0')).toBe(false)
    expect(isBackgroundRequested(undefined)).toBe(false)
  })

  test('CLI argument validation accepts --background and rejects --background=false/0', () => {
    const commandPaths = ORCHESTRATION_WORKER_COMMAND_SPECS.map((spec) => spec.path)
    const valid = parseArgs(
      ['orchestration', 'worker-start', '--background', '--task', 'task_1'],
      commandPaths,
      ORCHESTRATION_WORKER_COMMAND_SPECS
    )
    expect(valid.flags.get('background')).toBe(true)
    expect(() => validateCommandAndFlags(ORCHESTRATION_WORKER_COMMAND_SPECS, valid)).not.toThrow()

    for (const rawFlag of ['--background=false', '--background=0']) {
      const parsed = parseArgs(
        ['orchestration', 'worker-start', rawFlag, '--task', 'task_1'],
        commandPaths,
        ORCHESTRATION_WORKER_COMMAND_SPECS
      )
      expect(() => validateCommandAndFlags(ORCHESTRATION_WORKER_COMMAND_SPECS, parsed)).toThrow(
        /--background does not take a value/
      )
    }
  })
})

describe('ORCHESTRATION_WORKER_LAUNCH_HANDLER --background', () => {
  test('detaches via process-host, sets env lock, and returns queued receipt immediately', async () => {
    const { client, calls } = createFakeClient()
    const fakeChild = new FakeChildProcess(43210)
    spawnProcessMock.mockImplementation(() => {
      queueMicrotask(() => fakeChild.emit('spawn'))
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: FakeChildProcess implements the EventEmitter/pid/unref surface used by launchWorkerStartInBackground.
      return fakeChild as unknown as SpawnedProcess
    })
    const output = vi.spyOn(console, 'log').mockImplementation(() => {})

    await ORCHESTRATION_WORKER_LAUNCH_HANDLER['orchestration worker-start']({
      flags: new Map<string, string | boolean>([
        ['background', true],
        ['task', 'task_1'],
        ['agent', 'codex'],
        ['from', 'orca_session_id:coord-1']
      ]),
      client,
      cwd: process.cwd(),
      json: true,
      rawArgs: [
        'orchestration',
        'worker-start',
        '--background',
        '--task',
        'task_1',
        '--agent',
        'codex',
        '--from',
        'orca_session_id:coord-1',
        '--json'
      ]
    })

    expect(calls.some((call) => call.method === 'orchestration.workerStart')).toBe(false)
    expect(spawnProcessMock).toHaveBeenCalledTimes(1)
    const spec = spawnProcessMock.mock.calls[0][0]
    expect(spec.detached).toBe(true)
    expect(spec.cwd).toBe(process.cwd())
    expect(spec.args).not.toContain('--background')
    expect(spec.args).toContain('worker-start')
    expect(spec.env?.[WORKER_START_BACKGROUND_CHILD_ENV]).toBe('1')
    expect(Array.isArray(spec.stdio)).toBe(true)
    expect(fakeChild.unref).toHaveBeenCalledTimes(1)

    const printed = parseQueuedReceipt(output.mock.calls[0][0])
    createdLogPaths.push(printed.result.logPath)
    expect(printed.ok).toBe(true)
    expect(printed.result.state).toBe('queued')
    expect(printed.result.pid).toBe(43210)
    expect(existsSync(printed.result.logPath)).toBe(true)
  })

  test('sets ELECTRON_RUN_AS_NODE=1 when running under Electron and refuses missing rawArgs', async () => {
    const { client } = createFakeClient()

    await expect(
      ORCHESTRATION_WORKER_LAUNCH_HANDLER['orchestration worker-start']({
        flags: new Map<string, string | boolean>([
          ['background', true],
          ['task', 'task_1'],
          ['from', 'orca_session_id:coord-1']
        ]),
        client,
        cwd: process.cwd(),
        json: true
      })
    ).rejects.toThrow(/--background requires the normal CLI invocation/)
    expect(spawnProcessMock).not.toHaveBeenCalled()

    const originalElectron = process.versions.electron
    Object.defineProperty(process.versions, 'electron', {
      value: '35.0.0',
      configurable: true
    })
    const fakeChild = new FakeChildProcess(65432)
    spawnProcessMock.mockImplementationOnce(() => {
      queueMicrotask(() => fakeChild.emit('spawn'))
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: FakeChildProcess implements the minimal child process contract.
      return fakeChild as unknown as SpawnedProcess
    })
    const output = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      await ORCHESTRATION_WORKER_LAUNCH_HANDLER['orchestration worker-start']({
        flags: new Map<string, string | boolean>([
          ['background', true],
          ['task', 'task_1'],
          ['from', 'orca_session_id:coord-1']
        ]),
        client,
        cwd: process.cwd(),
        json: true,
        rawArgs: ['orchestration', 'worker-start', '--background', '--task', 'task_1']
      })
      const spec = spawnProcessMock.mock.calls[0][0]
      expect(spec.env?.ELECTRON_RUN_AS_NODE).toBe('1')
      const printed = parseQueuedReceipt(output.mock.calls[0][0])
      createdLogPaths.push(printed.result.logPath)
    } finally {
      if (originalElectron === undefined) {
        Reflect.deleteProperty(process.versions, 'electron')
      } else {
        Object.defineProperty(process.versions, 'electron', {
          value: originalElectron,
          configurable: true
        })
      }
    }
  })

  test('runs foreground workerStart when background flag is false or 0', async () => {
    for (const value of ['false', '0'] as const) {
      const { client, calls } = createFakeClient()
      const output = vi.spyOn(console, 'log').mockImplementation(() => {})
      await ORCHESTRATION_WORKER_LAUNCH_HANDLER['orchestration worker-start']({
        flags: new Map<string, string | boolean>([
          ['background', value],
          ['task', 'task_1'],
          ['agent', 'codex'],
          ['from', 'orca_session_id:coord-1'],
          ['full', true]
        ]),
        client,
        cwd: process.cwd(),
        json: true,
        rawArgs: ['orchestration', 'worker-start', `--background=${value}`, '--task', 'task_1']
      })
      output.mockRestore()
      expect(spawnProcessMock).not.toHaveBeenCalled()
      expect(calls.some((call) => call.method === 'orchestration.workerStart')).toBe(true)
    }
  })

  test('refuses nested --background starts when env lock is set, but allows foreground child', async () => {
    process.env[WORKER_START_BACKGROUND_CHILD_ENV] = '1'
    const { client, calls } = createFakeClient()

    await expect(
      ORCHESTRATION_WORKER_LAUNCH_HANDLER['orchestration worker-start']({
        flags: new Map<string, string | boolean>([
          ['background', true],
          ['task', 'task_1'],
          ['from', 'orca_session_id:coord-1']
        ]),
        client,
        cwd: process.cwd(),
        json: true,
        rawArgs: ['orchestration', 'worker-start', '--background', '--task', 'task_1']
      })
    ).rejects.toThrow(/Nested --background worker starts are refused/)
    expect(spawnProcessMock).not.toHaveBeenCalled()
    expect(calls.some((call) => call.method === 'orchestration.workerStart')).toBe(false)

    // The detached child itself runs without --background and must proceed to workerStart.
    const output = vi.spyOn(console, 'log').mockImplementation(() => {})
    await ORCHESTRATION_WORKER_LAUNCH_HANDLER['orchestration worker-start']({
      flags: new Map<string, string | boolean>([
        ['task', 'task_1'],
        ['from', 'orca_session_id:coord-1'],
        ['full', true]
      ]),
      client,
      cwd: process.cwd(),
      json: true,
      rawArgs: ['orchestration', 'worker-start', '--task', 'task_1']
    })
    output.mockRestore()
    expect(calls.some((call) => call.method === 'orchestration.workerStart')).toBe(true)
  })

  test('refuses --spec-file - in background mode and accepts a real spec file', async () => {
    const { client } = createFakeClient()

    await expect(
      ORCHESTRATION_WORKER_LAUNCH_HANDLER['orchestration worker-start']({
        flags: new Map<string, string | boolean>([
          ['background', true],
          ['spec-file', '-'],
          ['from', 'orca_session_id:coord-1']
        ]),
        client,
        cwd: process.cwd(),
        json: true,
        rawArgs: ['orchestration', 'worker-start', '--background', '--spec-file', '-']
      })
    ).rejects.toThrow(/--spec-file -/)
    expect(spawnProcessMock).not.toHaveBeenCalled()

    const tempDir = mkdtempSync(join(tmpdir(), 'orca-worker-spec-'))
    createdTempDirs.push(tempDir)
    const specFile = join(tempDir, 'spec.md')
    writeFileSync(specFile, 'Implement task cleanly\n', 'utf8')

    const fakeChild = new FakeChildProcess(54321)
    spawnProcessMock.mockImplementation(() => {
      queueMicrotask(() => fakeChild.emit('spawn'))
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: FakeChildProcess implements the minimal child process contract.
      return fakeChild as unknown as SpawnedProcess
    })
    const output = vi.spyOn(console, 'log').mockImplementation(() => {})

    await ORCHESTRATION_WORKER_LAUNCH_HANDLER['orchestration worker-start']({
      flags: new Map<string, string | boolean>([
        ['background', true],
        ['spec-file', specFile],
        ['from', 'orca_session_id:coord-1']
      ]),
      client,
      cwd: tempDir,
      json: true,
      rawArgs: ['orchestration', 'worker-start', '--background', '--spec-file', specFile]
    })

    const printed = parseQueuedReceipt(output.mock.calls[0][0])
    createdLogPaths.push(printed.result.logPath)
    expect(printed.result.pid).toBe(54321)
    expect(spawnProcessMock).toHaveBeenCalledTimes(1)
  })

  test('reclaims newly created log file on synchronous spawn throw, async error, and missing pid', async () => {
    const logDir = join(tmpdir(), 'orca-worker-start')
    const snapshotLogs = (): Set<string> =>
      existsSync(logDir)
        ? new Set(readdirSync(logDir).filter((name) => name.endsWith('.log')))
        : new Set()

    const { client } = createFakeClient()
    const baseCtx = {
      flags: new Map<string, string | boolean>([
        ['background', true],
        ['task', 'task_1'],
        ['from', 'orca_session_id:coord-1']
      ]),
      client,
      cwd: process.cwd(),
      json: true,
      rawArgs: ['orchestration', 'worker-start', '--background', '--task', 'task_1']
    }

    // 1. Synchronous throw from spawnProcess
    const beforeSync = snapshotLogs()
    spawnProcessMock.mockImplementationOnce(() => {
      throw new Error('sync spawn failure')
    })
    await expect(
      ORCHESTRATION_WORKER_LAUNCH_HANDLER['orchestration worker-start'](baseCtx)
    ).rejects.toThrow('sync spawn failure')
    expect([...snapshotLogs()].filter((name) => !beforeSync.has(name))).toEqual([])

    // 2. Asynchronous error event from spawned child
    const beforeAsync = snapshotLogs()
    const failingChild = new FakeChildProcess(undefined)
    spawnProcessMock.mockImplementationOnce(() => {
      queueMicrotask(() => failingChild.emit('error', new Error('async ENOENT')))
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: FakeChildProcess implements the minimal child process contract.
      return failingChild as unknown as SpawnedProcess
    })
    await expect(
      ORCHESTRATION_WORKER_LAUNCH_HANDLER['orchestration worker-start'](baseCtx)
    ).rejects.toThrow('async ENOENT')
    expect(failingChild.unref).not.toHaveBeenCalled()
    expect([...snapshotLogs()].filter((name) => !beforeAsync.has(name))).toEqual([])

    // 3. Missing pid on spawn event
    const beforeMissingPid = snapshotLogs()
    const pidlessChild = new FakeChildProcess(undefined)
    spawnProcessMock.mockImplementationOnce(() => {
      queueMicrotask(() => pidlessChild.emit('spawn'))
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: FakeChildProcess implements the minimal child process contract.
      return pidlessChild as unknown as SpawnedProcess
    })
    await expect(
      ORCHESTRATION_WORKER_LAUNCH_HANDLER['orchestration worker-start'](baseCtx)
    ).rejects.toBeInstanceOf(RuntimeClientError)
    expect([...snapshotLogs()].filter((name) => !beforeMissingPid.has(name))).toEqual([])
  })
})

describe('pruneBackgroundWorkerLogs', () => {
  test('removes expired and excess .log files while keeping recent logs and non-log files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orca-worker-log-prune-'))
    createdTempDirs.push(dir)
    const nowMs = 1_700_000_000_000
    const writeTimed = (name: string, ageMs: number): string => {
      const filePath = join(dir, name)
      writeFileSync(filePath, 'log\n', 'utf8')
      const mtime = new Date(nowMs - ageMs)
      utimesSync(filePath, mtime, mtime)
      return filePath
    }

    const expired = writeTimed('expired.log', 5_000)
    const oldestKeptCandidate = writeTimed('old-excess.log', 1_500)
    const newerA = writeTimed('recent-a.log', 1_000)
    const newerB = writeTimed('recent-b.log', 500)
    const nonLog = writeTimed('keep-me.txt', 10_000)

    pruneBackgroundWorkerLogs(dir, nowMs, { maxAgeMs: 2_000, maxFiles: 2 })

    expect(existsSync(expired)).toBe(false)
    expect(existsSync(oldestKeptCandidate)).toBe(false)
    expect(existsSync(newerA)).toBe(true)
    expect(existsSync(newerB)).toBe(true)
    expect(existsSync(nonLog)).toBe(true)
  })
})
