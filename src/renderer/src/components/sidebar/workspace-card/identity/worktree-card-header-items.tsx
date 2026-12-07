import React from 'react'
import {
  FolderMinus,
  House,
  Moon,
  Pin,
  PinOff,
  Server,
  ServerOff,
  Star,
  Trash2
} from 'lucide-react'

import { ProjectPeekPopover } from '@/components/repo/project-peek/ProjectPeekPopover'
import { RepoMark } from '@/components/repo/RepoMark'
import { DetachedHeadBadge } from '@/components/source-control/DetachedHeadBadge'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { WorktreeGitIdentityDisplay } from '../../../../../../shared/worktree/row-display/git-identity-display'
import type { WorktreeCardController } from '../controller/use-worktree-card-controller'
import { formatSparseDirectoryPreview } from '../controller/worktree-card-model'
import { DetachedHeadIcon } from './worktree-card-glyphs'

export function WorktreeCardRepoChip({
  repo,
  card,
  hasHoverDetails = false
}: {
  repo: Repo
  card?: IdentityBadgeProps['card']
  hasHoverDetails?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const hover = card ? identityIndicatorHoverHandlers({ card, hasHoverDetails }) : null
  const editorOpenRef = React.useRef(false)
  const handleEditorOpenChange = (open: boolean): void => {
    editorOpenRef.current = open
    // The editor replaces the card details while it's open.
    if (open) {
      hover?.onPointerEnter()
    }
  }
  return (
    <ProjectPeekPopover repo={repo} onOpenChange={handleEditorOpenChange}>
      {/* Why: the name squeezed titles out of narrow cards; the mark is kept distinct per project instead. */}
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={t('auto.components.sidebar.WorktreeCard.35ccfe2475', 'Project {{value0}}', {
          value0: repo.displayName
        })}
        data-worktree-card-identity-indicator=""
        // Why: the card activates on pointerdown; pressing the mark opens its editor instead.
        onPointerDown={(event) => event.stopPropagation()}
        onPointerMove={(event) => {
          // Why: moving across the card toward the open editor must not pop the card details over it.
          if (editorOpenRef.current) {
            event.stopPropagation()
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.stopPropagation()
          }
        }}
        onFocus={hover?.onFocus}
        className="inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <RepoMark repo={repo} />
      </button>
    </ProjectPeekPopover>
  )
}

export function WorktreeCardRuntimeHostMark({
  disconnected,
  hostLabel
}: {
  disconnected: boolean
  hostLabel: string | null
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="shrink-0 inline-flex items-center">
          {disconnected ? (
            // This surface shows runtime disconnection passively; reconnect controls belong to host management.
            <ServerOff className="size-3 text-destructive" />
          ) : (
            <Server className="size-3 text-muted-foreground" />
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {disconnected
          ? hostLabel
            ? t(
                'auto.components.sidebar.WorktreeCard.runtimeHostDisconnectedNamed',
                '{{hostName}} disconnected',
                { hostName: hostLabel }
              )
            : t(
                'auto.components.sidebar.WorktreeCard.runtimeHostDisconnected',
                'Server disconnected'
              )
          : hostLabel
            ? t(
                'auto.components.sidebar.WorktreeCard.runtimeHostProjectNamed',
                'Project on {{hostName}}',
                { hostName: hostLabel }
              )
            : t(
                'auto.components.sidebar.WorktreeCard.runtimeHostProject',
                'Project on Orca server'
              )}
      </TooltipContent>
    </Tooltip>
  )
}

function primaryWorktreeTooltip(t: Translate = translate): string {
  return t(
    'auto.components.sidebar.WorktreeCard.0777de5970',
    'Primary worktree (original clone directory)'
  )
}

export type IdentityBadgeProps = {
  card: Pick<WorktreeCardController, 'newCardStyle' | 'detailsHoverControl'>
  hasHoverDetails: boolean
}

// Why: an indicator's own popup replaces the card details while hovered, then hands hover back.
export function identityIndicatorHoverHandlers({ card, hasHoverDetails }: IdentityBadgeProps): {
  onPointerEnter: () => void
  onPointerLeave: (event: React.PointerEvent<HTMLSpanElement>) => void
  onFocus: () => void
} {
  const { detailsHoverControl } = card
  const closeDetails = (): void => detailsHoverControl.handleHoverOpenChange(false)
  const resumeDetails = (event: React.PointerEvent<HTMLSpanElement>): void => {
    const root = event.currentTarget.closest('[data-worktree-card-hover-trigger]')
    const next = event.relatedTarget
    if (
      hasHoverDetails &&
      root &&
      next instanceof Element &&
      root.contains(next) &&
      !next.closest('[data-worktree-card-identity-indicator]') &&
      !root.querySelector('[data-worktree-card-identity-indicator]:focus-visible')
    ) {
      detailsHoverControl.handleHoverOpenChange(true)
    }
  }
  return { onPointerEnter: closeDetails, onPointerLeave: resumeDetails, onFocus: closeDetails }
}

function renderIdentityIcon(
  props: IdentityBadgeProps,
  label: string,
  icon: React.ReactNode
): React.JSX.Element {
  return (
    <span
      role="img"
      aria-label={label}
      tabIndex={0}
      data-worktree-card-identity-indicator=""
      {...identityIndicatorHoverHandlers(props)}
      className="inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {icon}
    </span>
  )
}

export function WorktreeCardPrimaryBadge(props: IdentityBadgeProps): React.JSX.Element {
  const t = useTranslate()
  const { card, hasHoverDetails } = props
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {card.newCardStyle ? (
          renderIdentityIcon(
            props,
            t('auto.components.sidebar.WorktreeCard.0d224eff10', 'Primary worktree'),
            <House className="size-3" aria-hidden="true" />
          )
        ) : (
          <Badge
            variant="outline"
            className="h-[16px] px-1.5 text-[10px] font-medium rounded shrink-0 leading-none text-foreground/70 border-foreground/20 bg-foreground/[0.06]"
          >
            {t('auto.components.sidebar.WorktreeCard.7d517f82e2', 'primary')}
          </Badge>
        )}
      </TooltipTrigger>
      <TooltipContent
        side="right"
        sideOffset={8}
        className={cn(
          card.newCardStyle && hasHoverDetails && card.detailsHoverControl.hoverOpen && 'hidden'
        )}
      >
        {primaryWorktreeTooltip(t)}
      </TooltipContent>
    </Tooltip>
  )
}

export function WorktreeCardPrimaryStar(): React.JSX.Element {
  const t = useTranslate()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className="shrink-0 inline-flex items-center"
          aria-label={t('auto.components.sidebar.WorktreeCard.0d224eff10', 'Primary worktree')}
        >
          <Star className="size-3 fill-amber-400 text-amber-400" />
        </span>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {primaryWorktreeTooltip(t)}
      </TooltipContent>
    </Tooltip>
  )
}

export function WorktreeCardSparseBadge({
  card,
  hasHoverDetails,
  directories
}: IdentityBadgeProps & {
  directories: readonly string[] | undefined
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {card.newCardStyle ? (
          renderIdentityIcon(
            { card, hasHoverDetails },
            t('fileExplorer.root.sparseStatus', 'Sparse checkout'),
            <FolderMinus className="size-3.5" aria-hidden="true" />
          )
        ) : (
          <Badge
            variant="outline"
            className="h-[16px] px-1.5 text-[10px] font-medium rounded shrink-0 leading-none text-amber-700 dark:text-amber-300 border-amber-500/30 bg-amber-500/5"
          >
            {t('auto.components.sidebar.WorktreeCard.4f964d5e8c', 'sparse')}
          </Badge>
        )}
      </TooltipTrigger>
      <TooltipContent
        side="right"
        sideOffset={8}
        className={cn(
          'max-w-72',
          card.newCardStyle && hasHoverDetails && card.detailsHoverControl.hoverOpen && 'hidden'
        )}
      >
        <div className="space-y-1">
          {card.newCardStyle && <div>{t('fileExplorer.root.sparseStatus', 'Sparse checkout')}</div>}
          <div>
            {t(
              'auto.components.sidebar.WorktreeCard.0f33af979b',
              'Partial checkout. Files outside these paths are not on disk.'
            )}
          </div>
          {directories && directories.length > 0 ? (
            <div
              className={cn('font-mono opacity-80', card.newCardStyle ? 'text-2xs' : 'text-[11px]')}
            >
              {formatSparseDirectoryPreview([...directories], t)}
            </div>
          ) : null}
        </div>
      </TooltipContent>
    </Tooltip>
  )
}

export function WorktreeCardDetachedHeadBadge({
  card,
  hasHoverDetails,
  display
}: IdentityBadgeProps & {
  display: Extract<WorktreeGitIdentityDisplay, { kind: 'detached' }>
}): React.JSX.Element {
  if (!card.newCardStyle) {
    return <DetachedHeadBadge display={display} label="sidebar" side="right" className="h-[16px]" />
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {renderIdentityIcon(
          { card, hasHoverDetails },
          display.tooltip,
          <DetachedHeadIcon className="size-3.5" />
        )}
      </TooltipTrigger>
      <TooltipContent
        side="right"
        sideOffset={8}
        className={cn(hasHoverDetails && card.detailsHoverControl.hoverOpen && 'hidden')}
      >
        {display.tooltip}
      </TooltipContent>
    </Tooltip>
  )
}

export function WorktreeCardDeleteQuickAction({
  onPointerDown,
  onClick
}: {
  onPointerDown: React.PointerEventHandler<HTMLButtonElement>
  onClick: React.MouseEventHandler<HTMLButtonElement>
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-workspace-board-preserve-open=""
          onPointerDown={onPointerDown}
          onClick={onClick}
          className={cn(
            'inline-flex size-4 items-center justify-center rounded bg-transparent opacity-0 transition-colors transition-opacity',
            'group-hover/worktree-card:opacity-100 group-focus-within/worktree-card:opacity-100 focus-visible:opacity-100',
            'text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:bg-destructive/10 focus-visible:text-destructive'
          )}
          aria-label={t('auto.components.sidebar.WorktreeCard.6f09f58541', 'Delete workspace')}
        >
          <Trash2 className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {t('auto.components.sidebar.WorktreeCard.6f09f58541', 'Delete workspace')}
      </TooltipContent>
    </Tooltip>
  )
}

function QuickAction({
  label,
  tooltip = label,
  destructive = false,
  children,
  onPointerDown,
  onClick
}: {
  label: string
  tooltip?: string
  destructive?: boolean
  children: React.ReactNode
  onPointerDown: React.PointerEventHandler<HTMLButtonElement>
  onClick: React.MouseEventHandler<HTMLButtonElement>
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-workspace-board-preserve-open=""
          onPointerDown={onPointerDown}
          onClick={onClick}
          className={cn(
            'inline-flex size-4 items-center justify-center rounded bg-transparent text-muted-foreground transition-colors',
            destructive
              ? 'hover:bg-destructive/10 hover:text-destructive focus-visible:bg-destructive/10 focus-visible:text-destructive'
              : 'hover:bg-worktree-sidebar-foreground/10 hover:text-foreground focus-visible:bg-worktree-sidebar-foreground/10 focus-visible:text-foreground'
          )}
          aria-label={label}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8} className="max-w-[200px] text-pretty">
        {tooltip}
      </TooltipContent>
    </Tooltip>
  )
}

