import type { PRComment } from '../../../../shared/github/comments/comment-types'
import {
  reviewRepositoryKey,
  type ReviewIncomingRequest,
  type ReviewPeerDelivery,
  type ReviewPeerTarget,
  type ReviewRepoIdentity,
  type ReviewRequestPayload
} from '../../../../shared/workbench/pr-review-request'

export type ReviewPrState = 'open' | 'closed' | 'merged' | 'draft'
export type ReviewCheckState = 'success' | 'failure' | 'pending' | 'neutral'
export type ReviewReadback = {
  openCommentCount: number | null
  merged: boolean | null
  prState: ReviewPrState | null
  checksState: ReviewCheckState | null
  checkedAt: string
}
type ReadbackState = { readback: ReviewReadback | null; readbackError: string | null }
export type ReviewIncomingNote = ReviewIncomingRequest & ReadbackState & { id: string }
export type ReviewOutgoingNote = ReviewRequestPayload &
  ReadbackState & {
    id: string
    deliveries: ReviewPeerDelivery[]
  }
export type ReviewNotificationsState = {
  incoming: ReviewIncomingNote[]
  outgoing: ReviewOutgoingNote[]
  pending: { request: ReviewRequestPayload; targets: ReviewPeerTarget[] }[]
}
export const EMPTY_REVIEW_NOTIFICATIONS: ReviewNotificationsState = {
  incoming: [],
  outgoing: [],
  pending: []
}

export function reviewNoteId(repo: ReviewRepoIdentity, prNumber: number): string {
  return `${reviewRepositoryKey(repo)}#${prNumber}`
}
export function reviewReadbackKey(note: ReviewIncomingNote | ReviewOutgoingNote): string {
  return `${note.id}:${note.cycleId}:${note.round}:${note.sentAt}`
}
export function applyIncomingRequest(
  state: ReviewNotificationsState,
  request: ReviewIncomingRequest
): ReviewNotificationsState {
  const id = reviewNoteId(request.repo, request.prNumber)
  const existing = state.incoming.find((note) => note.id === id)
  if (existing?.cycleId === request.cycleId && existing.round >= request.round) {
    return state
  }
  const next = { ...request, id, readback: null, readbackError: null }
  return {
    ...state,
    incoming: [next, ...state.incoming.filter((note) => note.id !== id)].sort((a, b) =>
      b.receivedAt.localeCompare(a.receivedAt)
    )
  }
}
export function recordSentReview(
  state: ReviewNotificationsState,
  request: ReviewRequestPayload,
  deliveries: ReviewPeerDelivery[]
): ReviewNotificationsState {
  if (!deliveries.some((delivery) => delivery.ok)) {
    return state
  }
  const id = reviewNoteId(request.repo, request.prNumber)
  const next = {
    ...request,
    id,
    deliveries,
    readback: null,
    readbackError: null
  }
  return {
    ...state,
    outgoing: [next, ...state.outgoing.filter((note) => note.id !== id)],
    pending: state.pending.filter(
      (attempt) => reviewNoteId(attempt.request.repo, attempt.request.prNumber) !== id
    )
  }
}
export function reconcileIncomingRequests(
  state: ReviewNotificationsState,
  requests: readonly ReviewIncomingRequest[]
): ReviewNotificationsState {
  // The runtime inbox is the only durable copy of incoming notes. A note removed
  // there (dismissal, auto-cleanup, another window) must also leave this state.
  const present = new Set(requests.map((request) => reviewNoteId(request.repo, request.prNumber)))
  let next = state
  const incoming = state.incoming.filter((note) => present.has(note.id))
  if (incoming.length !== state.incoming.length) {
    next = { ...state, incoming }
  }
  for (const request of requests) {
    next = applyIncomingRequest(next, request)
  }
  return next
}

export function removeIncomingNote(
  state: ReviewNotificationsState,
  id: string
): ReviewNotificationsState {
  const incoming = state.incoming.filter((note) => note.id !== id)
  return incoming.length === state.incoming.length ? state : { ...state, incoming }
}

export function isIncomingReviewCompleted(readback: ReviewReadback | null): boolean {
  return (
    readback?.merged === true || readback?.prState === 'merged' || readback?.prState === 'closed'
  )
}

export function deleteOutgoingNote(
  state: ReviewNotificationsState,
  id: string
): ReviewNotificationsState {
  return {
    ...state,
    outgoing: state.outgoing.filter((note) => note.id !== id),
    pending: state.pending.filter(
      (attempt) => reviewNoteId(attempt.request.repo, attempt.request.prNumber) !== id
    )
  }
}

