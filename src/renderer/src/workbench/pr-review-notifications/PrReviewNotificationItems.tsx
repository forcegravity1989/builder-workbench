import { ErrorDetails } from '../error-feedback'
import React, { useState } from 'react'
import { isCodeHubHost } from '../../../../shared/codehub'
import {
  AlertCircle,
  BellRing,
  ExternalLink,
  GitPullRequest,
  Loader2,
  MessageSquare,
  RotateCw,
  Trash2
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import { MetadataActionIcon } from '@/components/sidebar/workspace-card/metadata/WorktreeCardMetadataControls'
import {
  MetadataStatusBadge,
  ReviewStateBadge,
  ReviewChecksBadge
} from '@/components/sidebar/workspace-card/metadata/WorktreeCardMetadataStatusBadges'
import { resolveReviewItemInlineStatus } from '../../../../shared/pr-review-jump-motion'
import { useReviewJumpState } from './jump-store'
import type { ReviewIncomingNote, ReviewOutgoingNote } from './model'
import { deriveOutgoingStatus, summarizeReviewReadbackError } from './model'

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return '时间未知'
  }
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date)
}

function formatReviewErrorSummary(error: string, checkedAt?: string | null): string {
  const reason = summarizeReviewReadbackError(error)
  return checkedAt
    ? `${reason} · 查看详情 · ${formatTime(checkedAt)}`
    : `${reason} · 查看详情`
}

function ProjectLabel({ path }: { path: string }): React.JSX.Element {
  return <span className="truncate text-[11px] text-muted-foreground">{path}</span>
}

function CommentCountBadge({ count }: { count: number | null }): React.JSX.Element | null {
  if (!count) {
    return null
  }
  return (
    <span title={`未解决检视意见 ${count} 条`}>
      <MetadataStatusBadge
        label={String(count)}
        className="border-border bg-muted/30 text-muted-foreground"
      >
        <MessageSquare />
      </MetadataStatusBadge>
    </span>
  )
}

function RoundBadge({ round }: { round: number }): React.JSX.Element | null {
  if (round < 2) {
    return null
  }
  return (
    <span title={`第 ${round} 轮`}>
      <MetadataStatusBadge
        label={`第 ${round} 轮`}
        className="border-border bg-muted/30 text-muted-foreground"
      >
        <RotateCw />
      </MetadataStatusBadge>
    </span>
  )
}

function ReviewCardJumpStatus({
  itemKey,
  onRetry
}: {
  itemKey: string
  onRetry: () => void
}): React.JSX.Element | null {
  const jump = useReviewJumpState()
  const status = resolveReviewItemInlineStatus(jump, itemKey)
  if (!status.label) {
    return null
  }
  return (
    <div
      className="wb-review-card-status"
      data-tone={status.tone}
      data-review-card-status={status.phase ?? undefined}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        {status.active ? (
          <span className="wb-review-pulse-dot" data-tone={status.tone} aria-hidden="true" />
        ) : status.phase === 'failed' ? (
          <AlertCircle className="size-3 shrink-0" />
        ) : null}
        <span className="truncate font-medium">{status.label}</span>
      </span>
      {status.phase === 'failed' ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            onRetry()
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded border border-current/25 px-1.5 py-0.5 text-[10px] font-medium hover:bg-foreground/5"
        >
          <RotateCw className="size-2.5" />
          重试
        </button>
      ) : null}
    </div>
  )
}

