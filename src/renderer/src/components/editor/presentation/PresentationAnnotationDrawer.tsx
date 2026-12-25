import React, { Suspense, useMemo, useState } from 'react'
import { Copy, Send, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import {
  buildPresentationAnnotationPrompt,
  formatAnnotationTargetSummary
} from '../../../../../shared/presentation/pptx-annotation-prompt'
import type { PresentationAnnotation } from '../../../../../shared/presentation/presentation-types'

const ReviewNotesSendMenuContent = lazy(() =>
  import('../review-note-delivery/ReviewNotesSendMenuContent').then((module) => ({
    default: module.ReviewNotesSendMenuContent
  }))
)

type PresentationAnnotationDrawerProps = {
  filePath: string
  fileHash: string
  worktreeId: string
  annotations: readonly PresentationAnnotation[]
  onJumpToAnnotation: (annotation: PresentationAnnotation) => void
  onRemoveAnnotation: (id: string) => void
  onClearAll: () => void
  onClose: () => void
}

export function PresentationAnnotationDrawer({
  filePath,
  fileHash,
  worktreeId,
  annotations,
  onJumpToAnnotation,
  onRemoveAnnotation,
  onClearAll,
  onClose
}: PresentationAnnotationDrawerProps): React.JSX.Element {
  const t = useTranslate()
  const [sendOpen, setSendOpen] = useState(false)

  const batchPrompt = useMemo(
    () => buildPresentationAnnotationPrompt({ filePath, fileHash, annotations }),
    [annotations, fileHash, filePath]
  )

  const handleCopyPrompt = async (): Promise<void> => {
    if (!batchPrompt) {
      return
    }
    try {
      await navigator.clipboard.writeText(batchPrompt)
      toast.success(
        t(
          'auto.components.editor.presentation.copiedAnnotations',
          'Copied {{count}} annotation instructions',
          { count: annotations.length }
        )
      )
    } catch {
      toast.error(
        t(
          'auto.components.editor.presentation.copyFailed',
          'Failed to copy annotations. Check clipboard permissions.'
        )
      )
    }
  }

  return (
    <aside
      data-testid="presentation-annotation-drawer"
      className="flex w-[300px] shrink-0 flex-col border-l border-border bg-card"
    >
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <span className="text-xs font-semibold text-foreground">
          {t('auto.components.editor.presentation.pendingAnnotations', 'Annotations ({{count}})', {
            count: annotations.length
          })}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('auto.components.editor.presentation.closeDrawer', 'Close annotations')}
          className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto scrollbar-sleek p-2.5 space-y-2">
        {annotations.length === 0 ? (
          <div className="flex h-36 flex-col items-center justify-center rounded-md border border-dashed border-border px-4 text-center text-xs text-muted-foreground">
            {t(
              'auto.components.editor.presentation.emptyAnnotationsHint',
              'Click or drag on any slide element to add an annotation'
            )}
          </div>
        ) : (
          annotations.map((item, idx) => (
            <div
              key={item.id}
              data-testid={`presentation-annotation-item-${idx}`}
              className="group rounded-md border border-border bg-background p-2.5 transition-colors hover:border-primary/50"
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onJumpToAnnotation(item)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-primary">
                    <span className="inline-flex size-4 items-center justify-center rounded-full bg-primary/15 text-[10px]">
                      {idx + 1}
                    </span>
                    <span className="truncate">{formatAnnotationTargetSummary(item)}</span>
                  </div>
                  <p className="mt-1.5 text-xs text-foreground whitespace-pre-wrap break-words">
                    {item.comment}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => onRemoveAnnotation(item.id)}
                  aria-label={t(
                    'auto.components.editor.presentation.removeAnnotation',
                    'Remove annotation'
                  )}
                  className="rounded p-1 text-muted-foreground opacity-70 hover:bg-destructive/10 hover:text-destructive hover:opacity-100"
                >
                  <Trash2 className="size-3" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {annotations.length > 0 ? (
        <div className="flex flex-col gap-2 border-t border-border p-2.5">
          <DropdownMenu open={sendOpen} onOpenChange={setSendOpen}>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="toolbar"
                data-testid="presentation-batch-send-btn"
                disabled={!worktreeId}
                className="w-full"
              >
                <Send className="size-3.5" />
                {t(
                  'auto.components.editor.presentation.sendAllToAgent',
                  'Send all ({{count}}) to Agent',
                  { count: annotations.length }
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[240px]">
              <Suspense fallback={null}>
                <ReviewNotesSendMenuContent
                  worktreeId={worktreeId}
                  groupId={worktreeId}
                  prompt={batchPrompt}
                  promptDelivery="submit-after-ready"
                  launchSource="notes_send"
                  onPromptDelivered={() => {
                    setSendOpen(false)
                    onClearAll()
                  }}
                />
              </Suspense>
            </DropdownMenuContent>
          </DropdownMenu>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="toolbar"
              variant="outline"
              onClick={() => void handleCopyPrompt()}
              className="flex-1"
            >
              <Copy className="size-3" />
              {t('auto.components.editor.presentation.copyPrompt', 'Copy prompt')}
            </Button>
            <Button type="button" size="toolbar" variant="ghost-destructive" onClick={onClearAll}>
              {t('auto.components.editor.presentation.clearAll', 'Clear')}
            </Button>
          </div>
        </div>
      ) : null}
    </aside>
  )
}
