import { ErrorDetails } from '../error-feedback'
import React, { useState } from 'react'
import { isCodeHubHost } from '../../../../shared/codehub'
import {
  AlertCircle,
  Bell,
  FilePenLine,
  GitPullRequest,
  Inbox,
  Loader2,
  RotateCw,
  Send,
  Trash2,
  X
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  WorktreeCardDetailSection,
  WorktreeCardDetailSectionContent
} from '@/components/sidebar/workspace-card/details/WorktreeCardDetailSection'
import {
  DetailHeader,
  MetadataActionIcon
} from '@/components/sidebar/workspace-card/metadata/WorktreeCardMetadataControls'
import { resolveReviewItemInlineStatus } from '../../../../shared/pr-review-jump-motion'
import type { ReviewIncomingNote, ReviewOutgoingNote, ReviewNotificationsState } from './model'
import { reviewNotificationCount, summarizeReviewReadbackError } from './model'
import { IncomingReviewItem, OutgoingReviewItem, SectionCount } from './PrReviewNotificationItems'
import { useFloatingTriggerPosition } from '@/components/floating-terminal/use-floating-trigger-position'
import type {
  PrototypeReviewIncomingNote,
  PrototypeReviewOutgoingNote,
  PrototypeReviewState
} from './prototype-model'
import { prototypeReviewNotificationCount, prototypeReviewPurposeText } from './prototype-model'
import {
  failReviewJump,
  markReviewJumpNavigating,
  startReviewJump,
  useReviewJumpState
} from './jump-store'
import type { OpenReviewResult } from './review-target'
import './pr-review-jump-motion.css'