export function OutgoingReviewItem({
  note,
  onOpen,
  onResend,
  onDelete,
  onError
}: {
  note: ReviewOutgoingNote
  onOpen: () => void
  onResend: () => Promise<void>
  onDelete: () => void
  onError: (message: string) => void
}): React.JSX.Element {
  const status = deriveOutgoingStatus(note)
  const jump = useReviewJumpState()
  const jumpStatus = resolveReviewItemInlineStatus(jump, note.id)
  const [busy, setBusy] = useState(false)

  async function reRequest(): Promise<void> {
    setBusy(true)
    try {
      await onResend()
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="wb-review-card flex flex-col gap-1.5 border-b border-border/50 last:border-b-0"
      data-jumping={jumpStatus.active ? 'true' : undefined}
      data-jump-failed={jumpStatus.phase === 'failed' ? 'true' : undefined}
      data-tone={jumpStatus.tone}
      data-review-item-id={note.id}
    >
      {jumpStatus.active ? (
        <div className="wb-review-progress-track" data-tone={jumpStatus.tone} aria-hidden="true">
          <div className="wb-review-progress-bar" />
        </div>
      ) : null}
      <div className="flex min-h-6 items-center justify-between gap-2">
        <button
          type="button"
          disabled={jumpStatus.active}
          className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground transition-colors hover:text-foreground disabled:cursor-wait disabled:opacity-80"
          onClick={onOpen}
          title={jumpStatus.active ? '正在打开评审详情…' : '打开评审详情'}
        >
          <GitPullRequest className="size-3 shrink-0" />
          {isCodeHubHost(note.repo.host) ? 'MR' : 'PR'} #{note.prNumber}
        </button>
        <div className="flex shrink-0 items-center gap-0.5">
          <MetadataActionIcon
            label={jumpStatus.active ? '正在打开评审详情…' : '打开评审详情'}
            onClick={jumpStatus.active ? () => {} : onOpen}
          >
            {jumpStatus.active ? (
              <Loader2 className="size-3 animate-spin text-primary" />
            ) : (
              <ExternalLink className="size-3" />
            )}
          </MetadataActionIcon>
          <MetadataActionIcon label="删除这条评审通知" onClick={onDelete}>
            <Trash2 className="size-3" />
          </MetadataActionIcon>
        </div>
      </div>
      <button
        type="button"
        disabled={jumpStatus.active}
        className="text-left text-[13px] font-semibold leading-snug break-words text-foreground transition-colors hover:text-primary disabled:cursor-wait disabled:opacity-80"
        onClick={onOpen}
      >
        请求评审 {isCodeHubHost(note.repo.host) ? 'MR' : 'PR'} #{note.prNumber} · 第 {note.round} 轮
      </button>
      <ReviewCardJumpStatus itemKey={note.id} onRetry={onOpen} />
      <div className="flex flex-wrap gap-1">
        <ReviewStateBadge
          label={isCodeHubHost(note.repo.host) ? 'MR' : 'PR'}
          state={
            status.error ? undefined : ((status.merged ? 'merged' : status.prState) ?? undefined)
          }
        />
        <ReviewChecksBadge status={status.error ? undefined : (status.checksState ?? undefined)} />
        {status.merged || status.error ? null : (
          <CommentCountBadge count={status.openCommentCount} />
        )}
        <RoundBadge round={note.round} />
      </div>
      <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-muted-foreground">
        <ProjectLabel path={note.repo.path} />
        <span>·</span>
        <span>发送于 {formatTime(note.sentAt)}</span>
        <span>·</span>
        <span>自动同步</span>
      </div>
      {status.error ? (
        <div className="flex items-start gap-1 text-[11px] text-muted-foreground">
          <AlertCircle className="size-3 shrink-0" />
          <div className="min-w-0 break-words">
            <ErrorDetails
              summary={formatReviewErrorSummary(status.error, status.checkedAt)}
              detail={status.error}
            />
          </div>
        </div>
      ) : note.readback === null ? (
        <span className="text-[11px] text-muted-foreground">状态读取中</span>
      ) : null}
      <div className="space-y-1 text-[11px] text-muted-foreground">
        {note.deliveries.map((delivery) => (
          <div
            key={`${delivery.environmentId}:${delivery.pairingRevision}`}
            className={delivery.ok ? '' : 'text-destructive'}
          >
            {delivery.ok ? (
              `${delivery.name} · 已送达`
            ) : delivery.error ? (
              <ErrorDetails
                summary={`${delivery.name} · 未送达 · 查看详情`}
                detail={delivery.error}
              />
            ) : (
              `${delivery.name} · 未确认接收`
            )}
          </div>
        ))}
      </div>
      {status.canReRequest ? (
        <div>
          <Button variant="outline" size="xs" disabled={busy} onClick={() => void reRequest()}>
            {busy ? <Loader2 className="size-3 animate-spin" /> : <BellRing className="size-3" />}
            解决检视意见后 · 再发起评审
          </Button>
        </div>
      ) : null}
    </div>
  )
}

export function IncomingReviewItem({
  note,
  missingProject,
  onOpen,
  onDismiss
}: {
  note: ReviewIncomingNote
  missingProject: boolean
  onOpen: () => void
  onDismiss: () => void
}): React.JSX.Element {
  const jump = useReviewJumpState()
  const jumpStatus = resolveReviewItemInlineStatus(jump, note.id)
  const readbackError =
    note.readbackError ??
    (missingProject ? '暂时无法访问该项目（未在工作台接入或仓库已改名）' : null)
  const state = note.readback?.prState ?? (note.readback?.merged ? 'merged' : null)
  return (
    <div
      className="wb-review-card flex flex-col gap-1.5 border-b border-border/50 last:border-b-0"
      data-jumping={jumpStatus.active ? 'true' : undefined}
      data-jump-failed={jumpStatus.phase === 'failed' ? 'true' : undefined}
      data-tone={jumpStatus.tone}
      data-review-item-id={note.id}
    >
      {jumpStatus.active ? (
        <div className="wb-review-progress-track" data-tone={jumpStatus.tone} aria-hidden="true">
          <div className="wb-review-progress-bar" />
        </div>
      ) : null}
      <div className="flex min-h-6 items-center justify-between gap-2">
        <button
          type="button"
          disabled={jumpStatus.active}
          className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground transition-colors hover:text-foreground disabled:cursor-wait disabled:opacity-80"
          onClick={onOpen}
          title={jumpStatus.active ? '正在打开评审详情…' : '打开评审详情'}
        >
          <GitPullRequest className="size-3 shrink-0" />
          {isCodeHubHost(note.repo.host) ? 'MR' : 'PR'} #{note.prNumber}
        </button>
        <div className="flex shrink-0 items-center gap-0.5">
          <MetadataActionIcon
            label={jumpStatus.active ? '正在打开评审详情…' : '打开评审详情'}
            onClick={jumpStatus.active ? () => {} : onOpen}
          >
            {jumpStatus.active ? (
              <Loader2 className="size-3 animate-spin text-primary" />
            ) : (
              <ExternalLink className="size-3" />
            )}
          </MetadataActionIcon>
          <MetadataActionIcon label="删除这条评审通知" onClick={onDismiss}>
            <Trash2 className="size-3" />
          </MetadataActionIcon>
        </div>
      </div>
      <button
        type="button"
        disabled={jumpStatus.active}
        className="group flex w-full flex-col gap-1.5 text-left disabled:cursor-wait"
        onClick={onOpen}
        title={jumpStatus.active ? '正在打开评审详情…' : '打开评审详情'}
      >
        <span className="text-[13px] font-semibold leading-snug break-words text-foreground transition-colors group-hover:text-primary">
          {note.title}
        </span>
        <span className="flex flex-wrap gap-1">
          <ReviewStateBadge
            label={isCodeHubHost(note.repo.host) ? 'MR' : 'PR'}
            state={readbackError ? undefined : (state ?? undefined)}
          />
          <ReviewChecksBadge
            status={readbackError ? undefined : (note.readback?.checksState ?? undefined)}
          />
          {state === 'merged' || readbackError ? null : (
            <CommentCountBadge count={note.readback?.openCommentCount ?? null} />
          )}
          <RoundBadge round={note.round} />
        </span>
        <span className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-muted-foreground">
          <ProjectLabel path={note.repo.path} />
          <span>·</span>
          <span>{note.sender}</span>
          <span>·</span>
          <span>{formatTime(note.receivedAt)}</span>
        </span>
      </button>
      <ReviewCardJumpStatus itemKey={note.id} onRetry={onOpen} />
      {readbackError ? (
        <div className="text-[11px] text-destructive">
          <ErrorDetails
            summary={formatReviewErrorSummary(readbackError, note.readback?.checkedAt)}
            detail={readbackError}
          />
        </div>
      ) : null}
    </div>
  )
}

export function SectionCount({ count }: { count: number }): React.JSX.Element | null {
  return count > 0 ? (
    <span className="text-[11px] font-medium text-muted-foreground">{count}</span>
  ) : null
}
