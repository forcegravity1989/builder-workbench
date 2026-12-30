import type { CommandHandler } from '../../dispatch/dispatch'
import { printResult } from '../../output/command-result-output'
import { withReceiptNext } from '../receipt-next-text'
import {
  getOptionalStringFlag,
  getPresentNonBlankStringFlag,
  getPresentStringFlag
} from '../../arguments/flags'
import { RuntimeClientError } from '../../runtime/connection/types'
import type { RuntimeClient } from '../../runtime/client'
import type { RuntimeStatus } from '../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { ORCHESTRATION_WORKER_LAUNCH_PREFERENCES_RUNTIME_CAPABILITY } from '../../../shared/orchestration/orchestration-runtime-capabilities'
import { callOrchestrationMutation } from '../recovery/mutation-request'
import { getOptionalPositiveIntegerValueFlag } from '../numeric-flags'
import { isDevCliInvocation } from '../recovery/runtime-compatibility'
import { resolveCoordinatorTerminalHandle } from '../identity/terminal-identity'
import { formatWorkerStart, type WorkerReleaseReceipt } from './worker-output'
import {
  isLiveWorkerStart,
  WORKER_START_VIEW,
  type WorkerStartAgentReceipt
} from './worker-start-agent-view'
import { reconcileWorkerStartTimeout } from './worker-start-timeout'
import {
  printOrchestrationResult,
  renderOrchestrationArgv,
  reportOrchestrationFailure
} from '../agent-view'
import { explainOlderRuntimeRunRequired } from '../recovery/older-runtime-run-binding'
import { withResolvedNextCommands } from '../recovery/orchestration-mutation-recovery'
import { readTextOrFileFlag } from '../../arguments/command-body-input'
import { refuseAgentServerRoute } from '../identity/agent-server-route'
import { readWorkerStartWakeNote } from './worker-start-wake-note'
import { randomUUID } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnProcess } from '@orca/process-host'
import type { ProcessSpec } from '@orca/process-host/process-spec'
import { CLI_BOOLEAN_FLAGS } from '../../../shared/cli/cli-argument-boundary'

export const WORKER_START_BACKGROUND_CHILD_ENV = 'ORCA_WORKER_START_BACKGROUND_CHILD'
const BACKGROUND_LOG_DIR_NAME = 'orca-worker-start'
const BACKGROUND_LOG_MAX_AGE_MS = 24 * 60 * 60 * 1000
const BACKGROUND_LOG_MAX_FILES = 100

/** Start the real worker command outside the scheduler process. The child uses the
 * existing worker-start path, so item linking, permissions and mutation receipts
 * remain authoritative on the Orca host while the caller gets a queue response. */
export function stripBackgroundFlags(rawArgs: readonly string[]): string[] {
  const result: string[] = []
  let consumesNext = false
  let afterTerminator = false
  for (const arg of rawArgs) {
    if (arg === '--') {
      consumesNext = false
      afterTerminator = true
      result.push(arg)
      continue
    }
    if (consumesNext) {
      result.push(arg)
      consumesNext = false
      continue
    }
    if (!afterTerminator && (arg === '--background' || arg.startsWith('--background='))) {
      continue
    }
    result.push(arg)
    if (
      !afterTerminator &&
      arg.startsWith('--') &&
      arg.length > 2 &&
      !arg.includes('=') &&
      !CLI_BOOLEAN_FLAGS.has(arg.slice(2))
    ) {
      consumesNext = true
    }
  }
  return result
}

export function isBackgroundRequested(value: string | boolean | undefined): boolean {
  return value === true
}

