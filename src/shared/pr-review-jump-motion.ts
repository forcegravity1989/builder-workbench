export type ReviewJumpKind = 'github' | 'codehub' | 'prototype'

export type ReviewJumpPhase = 'idle' | 'launching' | 'navigating' | 'arrived' | 'failed'

export type ReviewJumpWaitPhase = 'fast' | 'slow' | 'very-slow'

export type ReviewJumpTarget = {
  /** Stable key matching the notification item (e.g. repo#123 or prototype note id). */
  itemKey: string
  kind: ReviewJumpKind
  /** Human-readable short target label, e.g. "PR #1188", "MR #45", or prototype title. */
  label: string
  /** Optional numeric PR/MR id for target-surface arrival matching. */
  prNumber?: number
  /** Optional document/file hint for prototype arrival matching. */
  documentKey?: string
}

export type ReviewJumpState = {
  phase: ReviewJumpPhase
  jumpId: number
  target: ReviewJumpTarget | null
  startedAt: number | null
  elapsedMs: number
  error: string | null
}

export type ReviewJumpBanner = {
  phase: Exclude<ReviewJumpPhase, 'idle'>
  waitPhase: ReviewJumpWaitPhase
  tone: 'neutral' | 'warm' | 'success' | 'danger'
  message: string
  detail: string | null
  elapsedSeconds: number
}

export const REVIEW_JUMP_SLOW_THRESHOLD_MS = 2_000
export const REVIEW_JUMP_VERY_SLOW_THRESHOLD_MS = 6_000
export const REVIEW_JUMP_LAUNCH_TIMEOUT_MS = 30_000
export const REVIEW_JUMP_NAVIGATE_TIMEOUT_MS = 18_000
export const REVIEW_JUMP_ARRIVAL_HIGHLIGHT_MS = 1_500

export const IDLE_REVIEW_JUMP_STATE: ReviewJumpState = {
  phase: 'idle',
  jumpId: 0,
  target: null,
  startedAt: null,
  elapsedMs: 0,
  error: null
}

export function reviewJumpProviderName(kind: ReviewJumpKind): string {
  switch (kind) {
    case 'github':
      return 'GitHub'
    case 'codehub':
      return 'CodeHub'
    case 'prototype':
      return '原型预览'
  }
}

export function classifyReviewJumpWaitPhase(elapsedMs: number): ReviewJumpWaitPhase {
  if (elapsedMs >= REVIEW_JUMP_VERY_SLOW_THRESHOLD_MS) {
    return 'very-slow'
  }
  if (elapsedMs >= REVIEW_JUMP_SLOW_THRESHOLD_MS) {
    return 'slow'
  }
  return 'fast'
}

/** Prevents accidental double-clicks on the same notification while it is already launching. */
export function canStartReviewJump(state: ReviewJumpState, itemKey: string): boolean {
  if (state.phase === 'launching' && state.target?.itemKey === itemKey) {
    return false
  }
  return true
}

export function beginReviewJump(
  state: ReviewJumpState,
  target: ReviewJumpTarget,
  now: number
): ReviewJumpState {
  if (!canStartReviewJump(state, target.itemKey)) {
    return state
  }
  return {
    phase: 'launching',
    jumpId: state.jumpId + 1,
    target,
    startedAt: now,
    elapsedMs: 0,
    error: null
  }
}

export function advanceReviewJumpElapsed(state: ReviewJumpState, now: number): ReviewJumpState {
  if ((state.phase !== 'launching' && state.phase !== 'navigating') || state.startedAt === null) {
    return state
  }
  const elapsedMs = Math.max(0, Math.floor(now - state.startedAt))
  if (elapsedMs === state.elapsedMs) {
    return state
  }
  return { ...state, elapsedMs }
}

export function transitionReviewJumpToNavigating(
  state: ReviewJumpState,
  jumpId: number,
  now: number
): ReviewJumpState {
  if (state.jumpId !== jumpId || state.phase !== 'launching') {
    return state
  }
  const elapsedMs = state.startedAt === null ? 0 : Math.max(0, Math.floor(now - state.startedAt))
  return {
    ...state,
    phase: 'navigating',
    elapsedMs,
    error: null
  }
}

export function transitionReviewJumpToArrived(
  state: ReviewJumpState,
  jumpId: number
): ReviewJumpState {
  if (state.jumpId !== jumpId || (state.phase !== 'launching' && state.phase !== 'navigating')) {
    return state
  }
  return {
    ...state,
    phase: 'arrived',
    error: null
  }
}

export function transitionReviewJumpToFailed(
  state: ReviewJumpState,
  jumpId: number,
  error: string
): ReviewJumpState {
  if (state.jumpId !== jumpId) {
    return state
  }
  const trimmed = error.trim() || '打开评审失败，请稍后重试'
  return {
    ...state,
    phase: 'failed',
    error: trimmed
  }
}

export function clearReviewJumpState(state: ReviewJumpState, jumpId?: number): ReviewJumpState {
  if (jumpId !== undefined && state.jumpId !== jumpId) {
    return state
  }
  if (state.phase === 'idle') {
    return state
  }
  return {
    ...IDLE_REVIEW_JUMP_STATE,
    jumpId: state.jumpId
  }
}

