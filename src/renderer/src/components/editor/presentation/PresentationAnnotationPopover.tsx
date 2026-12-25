import React, { Suspense, useMemo, useState } from 'react'
import { Plus, Send, X } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { ImeTextarea } from '@/lib/text-input/ime/ime-text-field'
import { buildPresentationAnnotationPrompt } from '../../../../../shared/presentation/pptx-annotation-prompt'
import type {
  PresentationAnnotation,
  PresentationAnnotationTarget
} from '../../../../../shared/presentation/presentation-types'

const ReviewNotesSendMenuContent = lazy(() =>
  import('../review-note-delivery/ReviewNotesSendMenuContent').then((module) => ({
    default: module.ReviewNotesSendMenuContent
  }))
)

type PresentationAnnotationPopoverProps = {
  filePath: string
  fileHash: string
  worktreeId: string
  slideNumber: number
  target: PresentationAnnotationTarget
  anchorPct: { x: number; y: number }
  onSelectCandidate?: (candidateIndex: number) => void
  onAddAnnotation: (comment: string) => void
  onClose: () => void
}

export function PresentationAnnotationPopover({
  filePath,
  fileHash,
  worktreeId,
  slideNumber,
  target,
  anchorPct,
  onSelectCandidate,
  onAddAnnotation,
  onClose
}: PresentationAnnotationPopoverProps): React.JSX.Element {
  const t = useTranslate()
  const [comment, setComment] = useState('')
  const [sendOpen, setSendOpen] = useState(false)

  const trimmed = comment.trim()
  const immediatePrompt = useMemo(() => {
    if (!trimmed) {
      return ''
    }
    const single: PresentationAnnotation = {
      id: 'immediate',
      slideNumber,
      target,
      comment: trimmed,
      createdAt: 0
    }
    return buildPresentationAnnotationPrompt({
      filePath,
      fileHash,
      annotations: [single]
    })
  }, [fileHash, filePath, slideNumber, target, trimmed])

  const leftPct = Math.min(Math.max(anchorPct.x, 4), 56)
  const topPct = Math.min(Math.max(anchorPct.y, 6), 54)

  const handleAdd = (): void => {
    if (!trimmed) {
      return
    }
    onAddAnnotation(trimmed)
    setComment('')
    onClose()
  }

  return (
    <div
      data-testid="presentation-annotation-popover"
      className="absolute z-50 w-[336px] rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-xl"
      style={{ left: `${leftPct}%`, top: `${topPct}%` }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[11px] text-primary">
              {t('auto.components.editor.presentation.slideBadge', 'Slide {{slideNumber}}', {
                slideNumber
              })}
            </span>
            <span className="truncate">
              {target.kind === 'shape'
                ? `${target.shapeName} (#${target.shapeId})`
                : t(
                    'auto.components.editor.presentation.regionDimensions',
                    'Region ({{width}}×{{height}}pt)',
                    {
                      width: Math.round(target.rect.w),
                      height: Math.round(target.rect.h)
                    }
                  )}
            </span>
          </div>
          {target.kind === 'shape' && target.textSummary ? (
            <p className="mt-1 line-clamp-2 rounded bg-muted/60 px-2 py-1 text-[11px] text-muted-foreground">
              {target.textSummary}
            </p>
          ) : null}
          {target.kind === 'region' && target.candidates.length > 0 ? (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {target.candidates.slice(0, 3).map((candidate, idx) => (
                <button
                  key={candidate.shapeId}
                  type="button"
                  onClick={() => onSelectCandidate?.(idx)}
                  className="rounded border border-border bg-muted/50 px-1.5 py-0.5 text-[11px] text-foreground hover:bg-primary/10 hover:border-primary/50"
                >
                  #{candidate.shapeId} {candidate.shapeName}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('auto.components.editor.presentation.closePopover', 'Close annotation')}
          className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>

      <ImeTextarea
        data-testid="presentation-annotation-input"
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder={t(
          'auto.components.editor.presentation.commentPlaceholder',
          'Describe the change for this element…'
        )}
        rows={3}
        autoFocus
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) {
            return
          }
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && trimmed) {
            e.preventDefault()
            handleAdd()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            onClose()
          }
        }}
        className="w-full resize-none rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
      />

      <div className="mt-2.5 flex items-center justify-end gap-2">
        <Button
          type="button"
          size="toolbar"
          variant="outline"
          data-testid="presentation-annotation-add-btn"
          disabled={!trimmed}
          onClick={handleAdd}
        >
          <Plus className="size-3" />
          {t('auto.components.editor.presentation.addToQueue', 'Add to queue')}
        </Button>

        <DropdownMenu open={sendOpen} onOpenChange={setSendOpen}>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              size="toolbar"
              data-testid="presentation-annotation-send-btn"
              disabled={!trimmed || !worktreeId}
            >
              <Send className="size-3" />
              {t('auto.components.editor.presentation.sendToAgent', 'Send to Agent')}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[220px]">
            <Suspense fallback={null}>
              <ReviewNotesSendMenuContent
                worktreeId={worktreeId}
                groupId={worktreeId}
                prompt={immediatePrompt}
                promptDelivery="submit-after-ready"
                launchSource="notes_send"
                onPromptDelivered={() => {
                  setSendOpen(false)
                  onClose()
                }}
              />
            </Suspense>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}