export function pruneBackgroundWorkerLogs(
  logDir: string,
  nowMs = Date.now(),
  options: { maxAgeMs?: number; maxFiles?: number } = {}
): void {
  const maxAgeMs = options.maxAgeMs ?? BACKGROUND_LOG_MAX_AGE_MS
  const maxFiles = options.maxFiles ?? BACKGROUND_LOG_MAX_FILES
  let entries: string[]
  try {
    entries = readdirSync(logDir).filter((name) => name.endsWith('.log'))
  } catch {
    return
  }
  const dated: { path: string; mtimeMs: number }[] = []
  for (const name of entries) {
    const filePath = join(logDir, name)
    try {
      const stats = statSync(filePath)
      if (!stats.isFile()) {
        continue
      }
      if (nowMs - stats.mtimeMs > maxAgeMs) {
        rmSync(filePath, { force: true })
        continue
      }
      dated.push({ path: filePath, mtimeMs: stats.mtimeMs })
    } catch {
      // Ignore files that disappeared or are locked by an active child.
    }
  }
  if (dated.length <= maxFiles) {
    return
  }
  dated.sort((a, b) => a.mtimeMs - b.mtimeMs)
  const excess = dated.length - maxFiles
  for (let index = 0; index < excess; index += 1) {
    try {
      rmSync(dated[index].path, { force: true })
    } catch {
      // Ignore files locked by an active child on Windows.
    }
  }
}

function cleanupLogFile(logPath: string): void {
  try {
    rmSync(logPath, { force: true })
  } catch {
    // Best-effort cleanup so spawn errors are never masked.
  }
}

async function launchWorkerStartInBackground(
  rawArgs: readonly string[],
  cwd: string
): Promise<{ pid: number; logPath: string }> {
  const args = stripBackgroundFlags(rawArgs)
  const script = process.argv[1]
  const logDir = join(tmpdir(), BACKGROUND_LOG_DIR_NAME)
  mkdirSync(logDir, { recursive: true })
  pruneBackgroundWorkerLogs(logDir)
  const logPath = join(logDir, `${randomUUID()}.log`)
  const logFd = openSync(logPath, 'a')
  const command = script ? process.execPath : 'orca'
  const commandArgs = script ? [...process.execArgv, script, ...args] : args
  const spec: ProcessSpec = {
    program: command,
    args: commandArgs,
    cwd,
    detached: true,
    stdio: ['ignore', logFd, logFd],
    env: {
      ...process.env,
      [WORKER_START_BACKGROUND_CHILD_ENV]: '1',
      ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {})
    }
  }
  let child
  try {
    child = spawnProcess(spec)
  } catch (error) {
    closeSync(logFd)
    cleanupLogFile(logPath)
    throw error
  }
  let pid: number
  try {
    pid = await new Promise<number>((resolve, reject) => {
      const onSpawn = (): void => {
        child.off('error', onError)
        resolve(child.pid ?? 0)
      }
      const onError = (error: Error): void => {
        child.off('spawn', onSpawn)
        reject(error)
      }
      child.once('spawn', onSpawn)
      child.once('error', onError)
    })
  } catch (error) {
    closeSync(logFd)
    cleanupLogFile(logPath)
    throw error
  }
  closeSync(logFd)
  child.unref()
  if (!pid) {
    cleanupLogFile(logPath)
    throw new RuntimeClientError(
      'runtime_unavailable',
      'Background worker failed to report a process id'
    )
  }
  return { pid, logPath }
}

async function validateBackgroundStart(ctx: Parameters<CommandHandler>[0]): Promise<void> {
  const { flags, client, cwd } = ctx
  await refuseAgentServerRoute('worker-start', ctx)
  const model = getOptionalStringFlag(flags, 'model')
  const effort = getOptionalStringFlag(flags, 'effort')
  if (model || effort) {
    const status = await client.call<RuntimeStatus>('status.get')
    if (
      !status.result.capabilities?.includes(
        ORCHESTRATION_WORKER_LAUNCH_PREFERENCES_RUNTIME_CAPABILITY
      )
    ) {
      throw new RuntimeClientError(
        'incompatible_runtime',
        'The connected Orca runtime does not support worker model or effort overrides.'
      )
    }
  }
  getPresentNonBlankStringFlag(flags, 'task')
  if (flags.get('spec-file') === '-') {
    throw new RuntimeClientError(
      'invalid_argument',
      '--background cannot read --spec-file - because stdin belongs to the caller.'
    )
  }
  await readTextOrFileFlag(flags, cwd, 'spec', false)
  getOptionalStringFlag(flags, 'task-title')
  getPresentNonBlankStringFlag(flags, 'deps')
  getPresentStringFlag(flags, 'parent')
  getOptionalStringFlag(flags, 'item')
  getOptionalStringFlag(flags, 'for')
  getPresentStringFlag(flags, 'on')
  getPresentStringFlag(flags, 'worktree')
  getOptionalStringFlag(flags, 'name')
  getPresentStringFlag(flags, 'repo')
  getPresentNonBlankStringFlag(flags, 'base-branch')
  getOptionalStringFlag(flags, 'display-name')
  getOptionalStringFlag(flags, 'comment')
  getOptionalStringFlag(flags, 'setup')
  getOptionalStringFlag(flags, 'agent')
  getPresentStringFlag(flags, 'terminal')
  getOptionalStringFlag(flags, 'retry-of')
  getOptionalPositiveIntegerValueFlag(flags, 'timeout-ms')
  getPresentNonBlankStringFlag(flags, 'run')
  await resolveCoordinatorTerminalHandle(flags, cwd, client)
}

