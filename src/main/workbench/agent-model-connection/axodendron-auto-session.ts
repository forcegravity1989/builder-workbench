import { setTimeout as scheduleTimeout } from 'node:timers'
import type { AxodendronAccountStatus } from '../../../shared/workbench/agent-model-connection'
import type { W3AccountStatus } from '../../../shared/w3-account'
import { W3_REFRESH_INTERVAL_MS } from '../../w3-account/w3-auto-session'
import type { W3Scheduler } from '../../w3-account/w3-account-deps'
import type { AxodendronLinkResult } from './axodendron-w3-login'

export type AxodendronBackgroundMode = 'startup' | 'renewal'

type Dependencies = {
  profileId(): string
  isSuppressed(profileId: string): boolean
  setSuppressed(profileId: string, suppressed: boolean): void
  readW3(): Promise<W3AccountStatus>
  readAxodendron(reportUnavailable: boolean): Promise<AxodendronAccountStatus>
  bridge(
    partition: string,
    mode: AxodendronBackgroundMode,
    signal: AbortSignal,
    onStart: () => void
  ): Promise<AxodendronLinkResult>
  startupProgress(pending: boolean): void
  reportRollbackFailure(): void
  scheduler?: W3Scheduler
}

type NativeTimer = { timeout: ReturnType<typeof scheduleTimeout> }

function isNativeTimer(handle: unknown): handle is NativeTimer {
  return typeof handle === 'object' && handle !== null && 'timeout' in handle
}

const nativeScheduler: W3Scheduler = {
  setTimer: (run, ms) => ({ timeout: scheduleTimeout(run, ms).unref() }),
  clearTimer: (handle) => {
    if (isNativeTimer(handle)) {
      clearTimeout(handle.timeout)
    }
  }
}
const unavailable: AxodendronAccountStatus = { kind: 'unavailable' }

export function createAxodendronAutoSession(deps: Dependencies) {
  const scheduler = deps.scheduler ?? nativeScheduler
  let startupAttempted = false
  let stopped = false
  let userAction = false
  let timer: unknown
  let confirmedProfile: string | undefined
  let inflight:
    | {
        mode: AxodendronBackgroundMode
        abort: AbortController
        done: Promise<void>
      }
    | undefined

  function canRun(profileId: string): boolean {
    return !stopped && deps.profileId() === profileId && !deps.isSuppressed(profileId)
  }

  function stopTimer(): void {
    if (timer !== undefined) {
      scheduler.clearTimer(timer)
      timer = undefined
    }
  }

  function arm(profileId: string): void {
    if (timer !== undefined || !canRun(profileId)) {
      return
    }
    timer = scheduler.setTimer(() => {
      timer = undefined
      if (canRun(profileId)) {
        arm(profileId)
        if (!userAction && !inflight) {
          void run(profileId, 'renewal')
        }
      }
    }, W3_REFRESH_INTERVAL_MS)
  }

  function confirm(): void {
    const profileId = deps.profileId()
    if (confirmedProfile !== profileId) {
      stopTimer()
      confirmedProfile = profileId
    }
    arm(profileId)
  }

  function run(profileId: string, mode: AxodendronBackgroundMode): Promise<void> {
    const abort = new AbortController()
    const current = () => !abort.signal.aborted && canRun(profileId)
    let progress = false
    const done = Promise.resolve()
      .then(async () => {
        if (!current()) {
          return
        }
        const w3 = await deps.readW3()
        if (!current() || w3.state !== 'signed-in') {
          return
        }
        if (mode === 'startup') {
          startupAttempted = true
          const axodendron = await deps.readAxodendron(true)
          if (!current() || axodendron.kind !== 'signed-out') {
            return
          }
        }
        const result = await deps.bridge(w3.sessionPartition, mode, abort.signal, () => {
          if (mode === 'startup' && current()) {
            progress = true
            deps.startupProgress(true)
          }
        })
        if (result === 'rollback-failed') {
          if (!stopped && deps.profileId() === profileId) {
            stopTimer()
            confirmedProfile = undefined
            deps.reportRollbackFailure()
          }
          return
        }
        if (current() && result !== 'signed-in') {
          await deps.readAxodendron(true)
        }
      })
      .finally(() => {
        inflight = undefined
        if (progress) {
          deps.startupProgress(false)
        }
      })
      .catch(() => {
        // Keep a transient account or profile read failure from stopping later renewal.
      })
    inflight = { mode, abort, done }
    return done
  }

  function startOnce(): Promise<void> | undefined {
    if (startupAttempted || userAction || inflight || stopped) {
      return undefined
    }
    const profileId = deps.profileId()
    if (!canRun(profileId)) {
      return undefined
    }
    return run(profileId, 'startup')
  }

  async function withUserAction<T>(busy: T, action: (profileId: string) => Promise<T>): Promise<T> {
    if (userAction || stopped) {
      return busy
    }
    const profileId = deps.profileId()
    userAction = true
    try {
      const active = inflight
      active?.abort.abort()
      await active?.done
      return !stopped && deps.profileId() === profileId ? await action(profileId) : busy
    } finally {
      userAction = false
    }
  }

  function resume(profileId: string): void {
    deps.setSuppressed(profileId, false)
    startupAttempted = true
  }

  function signOut(
    action: () => Promise<AxodendronAccountStatus>
  ): Promise<AxodendronAccountStatus> {
    return withUserAction(unavailable, async (profileId) => {
      const wasSuppressed = deps.isSuppressed(profileId)
      deps.setSuppressed(profileId, true)
      let signedOut = false
      try {
        const result = await action()
        signedOut = result.kind === 'signed-out'
        if (signedOut && confirmedProfile === profileId) {
          stopTimer()
          confirmedProfile = undefined
        }
        return result
      } finally {
        if (!signedOut) {
          deps.setSuppressed(profileId, wasSuppressed)
          if (confirmedProfile === profileId) {
            arm(profileId)
          }
        }
      }
    })
  }

  return {
    startOnce,
    confirm,
    withUserAction,
    resume,
    signOut,
    cancelStartup: () => {
      if (inflight?.mode === 'startup') {
        inflight.abort.abort()
      }
    },
    dispose: () => {
      stopped = true
      stopTimer()
      inflight?.abort.abort()
    }
  }
}
