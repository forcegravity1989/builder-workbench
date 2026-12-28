import React, { useState } from 'react'
import {
  ArrowRight,
  Check,
  Code2,
  GitMerge,
  GitPullRequest,
  Loader2,
  MessageSquare,
  RotateCw,
  X
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import type {
  AcceptanceMaterialDiff,
  PlanningMaterialDiff
} from '../../../../shared/workbench/cycle-material-diff'
import type { PlanningMaterial } from '../../../../shared/workbench/version-material'
import { ErrorDetails } from '../error-feedback'
import { clearCyclePrReview, type CyclePrReviewSession } from '../cycle-view-state'
import { openProjectWall } from '../project-page-state'
import { useCyclePrReviewState } from './use-cycle-pr-review'
import { CyclePrReviewComments } from './CyclePrReviewComments'
import './cycle-pr-review.css'

const PR_STATE_LABELS: Record<'open' | 'closed' | 'merged' | 'draft', string> = {
  open: '开放',
  draft: '草稿',
  merged: '已合入',
  closed: '已关闭'
}

export type CyclePrReviewBoardPayload = {
  diff: PlanningMaterialDiff | AcceptanceMaterialDiff
  companionPlan: PlanningMaterial | null
  changedOnly: boolean
}

export function CyclePrReviewView({
  session,
  renderBoard
}: {
  session: CyclePrReviewSession
  renderBoard: (payload: CyclePrReviewBoardPayload) => React.ReactNode
}): React.JSX.Element {
  const { state, refresh, addComment, submitVerdict, mergePr, openRawDiff } =
    useCyclePrReviewState(session)
  const confirm = useConfirmationDialog()
  const [changedOnly, setChangedOnly] = useState(false)
  const [commentsOpen, setCommentsOpen] = useState(true)

  const { meta, diff, companionPlan, comments, loading, refreshing, error, busyAction } = state
  const isOpenPr = meta.state === 'open' || meta.state === 'draft'
  const isPlan = session.target.workflow === 'plan'
  const prTag = session.provider === 'codehub' ? 'MR' : 'PR'
  const busy = busyAction !== null

  const handleQuickApprove = async (): Promise<void> => {
    await submitVerdict('APPROVE', '')
  }

  const handleMerge = async (): Promise<void> => {
    const ok = await confirm({
      title: `确认合入 ${prTag} #${session.prNumber}`,
      description: `${meta.title}（${meta.sourceBranch} → ${meta.targetBranch}）`,
      confirmLabel: '确认合入'
    })
    if (!ok) {
      return
    }
    await mergePr(meta.defaultMergeMethod)
  }

  return (
    <div
      className="cpr-shell"
      data-cycle-pr-review=""
      data-cycle-pr-workflow={session.target.workflow}
      data-cycle-pr-number={session.prNumber}
    >
      <header className="cpr-header">
        <div className="cpr-header-main">
          <div className="cpr-meta-line">
            <span className={`cpr-kind-pill cpr-kind-pill--${session.target.workflow}`}>
              {isPlan ? '计划评审' : '验收评审'}
            </span>
            <span className="cpr-version-pill">{session.target.version}</span>
            <span className="cpr-pr-num">
              <GitPullRequest size={12} aria-hidden="true" />
              {prTag} #{session.prNumber}
            </span>
            <span className={`cpr-state-pill cpr-state-pill--${meta.state}`}>
              <span className="cpr-state-dot" aria-hidden="true" />
              {PR_STATE_LABELS[meta.state]}
            </span>
            {meta.sourceBranch ? (
              <span className="cpr-branch-flow">
                <code>{meta.sourceBranch}</code>
                <ArrowRight size={11} aria-hidden="true" />
                <code>{meta.targetBranch}</code>
              </span>
            ) : null}
            {meta.author ? <span className="cpr-meta-sep">@{meta.author}</span> : null}
          </div>

          <div className="cpr-title-line">
            <h2 className="cpr-title" title={meta.title}>
              {meta.title}
            </h2>
            {diff ? (
              <span className="cpr-diff-summary">
                {diff.counts.added > 0 ? (
                  <span className="cpr-count-pill cpr-count-pill--added">
                    +{diff.counts.added} 新增
                  </span>
                ) : null}
                {diff.counts.modified > 0 ? (
                  <span className="cpr-count-pill cpr-count-pill--modified">
                    ~{diff.counts.modified} 修改
                  </span>
                ) : null}
                {diff.counts.removed > 0 ? (
                  <span className="cpr-count-pill cpr-count-pill--removed">
                    -{diff.counts.removed} 删除
                  </span>
                ) : null}
                {diff.counts.added === 0 &&
                diff.counts.modified === 0 &&
                diff.counts.removed === 0 ? (
                  <span className="cpr-count-pill">无结构化差异</span>
                ) : null}
              </span>
            ) : null}
            {diff && !diff.isNewFile ? (
              <div className="cpr-filter-group" role="group" aria-label="差异筛选">
                <button
                  type="button"
                  className={`cpr-filter-btn${!changedOnly ? ' is-active' : ''}`}
                  onClick={() => setChangedOnly(false)}
                >
                  全部
                </button>
                <button
                  type="button"
                  className={`cpr-filter-btn${changedOnly ? ' is-active' : ''}`}
                  onClick={() => setChangedOnly(true)}
                >
                  仅变更
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <div className="cpr-header-actions">
          <div className="cpr-header-tools" role="group" aria-label="评审操作">
            <Button
              type="button"
              variant={commentsOpen ? 'secondary' : 'outline'}
              size="toolbar"
              onClick={() => setCommentsOpen((open) => !open)}
            >
              <MessageSquare className="size-3.5" />
              评论 {comments.length > 0 ? `(${comments.length})` : ''}
            </Button>

            <Button
              type="button"
              variant="outline"
              size="toolbar"
              onClick={openRawDiff}
              title="切到任务屏查看原始 JSON Diff"
            >
              <Code2 className="size-3.5" />
              原始 Diff
            </Button>

            {meta.canSubmitVerdict && isOpenPr ? (
              <Button
                type="button"
                variant="outline"
                size="toolbar"
                disabled={busy}
                onClick={() => void handleQuickApprove()}
              >
                {busyAction === 'approve' ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Check className="size-3.5" />
                )}
                批准
              </Button>
            ) : null}

            {isOpenPr ? (
              <Button
                type="button"
                variant="default"
                size="toolbar"
                disabled={busy}
                onClick={() => void handleMerge()}
              >
                {busyAction === 'merge' ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <GitMerge className="size-3.5" />
                )}
                合入
              </Button>
            ) : null}
          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon-toolbar"
            disabled={refreshing}
            onClick={refresh}
            aria-label="刷新评审内容"
            title="刷新"
          >
            <RotateCw className={`size-3.5${refreshing ? ' animate-spin' : ''}`} />
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon-toolbar"
            onClick={() => {
              clearCyclePrReview()
              openProjectWall()
            }}
            aria-label="退出评审态"
            title="退出评审态"
          >
            <X className="size-3.5" />
          </Button>
        </div>
      </header>

      <div className="cpr-workspace">
        <div className="cpr-board-host">
          {loading ? (
            <div className="cpr-loading">
              <Loader2 className="size-4 animate-spin" />
              <span>正在加载{isPlan ? '计划' : '验收'}变更…</span>
            </div>
          ) : error ? (
            <div className="cpr-error-box">
              <ErrorDetails summary="结构化评审内容加载失败 · 查看详情" detail={error} />
              <div className="cpr-error-actions">
                <Button type="button" variant="outline" size="sm" onClick={refresh}>
                  重试
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={openRawDiff}>
                  <Code2 className="size-3.5" />
                  查看原始 Diff
                </Button>
              </div>
            </div>
          ) : diff ? (
            renderBoard({ diff, companionPlan, changedOnly })
          ) : null}
        </div>

        {commentsOpen ? (
          <CyclePrReviewComments
            comments={comments}
            canSubmitVerdict={meta.canSubmitVerdict}
            isOpenPr={isOpenPr}
            busyAction={busyAction}
            onAddComment={addComment}
            onSubmitVerdict={submitVerdict}
          />
        ) : null}
      </div>
    </div>
  )
}