export function WorktreeCardQuickActions({
  card
}: {
  card: WorktreeCardController
}): React.JSX.Element {
  const t = useTranslate()
  const { isPinned } = card.worktree
  return (
    <div
      className={cn(
        // Why: the row actions overlay the title row's trailing time instead of reserving width in the
        // flex row, so the time stays right-aligned at the card's edge and only the hovered card's
        // buttons cover it. A faint card-colored backdrop keeps the buttons legible over the time.
        'pointer-events-none absolute right-1.5 top-1.5 z-10 flex items-center gap-0.5 rounded bg-worktree-sidebar/85 px-0.5 backdrop-blur-[1px] opacity-0 transition-opacity',
        'group-hover/worktree-card:pointer-events-auto group-hover/worktree-card:opacity-100',
        'group-focus-within/worktree-card:pointer-events-auto group-focus-within/worktree-card:opacity-100',
        'focus-within:pointer-events-auto focus-within:opacity-100'
      )}
      data-worktree-card-quick-actions=""
      data-workspace-board-preserve-open=""
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <QuickAction
        label={
          isPinned
            ? t('auto.components.sidebar.WorktreeContextMenu.697d0f6e1b', 'Unpin')
            : t('auto.components.sidebar.WorktreeContextMenu.3baa7d6507', 'Pin')
        }
        onPointerDown={card.stopQuickActionPointerPropagation}
        onClick={card.handleTogglePinQuickAction}
      >
        {isPinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
      </QuickAction>
      <QuickAction
        label={t('auto.components.sidebar.workspaceBatchActionLabels.sleep', 'Sleep')}
        tooltip={t(
          'auto.components.sidebar.WorktreeContextMenu.0918b35e4f',
          'Close all active panels in this workspace to free up memory and CPU.'
        )}
        onPointerDown={card.stopQuickActionPointerPropagation}
        onClick={card.handleSleepQuickAction}
      >
        <Moon className="size-3.5" />
      </QuickAction>
      {card.showDeleteQuickAction && (
        <QuickAction
          label={t('auto.components.sidebar.WorktreeCard.6f09f58541', 'Delete workspace')}
          destructive
          onPointerDown={card.stopQuickActionPointerPropagation}
          onClick={card.handleWorkspaceQuickAction}
        >
          <Trash2 className="size-3.5" />
        </QuickAction>
      )}
    </div>
  )
}
