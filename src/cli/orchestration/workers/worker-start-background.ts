import { spawnProcess } from '@orca/process-host'
import { randomUUID } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readdirSync, rmSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { isBunCompiledExecutable } from '../../../shared/runtime/bun-compiled-executable'
import { loadWindowsSecurity } from '../../../shared/secure-storage/windows-security-addon'
import type { HandlerContext } from '../../dispatch/dispatch'
import { RuntimeClientError } from '../../runtime/connection/types'
import { getDefaultUserDataPath } from '../../runtime/profile/metadata'

export const WORKER_START_BACKGROUND_CHILD_ENV = 'ORCA_WORKER_START_BACKGROUND_CHILD'
const LOG_MAX_AGE_MS = 24 * 60 * 60 * 1000
const LOG_MAX_FILES = 100
const WORKER_LOG_NAME = /^worker-start-[\da-f-]{36}\.log$/

function removeLog(path: string): void {
  try {
    rmSync(path, { force: true })
  } catch {
    // A concurrent launch or an open Windows handle must not block a new start.
  }
}

function pruneLogs(logDir: string): void {
  const logs: { path: string; mtimeMs: number }[] = []
  for (const entry of readdirSync(logDir, { withFileTypes: true })) {
    if (!entry.isFile() || !WORKER_LOG_NAME.test(entry.name)) {
      continue
    }
    const path = resolve(logDir, entry.name)
    const stats = statSync(path, { throwIfNoEntry: false })
    if (stats) {
      logs.push({ path, mtimeMs: stats.mtimeMs })
    }
  }
  logs.sort((a, b) => b.mtimeMs - a.mtimeMs)
  const cutoff = Date.now() - LOG_MAX_AGE_MS
  // Reserve one slot for the log this start is about to create.
  logs.forEach(({ path, mtimeMs }, index) => {
    if (mtimeMs < cutoff || index >= LOG_MAX_FILES - 1) {
      removeLog(path)
    }
  })
}

function isolateWindowsOutput(): void {
  if (process.platform !== 'win32') {
    return
  }
  // Redirecting stdio alone does not stop libuv inheriting the caller's original pipes.
  const security = loadWindowsSecurity()
  if ('error' in security || !security.addon.hasNativeExport('clearStdHandleInheritance')) {
    throw new Error('Windows handle isolation is unavailable. Update Orca or omit --background.')
  }
  const failures = security.addon.clearStdHandleInheritance()
  // Console pseudo-handles are not inheritable pipes; SetHandleInformation may reject them.
  if (
    failures.some(
      ({ stream }) =>
        (stream === 'stdout' && !process.stdout.isTTY) ||
        (stream === 'stderr' && !process.stderr.isTTY)
    )
  ) {
    throw new Error('Could not isolate Windows output handles. Retry without --background.')
  }
}

export async function launchBackgroundWorkerStart({ rawArgs, flags }: HandlerContext) {
  const script = process.argv[1]
  const standalone = isBunCompiledExecutable()
  if (!rawArgs || (!script && !standalone)) {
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
  if (flags.get('spec-file') === '-') {
    throw new RuntimeClientError(
      'invalid_argument',
      '--background cannot read --spec-file - because stdin belongs to the caller.'
    )
  }

  // Separately passed CLI values cannot start with `--`; such values use `--flag=value`.
  const args = rawArgs.filter((arg) => arg !== '--background' && !arg.startsWith('--background='))
  const logDir = resolve(getDefaultUserDataPath(), 'background-worker-starts')
  mkdirSync(logDir, { recursive: true, mode: 0o700 })
  pruneLogs(logDir)
  const id = randomUUID()
  const logPath = resolve(logDir, `worker-start-${id}.log`)
  const logFd = openSync(logPath, 'ax', 0o600)
  let pid: number
  try {
    try {
      isolateWindowsOutput()
      // The child runs normal CLI validation and host routing. The parent waits only for OS spawn.
      const child = spawnProcess({
        program: process.execPath,
        args: standalone ? args : [...process.execArgv, script, ...args],
        detached: true,
        stdio: ['ignore', logFd, logFd],
        env: {
          ...process.env,
          [WORKER_START_BACKGROUND_CHILD_ENV]: '1',
          ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {})
        }
      })
      pid = await new Promise<number>((resolvePid, reject) => {
        const onSpawn = (): void => {
          child.off('error', onError)
          if (child.pid) {
            resolvePid(child.pid)
          } else {
            reject(new Error('The child reported no process ID.'))
          }
        }
        const onError = (error: Error): void => {
          child.off('spawn', onSpawn)
          reject(error)
        }
        child.once('spawn', onSpawn)
        child.once('error', onError)
      })
      child.unref()
    } finally {
      closeSync(logFd)
    }
  } catch (error) {
    removeLog(logPath)
    const reason = error instanceof Error ? error.message : String(error)
    throw new RuntimeClientError(
      'runtime_unavailable',
      `Could not launch background worker: ${reason}`
    )
  }

  return {
    id,
    ok: true as const,
    _meta: { runtimeId: 'local-cli' },
    result: {
      state: 'queued' as const,
      pid,
      logPath,
      message: 'Worker start queued. The worker is not ready yet.'
    }
  }
}