export function PrReviewNotificationsView({
  notifications,
  error,
  refreshing,
  onRefresh,
  onError,
  onOpen,
  onDelete,
  onDismissIncoming,
  onResend,
  missingProject,
  prototypeNotifications,
  onOpenPrototype,
  onDeletePrototype,
  onDismissPrototype
}: {
  notifications: ReviewNotificationsState
  error: string | null
  refreshing: boolean
  onRefresh: (force?: boolean) => void
  onError: (message: string) => void
  onOpen: (identity: ReviewIncomingNote['repo'], prNumber: number) => Promise<OpenReviewResult>
  onDelete: (id: string) => void
  onDismissIncoming: (note: ReviewIncomingNote) => void
  onResend: (note: ReviewOutgoingNote) => Promise<void>
  missingProject: (note: ReviewIncomingNote) => boolean
  prototypeNotifications: PrototypeReviewState
  onOpenPrototype: (
    // oxlint-disable-next-line typescript/no-redundant-type-constituents -- both note shapes are concrete zod-inferred request records with different persisted metadata.
    note: PrototypeReviewIncomingNote | PrototypeReviewOutgoingNote
  ) => Promise<OpenReviewResult>
  onDeletePrototype: (id: string) => void
  onDismissPrototype: (note: PrototypeReviewIncomingNote) => void
}): React.JSX.Element {
  const { position, dragHandlers } = useFloatingTriggerPosition({
    storageKey: 'bw.pr-review-trigger-position.v1',
    rightGap: 72,
    bottomGap: 72
  })
  const [open, setOpen] = useState(false)
  const [eventTab, setEventTab] = useState<'pr' | 'prototype'>('pr')
  const jump = useReviewJumpState()
  const jumpActive = jump.phase === 'launching' || jump.phase === 'navigating'
  const prototypeCount = prototypeReviewNotificationCount(prototypeNotifications)
  const badgeCount = reviewNotificationCount(notifications) + prototypeCount
  const hasAny = badgeCount > 0
  const handleOpenChange = (next: boolean): void => {
    setOpen(next)
    if (next) {
      onRefresh()
    }
  }
  async function openNote(
    note: Pick<ReviewIncomingNote, 'id' | 'repo' | 'prNumber'>
  ): Promise<void> {
    const isCodeHub = isCodeHubHost(note.repo.host)
    const jumpId = startReviewJump(
      {
        itemKey: note.id,
        kind: isCodeHub ? 'codehub' : 'github',
        label: `${isCodeHub ? 'MR' : 'PR'} #${note.prNumber}`,
        prNumber: note.prNumber
      },
      () => void openNote(note)
    )
    if (jumpId === null) {
      return
    }
    const result = await onOpen(note.repo, note.prNumber)
    if (result.ok) {
      markReviewJumpNavigating(jumpId)
      setOpen(false)
    } else {
      failReviewJump(jumpId, result.error)
    }
  }
  async function openPrototypeNote(
    // oxlint-disable-next-line typescript/no-redundant-type-constituents -- both note shapes are concrete zod-inferred request records with different persisted metadata.
    note: PrototypeReviewIncomingNote | PrototypeReviewOutgoingNote
  ): Promise<void> {
    const jumpId = startReviewJump(
      {
        itemKey: `prototype:${note.id}`,
        kind: 'prototype',
        label: note.page.title,
        documentKey: note.page.documentKey
      },
      () => void openPrototypeNote(note)
    )
    if (jumpId === null) {
      return
    }
    const result = await onOpenPrototype(note)
    if (result.ok) {
      markReviewJumpNavigating(jumpId)
      setOpen(false)
    } else {
      failReviewJump(jumpId, result.error)
    }
  }
  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon"
          style={{ left: position.left, top: position.top }}
          className="fixed z-[47] cursor-grab rounded-lg border-transparent bg-card text-foreground shadow-[0_4px_12px_rgb(0_0_0_/_0.22),0_0_0_1px_color-mix(in_srgb,var(--foreground)_12%,transparent)] hover:-translate-y-0.5 hover:bg-accent active:translate-y-0 active:cursor-grabbing dark:bg-accent dark:shadow-[0_6px_16px_rgb(0_0_0_/_0.55),0_0_0_1px_rgb(255_255_255_/_0.22)] dark:hover:bg-[color-mix(in_srgb,var(--accent)_82%,white)]"
          aria-label={open ? '收起评审通知' : `评审通知，共 ${badgeCount} 条`}
          title={jumpActive && jump.target ? `正在打开 ${jump.target.label}…` : '评审通知'}
          {...dragHandlers}
        >
          {jumpActive && !open ? (
            <span className="wb-review-trigger-ring" aria-hidden="true" />
          ) : null}
          {jumpActive && !open ? (
            <Loader2 className="size-4 animate-spin text-primary" />
          ) : (
            <GitPullRequest className="size-4" />
          )}
          {badgeCount > 0 ? (
            <span className="pointer-events-none absolute -top-1 -right-1 flex min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-semibold leading-4 text-white ring-2 ring-card dark:ring-accent">
              {badgeCount > 99 ? '99+' : badgeCount}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        // Why: 自动聚焦会先落到带 Tooltip 的关闭按钮上，Tooltip 的浮层会盖住本层，
        // 抢走 Esc 与外部点击；通知浮层保持焦点在入口，Tab 再进入内容。
        onOpenAutoFocus={(event) => event.preventDefault()}
        className="flex max-h-[28rem] w-80 flex-col p-0 text-xs"
      >
        <div className="relative border-b border-border/60 px-3 py-2">
          {refreshing ? (
            <div className="wb-review-progress-track" aria-hidden="true">
              <div className="wb-review-progress-bar" />
            </div>
          ) : null}
          <DetailHeader
            icon={<Bell className="size-3.5" />}
            label="评审通知"
            actions={
              <>
                <span className="px-1 text-[11px] font-medium text-muted-foreground">
                  {badgeCount} 条
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="size-6"
                  aria-label="刷新评审动态"
                  title={refreshing ? '正在刷新评审动态…' : '刷新评审动态'}
                  disabled={refreshing}
                  onClick={() => onRefresh(true)}
                >
                  {refreshing ? (
                    <Loader2 className="size-3 animate-spin" />
                  ) : (
                    <RotateCw className="size-3" />
                  )}
                </Button>
                <MetadataActionIcon label="关闭" onClick={() => setOpen(false)}>
                  <X className="size-3" />
                </MetadataActionIcon>
              </>
            }
          />
        </div>
        <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto p-3">
          {error ? (
            <div className="mb-2 border-b border-border/50 pb-2 text-[11px] text-destructive">
              <ErrorDetails
                summary={`${summarizeReviewReadbackError(error)} · 查看详情`}
                detail={error}
              />
            </div>
          ) : null}
          <div className="mb-3 flex border-b border-border/60">
            <button
              type="button"
              className={`flex-1 border-b-2 px-2 py-1.5 text-[11px] font-medium transition-colors duration-150 ${eventTab === 'pr' ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground/80'}`}
              onClick={() => setEventTab('pr')}
            >
              PR 评审
            </button>
            <button
              type="button"
              className={`flex-1 border-b-2 px-2 py-1.5 text-[11px] font-medium transition-colors duration-150 ${eventTab === 'prototype' ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground/80'}`}
              onClick={() => setEventTab('prototype')}
            >
              原型评审
            </button>
          </div>
          {eventTab === 'pr' ? (
            <div key="tab-pr" className="wb-review-tab-panel flex flex-col gap-3">
              <WorktreeCardDetailSection>
                <DetailHeader
                  icon={<Send className="size-3" />}
                  label="我发出的评审"
                  actions={<SectionCount count={notifications.outgoing.length} />}
                />
                <WorktreeCardDetailSectionContent className="space-y-1.5">
                  {notifications.outgoing.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground">
                      {hasAny ? '暂无发出的评审' : '在工作树上右键可发送评审'}
                    </p>
                  ) : (
                    notifications.outgoing.map((note) => (
                      <OutgoingReviewItem
                        key={note.id}
                        note={note}
                        onOpen={() => void openNote(note)}
                        onError={onError}
                        onDelete={() => onDelete(note.id)}
                        onResend={() => onResend(note)}
                      />
                    ))
                  )}
                </WorktreeCardDetailSectionContent>
              </WorktreeCardDetailSection>
              <WorktreeCardDetailSection>
                <DetailHeader
                  icon={<Inbox className="size-3" />}
                  label="待我评审"
                  actions={<SectionCount count={notifications.incoming.length} />}
                />
                <WorktreeCardDetailSectionContent className="space-y-1.5">
                  {notifications.incoming.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground">暂无待我评审的请求</p>
                  ) : (
                    notifications.incoming.map((note) => (
                      <IncomingReviewItem
                        key={note.id}
                        note={note}
                        missingProject={missingProject(note)}
                        onOpen={() => void openNote(note)}
                        onDismiss={() => onDismissIncoming(note)}
                      />
                    ))
                  )}
                </WorktreeCardDetailSectionContent>
              </WorktreeCardDetailSection>
            </div>
          ) : (
            <div key="tab-prototype" className="wb-review-tab-panel flex flex-col gap-3">
              <WorktreeCardDetailSection>
                <DetailHeader
                  icon={<Send className="size-3" />}
                  label="我发出的评审"
                  actions={<SectionCount count={prototypeNotifications.outgoing.length} />}
                />
                <WorktreeCardDetailSectionContent className="space-y-1.5">
                  {prototypeNotifications.outgoing.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground">暂无发出的原型评审</p>
                  ) : (
                    prototypeNotifications.outgoing.map((note) => {
                      const protoStatus = resolveReviewItemInlineStatus(
                        jump,
                        `prototype:${note.id}`
                      )
                      return (
                        <div
                          key={note.id}
                          className="wb-review-card border-b border-border/50 last:border-b-0"
                          data-jumping={protoStatus.active ? 'true' : undefined}
                          data-jump-failed={protoStatus.phase === 'failed' ? 'true' : undefined}
                          data-tone={protoStatus.tone}
                        >
                          {protoStatus.active ? (
                            <div
                              className="wb-review-progress-track"
                              data-tone={protoStatus.tone}
                              aria-hidden="true"
                            >
                              <div className="wb-review-progress-bar" />
                            </div>
                          ) : null}
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              disabled={protoStatus.active}
                              className="flex min-w-0 items-center gap-1.5 text-left font-semibold text-muted-foreground transition-colors hover:text-foreground disabled:cursor-wait"
                              onClick={() => void openPrototypeNote(note)}
                            >
                              {protoStatus.active ? (
                                <Loader2 className="size-3 shrink-0 animate-spin text-primary" />
                              ) : (
                                <FilePenLine className="size-3 shrink-0" />
                              )}
                              <span className="truncate">{note.page.title}</span>
                            </button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              title="删除这条评审通知"
                              onClick={() => onDeletePrototype(note.id)}
                            >
                              <Trash2 className="size-3" />
                            </Button>
                          </div>
                          <div className="mt-1 text-[11px] text-muted-foreground">
                            {prototypeReviewPurposeText(note, 'outgoing')} ·{' '}
                            {note.page.sourceHostName}
                          </div>
                          {protoStatus.label ? (
                            <div
                              className="wb-review-card-status mt-1.5"
                              data-tone={protoStatus.tone}
                            >
                              <span className="flex min-w-0 items-center gap-1.5">
                                {protoStatus.active ? (
                                  <span
                                    className="wb-review-pulse-dot"
                                    data-tone={protoStatus.tone}
                                    aria-hidden="true"
                                  />
                                ) : protoStatus.phase === 'failed' ? (
                                  <AlertCircle className="size-3 shrink-0" />
                                ) : null}
                                <span className="truncate font-medium">{protoStatus.label}</span>
                              </span>
                            </div>
                          ) : null}
                        </div>
                      )
                    })
                  )}
                </WorktreeCardDetailSectionContent>
              </WorktreeCardDetailSection>
              <WorktreeCardDetailSection>
                <DetailHeader
                  icon={<Inbox className="size-3" />}
                  label="待我评审"
                  actions={<SectionCount count={prototypeNotifications.incoming.length} />}
                />
                <WorktreeCardDetailSectionContent className="space-y-1.5">
                  {prototypeNotifications.incoming.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground">暂无待我评审的原型</p>
                  ) : (
                    prototypeNotifications.incoming.map((note) => {
                      const protoStatus = resolveReviewItemInlineStatus(
                        jump,
                        `prototype:${note.id}`
                      )
                      return (
                        <div
                          key={note.id}
                          className="wb-review-card border-b border-border/50 last:border-b-0"
                          data-jumping={protoStatus.active ? 'true' : undefined}
                          data-jump-failed={protoStatus.phase === 'failed' ? 'true' : undefined}
                          data-tone={protoStatus.tone}
                        >
                          {protoStatus.active ? (
                            <div
                              className="wb-review-progress-track"
                              data-tone={protoStatus.tone}
                              aria-hidden="true"
                            >
                              <div className="wb-review-progress-bar" />
                            </div>
                          ) : null}
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              disabled={protoStatus.active}
                              className="flex min-w-0 items-center gap-1.5 text-left font-semibold transition-colors hover:text-primary disabled:cursor-wait"
                              onClick={() => void openPrototypeNote(note)}
                            >
                              {protoStatus.active ? (
                                <Loader2 className="size-3 shrink-0 animate-spin text-primary" />
                              ) : (
                                <FilePenLine className="size-3 shrink-0" />
                              )}
                              <span className="truncate">
                                {note.sender} · {note.page.title}
                              </span>
                            </button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              title="删除这条评审通知"
                              onClick={() => onDismissPrototype(note)}
                            >
                              <Trash2 className="size-3" />
                            </Button>
                          </div>
                          <div className="mt-1 text-[11px] text-muted-foreground">
                            {prototypeReviewPurposeText(note, 'incoming')}
                          </div>
                          {protoStatus.label ? (
                            <div
                              className="wb-review-card-status mt-1.5"
                              data-tone={protoStatus.tone}
                            >
                              <span className="flex min-w-0 items-center gap-1.5">
                                {protoStatus.active ? (
                                  <span
                                    className="wb-review-pulse-dot"
                                    data-tone={protoStatus.tone}
                                    aria-hidden="true"
                                  />
                                ) : protoStatus.phase === 'failed' ? (
                                  <AlertCircle className="size-3 shrink-0" />
                                ) : null}
                                <span className="truncate font-medium">{protoStatus.label}</span>
                              </span>
                            </div>
                          ) : null}
                        </div>
                      )
                    })
                  )}
                </WorktreeCardDetailSectionContent>
              </WorktreeCardDetailSection>
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
