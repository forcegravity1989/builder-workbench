import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { GitHubPRMergeMethod } from '../../../../shared/github/pull-requests/pull-request-types'
import type { ReviewVerdictEvent } from '../../../../shared/workbench/cycle-pr-review'
import type {
  AcceptanceMaterialDiff,
  PlanningMaterialDiff
} from '../../../../shared/workbench/cycle-material-diff'
import type { PlanningMaterial } from '../../../../shared/workbench/version-material'
import type { CyclePrReviewSession } from '../cycle-view-state'
import { notifyReviewJumpTargetReady } from '../pr-review-notifications/jump-store'
import {
  refreshAllIncomingReviews,
  refreshAllOutgoingReviews
} from '../pr-review-notifications/store'
import { openRawGitHubPrInTaskPage } from '../pr-review-notifications/review-target'
import { openRawCodeHubMrInTaskPage } from '../pr-review-notifications/codehub-review'
import {
  executeCyclePrMerge,
  initialMetaFromSession,
  loadCyclePrReview,
  postCyclePrComment,
  postCyclePrVerdict,
  type CyclePrCommentItem,
  type CyclePrMeta
} from './cycle-pr-review-port'

export type { CyclePrCommentItem, CyclePrMeta }

export type CyclePrReviewState = {
  loading: boolean
  refreshing: boolean
  error: string | null
  meta: CyclePrMeta
  diff: PlanningMaterialDiff | AcceptanceMaterialDiff | null
  companionPlan: PlanningMaterial | null
  comments: CyclePrCommentItem[]
  busyAction: 'comment' | 'approve' | 'request_changes' | 'merge' | null
}

export function useCyclePrReviewState(session: CyclePrReviewSession) {
  const [state, setState] = useState<CyclePrReviewState>(() => ({
    loading: true,
    refreshing: false,
    error: null,
    meta: initialMetaFromSession(session),
    diff: null,
    companionPlan: null,
    comments: [],
    busyAction: null
  }))

  useEffect(() => {
    notifyReviewJumpTargetReady(session.provider, { prNumber: session.prNumber })
  }, [session.provider, session.prNumber])

  const load = useCallback(
    async (isRefresh = false) => {
      setState((prev) => ({
        ...prev,
        loading: !isRefresh && !prev.diff,
        refreshing: isRefresh,
        error: null
      }))
      try {
        const loaded = await loadCyclePrReview(session, isRefresh)
        setState((prev) => ({
          ...prev,
          loading: false,
          refreshing: false,
          error: null,
          ...loaded
        }))
      } catch (reason) {
        setState((prev) => ({
          ...prev,
          loading: false,
          refreshing: false,
          error: reason instanceof Error ? reason.message : String(reason)
        }))
      }
    },
    [session]
  )

  useEffect(() => {
    void load(false)
  }, [load])

  const syncReviewNotifications = useCallback(() => {
    void Promise.all([
      refreshAllIncomingReviews({ force: true }),
      refreshAllOutgoingReviews({ force: true })
    ])
  }, [])

  const addComment = useCallback(
    async (body: string): Promise<boolean> => {
      const trimmed = body.trim()
      if (!trimmed) {
        toast.error('请先填写评论内容')
        return false
      }
      setState((prev) => ({ ...prev, busyAction: 'comment' }))
      try {
        await postCyclePrComment(session, trimmed)
        toast.success('已发表评论')
        syncReviewNotifications()
        await load(true)
        return true
      } catch (reason) {
        toast.error(reason instanceof Error ? reason.message : String(reason))
        return false
      } finally {
        setState((prev) => ({ ...prev, busyAction: null }))
      }
    },
    [session, load, syncReviewNotifications]
  )

  const submitVerdict = useCallback(
    async (event: ReviewVerdictEvent, body: string): Promise<boolean> => {
      if (session.provider !== 'github') {
        return addComment(body)
      }
      if (event === 'REQUEST_CHANGES' && !body.trim()) {
        toast.error('请求修改需要填写评审意见')
        return false
      }
      setState((prev) => ({
        ...prev,
        busyAction: event === 'APPROVE' ? 'approve' : 'request_changes'
      }))
      try {
        await postCyclePrVerdict(session, event, body)
        toast.success(event === 'APPROVE' ? '已批准该 PR' : '已提交修改请求')
        syncReviewNotifications()
        await load(true)
        return true
      } catch (reason) {
        toast.error(reason instanceof Error ? reason.message : String(reason))
        return false
      } finally {
        setState((prev) => ({ ...prev, busyAction: null }))
      }
    },
    [session, addComment, load, syncReviewNotifications]
  )

  const mergePr = useCallback(
    async (method?: GitHubPRMergeMethod): Promise<boolean> => {
      setState((prev) => ({ ...prev, busyAction: 'merge' }))
      try {
        await executeCyclePrMerge(
          session,
          method ?? state.meta.defaultMergeMethod,
          state.meta.headSha
        )
        toast.success('已合入')
        syncReviewNotifications()
        await load(true)
        return true
      } catch (reason) {
        toast.error(reason instanceof Error ? reason.message : String(reason))
        return false
      } finally {
        setState((prev) => ({ ...prev, busyAction: null }))
      }
    },
    [session, state.meta.defaultMergeMethod, state.meta.headSha, load, syncReviewNotifications]
  )

  const openRawDiff = useCallback(() => {
    if (session.provider === 'github') {
      openRawGitHubPrInTaskPage({
        repo: session.repo,
        workItem: session.workItem,
        sourceContext: session.sourceContext
      })
    } else {
      openRawCodeHubMrInTaskPage({
        repo: session.repo,
        taskItem: session.taskItem,
        sourceContext: session.sourceContext,
        detail: session.initialDetail
      })
    }
  }, [session])

  return {
    state,
    refresh: () => void load(true),
    addComment,
    submitVerdict,
    mergePr,
    openRawDiff
  }
}