export function applyReviewReadback(
  state: ReviewNotificationsState,
  direction: 'incoming' | 'outgoing',
  key: string,
  readback: ReviewReadback | null,
  error: string | null
): ReviewNotificationsState {
  // A completion belongs to the captured cycle/round, never to a replacement sharing its PR number.
  const apply = <T extends ReviewIncomingNote | ReviewOutgoingNote>(notes: T[]): T[] =>
    notes.map((note) =>
      reviewReadbackKey(note) === key
        ? { ...note, readback: readback ?? note.readback, readbackError: error }
        : note
    )
  return direction === 'incoming'
    ? { ...state, incoming: apply(state.incoming) }
    : { ...state, outgoing: apply(state.outgoing) }
}

export function deriveOutgoingStatus(note: ReviewOutgoingNote) {
  return {
    merged: note.readback?.merged ?? null,
    openCommentCount: note.readback?.openCommentCount ?? null,
    prState: note.readback?.prState ?? null,
    checksState: note.readback?.checksState ?? null,
    checkedAt: note.readback?.checkedAt ?? null,
    error: note.readbackError,
    canReRequest:
      !note.readbackError &&
      note.readback?.merged === false &&
      (note.readback.prState === 'open' || note.readback.prState === 'draft') &&
      (note.readback.openCommentCount ?? 0) > 0
  }
}

// The caller must request complete review threads; conversation comments cannot prove thread completeness.
export function countUnresolvedReviewCommentsSince(
  comments: readonly PRComment[],
  sinceIso: string
): number | null {
  const since = Date.parse(sinceIso)
  if (!Number.isFinite(since)) {
    return null
  }
  const threads = new Map<string, { createdAt: number; resolved: boolean }>()
  for (const comment of comments) {
    if (!comment.threadId) {
      continue
    }
    const createdAt = Date.parse(comment.createdAt)
    if (!Number.isFinite(createdAt) || typeof comment.isResolved !== 'boolean') {
      return null
    }
    const previous = threads.get(comment.threadId)
    threads.set(comment.threadId, {
      createdAt: Math.min(createdAt, previous?.createdAt ?? Infinity),
      resolved: comment.isResolved
    })
  }
  return [...threads.values()].filter((thread) => thread.createdAt > since && !thread.resolved)
    .length
}

export function reviewNotificationCount(state: ReviewNotificationsState): number {
  return state.incoming.length + state.outgoing.length
}

const RATE_LIMIT_RE = /rate\s*limit|too\s+many\s+requests|\b429\b|abuse\s+detection|限流/i
const AUTH_RE =
  /\b401\b|\b403\b|bad\s+credentials|not\s+logged\s+in|gh\s+auth|unauthorized|authentication|saml|sso|未登录|认证|授权|无权/i
const NETWORK_RE =
  /timed?\s*out|etimedout|econnreset|econnrefused|enotfound|eai_again|fetch\s+failed|could\s+not\s+resolve\s+host|network|socket\s+hang\s+up|超时|网络/i
const NOT_FOUND_OR_RENAMED_RE =
  /\b404\b|not\s+found|could\s+not\s+resolve\s+to\s+a\s+(?:pullrequest|repository)|GitHub\s+未返回通知指定的\s*PR|Couldn't\s+load\b/i
const HOST_OFFLINE_RE = /主机未连接|主机授权|配对已变更|disconnected|offline/i
const DIRECT_CHINESE_REASON_RE =
  /暂时无法访问|检视线程|无法确认|MR\s*状态|无法识别|无法解析|已重命名|仓库路径|未接入工作台|存档无法读取/

/**
 * Produces a concise user-facing error summary that directly names the real
 * failure cause (rate limit, auth, network, repo rename, etc.) instead of
 * hiding it behind a generic placeholder.
 */
export function summarizeReviewReadbackError(error: string): string {
  const firstLine =
    error
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? ''
  const cleaned = firstLine.replace(/^(?:Error|gh):\s*/i, '').trim()
  if (!cleaned) {
    return '读取评审结果失败'
  }
  if (RATE_LIMIT_RE.test(error)) {
    return /github/i.test(error) ? 'GitHub 接口已限流，请稍后重试' : '接口已限流，请稍后重试'
  }
  if (HOST_OFFLINE_RE.test(error)) {
    return '关联主机未连接或授权已变更'
  }
  if (AUTH_RE.test(error)) {
    return '认证或权限已失效，请检查登录状态'
  }
  if (NETWORK_RE.test(error)) {
    return '网络连接失败或请求超时'
  }
  if (DIRECT_CHINESE_REASON_RE.test(cleaned)) {
    return cleaned.length > 36 ? `${cleaned.slice(0, 35)}…` : cleaned
  }
  if (NOT_FOUND_OR_RENAMED_RE.test(error)) {
    return '未找到对应 PR 或仓库已改名'
  }
  return cleaned.length > 36 ? `读取失败：${cleaned.slice(0, 32)}…` : `读取失败：${cleaned}`
}