export function matchesReviewJumpTarget(
  state: ReviewJumpState,
  kind: ReviewJumpKind,
  matcher?: { prNumber?: number; documentKey?: string }
): boolean {
  if (state.phase !== 'navigating' || !state.target || state.target.kind !== kind) {
    return false
  }
  if (kind === 'github' || kind === 'codehub') {
    if (matcher?.prNumber !== undefined && state.target.prNumber !== undefined) {
      return state.target.prNumber === matcher.prNumber
    }
    return true
  }
  if (matcher?.documentKey && state.target.documentKey) {
    const normalizedActual = matcher.documentKey.replaceAll('\\', '/').toLowerCase()
    const normalizedExpected = state.target.documentKey.replaceAll('\\', '/').toLowerCase()
    const base = normalizedExpected.split('/').pop() ?? normalizedExpected
    return normalizedActual.includes(normalizedExpected) || normalizedActual.includes(base)
  }
  return true
}

export function resolveReviewJumpBanner(state: ReviewJumpState): ReviewJumpBanner | null {
  if (state.phase === 'idle' || !state.target) {
    return null
  }
  const provider = reviewJumpProviderName(state.target.kind)
  const label = state.target.label
  const safeElapsed = Math.max(0, Math.floor(state.elapsedMs))
  const waitPhase = classifyReviewJumpWaitPhase(safeElapsed)
  const elapsedSeconds = Math.max(1, Math.floor(safeElapsed / 1_000))

  if (state.phase === 'arrived') {
    return {
      phase: 'arrived',
      waitPhase: 'fast',
      tone: 'success',
      message: `已跳转到 ${label}`,
      detail: null,
      elapsedSeconds
    }
  }

  if (state.phase === 'failed') {
    return {
      phase: 'failed',
      waitPhase: 'fast',
      tone: 'danger',
      message: `无法打开 ${label}`,
      detail: state.error,
      elapsedSeconds
    }
  }

  const tone: 'neutral' | 'warm' = waitPhase === 'fast' ? 'neutral' : 'warm'

  if (state.phase === 'launching') {
    if (waitPhase === 'fast') {
      return {
        phase: 'launching',
        waitPhase,
        tone,
        message:
          state.target.kind === 'prototype'
            ? `正在打开 ${label}…`
            : `正在打开 ${label}，连接 ${provider}…`,
        detail: null,
        elapsedSeconds
      }
    }
    if (waitPhase === 'slow') {
      return {
        phase: 'launching',
        waitPhase,
        tone,
        message: `${provider} 响应较慢，仍在获取 ${label}…`,
        detail: '外部服务加载中，应用未卡顿',
        elapsedSeconds
      }
    }
    return {
      phase: 'launching',
      waitPhase,
      tone,
      message: `仍在等待 ${provider} 返回 ${label}（已等待 ${elapsedSeconds}s）…`,
      detail: '外部网络偏慢，可继续其他操作或稍后重试',
      elapsedSeconds
    }
  }

  // phase === 'navigating'
  if (waitPhase === 'fast') {
    return {
      phase: 'navigating',
      waitPhase,
      tone,
      message:
        state.target.kind === 'prototype'
          ? `正在加载原型页面 ${label}…`
          : `已切换至主视图，正在加载 ${provider} ${label} 详情…`,
      detail: null,
      elapsedSeconds
    }
  }
  if (waitPhase === 'slow') {
    return {
      phase: 'navigating',
      waitPhase,
      tone,
      message: `${provider} 加载 ${label} 较慢，请稍候…`,
      detail: '正在拉取详情与检视数据，非应用无响应',
      elapsedSeconds
    }
  }
  return {
    phase: 'navigating',
    waitPhase,
    tone,
    message: `仍在加载 ${provider} ${label}（已等待 ${elapsedSeconds}s）…`,
    detail: '外部页面响应偏慢，可继续其他操作',
    elapsedSeconds
  }
}

export function resolveReviewItemInlineStatus(
  state: ReviewJumpState,
  itemKey: string
): {
  active: boolean
  phase: 'launching' | 'navigating' | 'arrived' | 'failed' | null
  label: string | null
  error: string | null
  tone: 'neutral' | 'warm' | 'success' | 'danger'
} {
  if (!state.target || state.target.itemKey !== itemKey || state.phase === 'idle') {
    return { active: false, phase: null, label: null, error: null, tone: 'neutral' }
  }
  const waitPhase = classifyReviewJumpWaitPhase(state.elapsedMs)
  const provider = reviewJumpProviderName(state.target.kind)
  const elapsedSeconds = Math.max(1, Math.floor(state.elapsedMs / 1_000))

  if (state.phase === 'launching') {
    const label =
      waitPhase === 'fast'
        ? `正在打开 ${state.target.label}…`
        : waitPhase === 'slow'
          ? `${provider} 响应较慢，仍在打开…`
          : `等待 ${provider} 返回（${elapsedSeconds}s）…`
    return {
      active: true,
      phase: 'launching',
      label,
      error: null,
      tone: waitPhase === 'fast' ? 'neutral' : 'warm'
    }
  }
  if (state.phase === 'navigating') {
    return {
      active: true,
      phase: 'navigating',
      label: `正在加载 ${state.target.label}…`,
      error: null,
      tone: waitPhase === 'fast' ? 'neutral' : 'warm'
    }
  }
  if (state.phase === 'arrived') {
    return {
      active: false,
      phase: 'arrived',
      label: `已打开 ${state.target.label}`,
      error: null,
      tone: 'success'
    }
  }
  return {
    active: false,
    phase: 'failed',
    label: '打开失败，点击重试',
    error: state.error,
    tone: 'danger'
  }
}