export const ORCHESTRATION_WORKER_LAUNCH_HANDLER: Record<string, CommandHandler> = {
  'orchestration worker-start': async (ctx) => {
    const { flags, client, cwd, json } = ctx
    if (isBackgroundRequested(flags.get('background'))) {
      if (!ctx.rawArgs) {
        throw new RuntimeClientError(
          'invalid_argument',
          '--background requires the normal CLI invocation so the worker can be detached safely.'
        )
      }
      if (process.env[WORKER_START_BACKGROUND_CHILD_ENV] === '1') {
        throw new RuntimeClientError(
          'invalid_argument',
          'Nested --background worker starts are refused.'
        )
      }
      await validateBackgroundStart(ctx)
      const { pid, logPath } = await launchWorkerStartInBackground(ctx.rawArgs, cwd)
      const queued = {
        id: randomUUID(),
        ok: true as const,
        _meta: { runtimeId: 'local-cli' },
        result: {
          state: 'queued' as const,
          pid,
          logPath,
          message:
            'Worker accepted in background. Follow the linked item or dispatch for the result.'
        }
      }
      printResult(queued, json, (value) => `${value.message} (pid ${value.pid})`)
      return
    }
    // Read first, while the starting turn still runs, so a later turn this start wakes is told where
    // it came from.
    const wakeNote = await readWorkerStartWakeNote(client)
    await refuseAgentServerRoute('worker-start', ctx)
    const terminal = getPresentStringFlag(flags, 'terminal')
    const model = getOptionalStringFlag(flags, 'model')
    const effort = getOptionalStringFlag(flags, 'effort')
    if (model || effort) {
      const status = await client.call<RuntimeStatus>('status.get')
      if (
        !status.result.capabilities?.includes(
          ORCHESTRATION_WORKER_LAUNCH_PREFERENCES_RUNTIME_CAPABILITY
        )
      ) {
        throw new RuntimeClientError(
          'incompatible_runtime',
          'The connected Orca runtime does not support worker model or effort overrides. Update or restart Orca and try again.'
        )
      }
    }
    const task = getPresentNonBlankStringFlag(flags, 'task')
    const spec = await readTextOrFileFlag(flags, cwd, 'spec', false)
    const taskTitle = getOptionalStringFlag(flags, 'task-title')
    const deps = getPresentNonBlankStringFlag(flags, 'deps')
    // An empty --parent must fail: a dropped parent silently starts a root worker.
    const parent = getPresentStringFlag(flags, 'parent')
    const item = getOptionalStringFlag(flags, 'item')
    const forQuestion = getOptionalStringFlag(flags, 'for')
    const params = {
      task,
      ...(spec ? { spec } : {}),
      ...(taskTitle ? { taskTitle } : {}),
      ...(deps ? { deps } : {}),
      ...(parent ? { parent } : {}),
      // The host checks the caller is a bot's own chat and the item is open, then records it.
      ...(item ? { origin: `bot-item:${item}` } : {}),
      ...(forQuestion ? { forQuestion } : {}),
      // An empty --on/--worktree/--repo must fail: a dropped selector silently places the worker here.
      on: getPresentStringFlag(flags, 'on'),
      worktree: getPresentStringFlag(flags, 'worktree'),
      name: getOptionalStringFlag(flags, 'name'),
      repo: getPresentStringFlag(flags, 'repo'),
      baseBranch: getPresentNonBlankStringFlag(flags, 'base-branch'),
      displayName: getOptionalStringFlag(flags, 'display-name'),
      comment: getOptionalStringFlag(flags, 'comment'),
      setup: getOptionalStringFlag(flags, 'setup'),
      agent: getOptionalStringFlag(flags, 'agent'),
      model,
      effort,
      terminal,
      retryOf: getOptionalStringFlag(flags, 'retry-of'),
      timeoutMs: getOptionalPositiveIntegerValueFlag(flags, 'timeout-ms'),
      run: getPresentNonBlankStringFlag(flags, 'run'),
      from: await resolveCoordinatorTerminalHandle(flags, cwd, client),
      devMode: isDevCliInvocation()
    }
    // Once a start was sent, the note prints however it ends: started, recovered or thrown.
    const result = await callOrchestrationMutation<WorkerStartAgentReceipt>(
      client,
      flags,
      'orchestration.workerStart',
      params
    )
      .catch(async (error: unknown) => {
        if (!flags.has('retry-request')) {
          const recovered = await reconcileWorkerStartTimeout(client, error)
          if (recovered) {
            return recovered
          }
        }
        throw await explainOlderRuntimeRunRequired(client, error)
      })
      .finally(() => {
        if (wakeNote) {
          process.stderr.write(`${wakeNote}\n`)
        }
      })
    if (result.result.state !== 'ready') {
      process.exitCode = 1
    }
    const keepOpenState =
      (flags.has('keep-open') ||
        (result.result.keepOpenByDefault ?? startsInNewWorkspace(flags))) &&
      isLiveWorkerStart(result.result)
        ? await keepWorkerOpen(client, result.result.dispatchId)
        : undefined
    const renderedResult = {
      ...result,
      result: {
        ...withResolvedNextCommands(result.result),
        ...(keepOpenState === 'retained' ? { keptOpen: true as const } : {})
      }
    }
    if (flags.has('full')) {
      printResult(renderedResult, json, (value) =>
        withReceiptNext(
          `${formatWorkerStart(value)}${value.keptOpen ? '\nKept open after it finishes' : ''}`,
          value
        )
      )
    } else {
      printOrchestrationResult(renderedResult, json, WORKER_START_VIEW)
    }
    // Only an explicit --keep-open fails the start; a new workspace's default is best effort.
    if (flags.has('keep-open') && keepOpenState && keepOpenState !== 'retained') {
      const dispatchId = result.result.dispatchId
      // The worker runs either way, so the next step never starts it again.
      const verb =
        keepOpenState === 'already_released'
          ? 'worker-read'
          : keepOpenState.startsWith('release_') || keepOpenState === 'no_owned_resource'
            ? 'worker-show'
            : 'worker-keep-open'
      reportOrchestrationFailure({
        code: 'not_kept_open',
        message: `${dispatchId} started but was not kept open (${keepOpenState}). Run ${renderOrchestrationArgv(['orchestration', verb, '--dispatch', dispatchId])}.`
      })
    }
  }
}

// Hosts that predate keepOpenByDefault keep every new-workspace worker open, its chat.
function startsInNewWorkspace(flags: Map<string, string | boolean>): boolean {
  const worktree = getOptionalStringFlag(flags, 'worktree')
  return worktree === 'new-child' || worktree === 'new-top-level'
}

// Every host version serves workerRetain, so older servers keep the worker open too.
export async function keepWorkerOpen(client: RuntimeClient, dispatch: string): Promise<string> {
  try {
    const { result } = await client.call<WorkerReleaseReceipt>('orchestration.workerRetain', {
      dispatch
    })
    // A retained receipt without an owned terminal kept nothing open.
    return result.reason === 'no_owned_resource' ? result.reason : result.state
  } catch (error) {
    return error instanceof RuntimeClientError ? error.code : 'keep_open_failed'
  }
}
