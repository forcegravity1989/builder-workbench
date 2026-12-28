import { useSyncExternalStore } from 'react'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import {
  IDLE_REVIEW_JUMP_STATE,
  REVIEW_JUMP_ARRIVAL_HIGHLIGHT_MS,
  REVIEW_JUMP_LAUNCH_TIMEOUT_MS,
  REVIEW_JUMP_NAVIGATE_TIMEOUT_MS,
  REVIEW_JUMP_SLOW_THRESHOLD_MS,
  REVIEW_JUMP_VERY_SLOW_THRESHOLD_MS,
  advanceReviewJumpElapsed,
  beginReviewJump,
  clearReviewJumpState,
  matchesReviewJumpTarget,
  transitionReviewJumpToArrived,
  transitionReviewJumpToFailed,
  transitionReviewJumpToNavigating,
  type ReviewJumpKind,
  type ReviewJumpState,
  type ReviewJumpTarget
} from '../../../../shared/pr-review-jump-motion'

let state: ReviewJumpState = IDLE_REVIEW_JUMP_STATE
let retryHandler: (() => void) | null = null
const listeners = new Set<() => void>()

let slowTimer: number | null = null
let verySlowTimer: number | null = null
let stopTicking: (() => void) | null = null
let timeoutTimer: number | null = null
let arrivalTimer: number | null = null

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

function clearTimers(): void {
  if (slowTimer !== null) {
    window.clearTimeout(slowTimer)
    slowTimer = null
  }
  if (verySlowTimer !== null) {
    window.clearTimeout(verySlowTimer)
    verySlowTimer = null
  }
  if (stopTicking !== null) {
    stopTicking()
    stopTicking = null
  }
  if (timeoutTimer !== null) {
    window.clearTimeout(timeoutTimer)
    timeoutTimer = null
  }
  if (arrivalTimer !== null) {
    window.clearTimeout(arrivalTimer)
    arrivalTimer = null
  }
}

function setState(next: ReviewJumpState): void {
  if (next === state) {
    return
  }
  state = next
  emit()
}

function armWaitTimers(jumpId: number, phase: 'launching' | 'navigating'): void {
  clearTimers()
  const startedAt = state.startedAt ?? Date.now()
  const elapsed = Math.max(0, Date.now() - startedAt)

  const tick = (): void => {
    if (state.jumpId !== jumpId) {
      clearTimers()
      return
    }
    setState(advanceReviewJumpElapsed(state, Date.now()))
  }

  const slowRemaining = Math.max(0, REVIEW_JUMP_SLOW_THRESHOLD_MS - elapsed)
  if (slowRemaining > 0) {
    slowTimer = window.setTimeout(tick, slowRemaining)
  }

  const verySlowRemaining = Math.max(0, REVIEW_JUMP_VERY_SLOW_THRESHOLD_MS - elapsed)
  verySlowTimer = window.setTimeout(() => {
    tick()
    stopTicking = installWindowVisibilityInterval({ run: tick, intervalMs: 1_000 })
  }, verySlowRemaining)

  const onTimeout =
    phase === 'launching'
      ? (): void => {
          if (state.jumpId === jumpId && state.phase === 'launching') {
            clearTimers()
            setState(
              transitionReviewJumpToFailed(
                state,
                jumpId,
                '连接外部服务超时，未完成跳转，请检查网络或主机连接后重试'
              )
            )
          }
        }
      : (): void => {
          // Navigating fallback: if the target surface is already visible and doesn't emit a
          // distinct ready event within the budget, settle cleanly instead of hanging forever.
          if (state.jumpId === jumpId && state.phase === 'navigating') {
            markReviewJumpArrived(jumpId)
          }
        }
  timeoutTimer = window.setTimeout(
    onTimeout,
    phase === 'launching' ? REVIEW_JUMP_LAUNCH_TIMEOUT_MS : REVIEW_JUMP_NAVIGATE_TIMEOUT_MS
  )
}

export function getReviewJumpState(): ReviewJumpState {
  return state
}

export function subscribeReviewJumpState(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useReviewJumpState(): ReviewJumpState {
  return useSyncExternalStore(subscribeReviewJumpState, getReviewJumpState)
}

export function startReviewJump(target: ReviewJumpTarget, onRetry?: () => void): number | null {
  const next = beginReviewJump(state, target, Date.now())
  if (next === state) {
    return null
  }
  retryHandler = onRetry ?? null
  setState(next)
  armWaitTimers(next.jumpId, 'launching')
  return next.jumpId
}

export function markReviewJumpNavigating(jumpId: number): void {
  const next = transitionReviewJumpToNavigating(state, jumpId, Date.now())
  if (next === state) {
    return
  }
  setState(next)
  armWaitTimers(jumpId, 'navigating')
}

export function markReviewJumpArrived(jumpId?: number): void {
  const effectiveId = jumpId ?? state.jumpId
  const next = transitionReviewJumpToArrived(state, effectiveId)
  if (next === state) {
    return
  }
  clearTimers()
  setState(next)
  arrivalTimer = window.setTimeout(() => {
    if (state.jumpId === effectiveId && state.phase === 'arrived') {
      clearTimers()
      setState(clearReviewJumpState(state, effectiveId))
    }
  }, REVIEW_JUMP_ARRIVAL_HIGHLIGHT_MS)
}

export function failReviewJump(jumpId: number, error: string): void {
  const next = transitionReviewJumpToFailed(state, jumpId, error)
  if (next === state) {
    return
  }
  clearTimers()
  setState(next)
}

export function clearReviewJump(jumpId?: number): void {
  const next = clearReviewJumpState(state, jumpId)
  if (next === state) {
    return
  }
  clearTimers()
  retryHandler = null
  setState(next)
}

export function retryLastReviewJump(): void {
  const handler = retryHandler
  if (handler) {
    handler()
  }
}

export function notifyReviewJumpTargetReady(
  kind: ReviewJumpKind,
  matcher?: { prNumber?: number; documentKey?: string }
): void {
  if (matchesReviewJumpTarget(state, kind, matcher)) {
    markReviewJumpArrived(state.jumpId)
  }
}
