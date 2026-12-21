import { annotationTrayRow } from '../../../../../../services/bw-share/src/annotation-tray-row.mjs'
import '../../../../../../services/bw-share/src/annotation-tray-row.css'
import { PrototypeReviewSubmitButton } from '@/workbench/pr-review-notifications/PrototypeReviewSubmitButton'
import { ImeTextarea } from '@/lib/text-input/ime/ime-text-field'
import { createElement, useState, type ReactNode } from 'react'
import {
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Copy,
  Image as ImageIcon,
  Pencil,
  Trash2
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { isScreenSubmitShortcut } from '@/lib/keyboard/screen-submit-shortcut'
import { useTranslate } from '@/i18n/use-translate'
import {
  getBrowserAnnotationPayloads,
  GRAB_BUDGET,
  type BrowserAnnotationIntent,
  type BrowserPageAnnotation
} from '../../../../../shared/browser/element-grab/browser-grab-types'
import { BROWSER_ANNOTATION_INTENT_OPTIONS } from '../describe-page/browser-annotation-geometry'
import { browserAnnotationCopyTooltip } from './delivery/BrowserAnnotationSendMenuContent'
import { BrowserAnnotationSendMenu } from './delivery/BrowserAnnotationSendMenu'
import { SendNotesSlot } from '@/components/editor/review-note-delivery/SendNotesButton'
import { useClearNotesConfirm } from '@/components/editor/review-note-delivery/notes-copy-clear'
import { browserAnnotationMatchesPageUrl } from './viewport/browser-annotation-page-url'
import { useBrowserAnnotationImages } from './delivery/use-browser-annotation-images'
import { BrowserAnnotationImageStrip } from './delivery/browser-annotation-image-strip'
import type { BrowserPageAnnotationTrayProps } from '../describe-page/browser-page-types'
import { useAnnotationTrayReveal } from './use-annotation-tray-reveal'

export function BrowserPageAnnotationTray({
  revealSignal = 0,
  onDismiss,
  placement,
  browserAnnotations,
  currentUrl,
  annotationTraySendOpen,
  handleAnnotationTraySendOpenChange,
  worktreeId,
  activeGroupId,
  browserAnnotationsPrompt,
  includePageDetails,
  handleIncludePageDetailsChange,
  handleBrowserAnnotationsSentToAgent,
  handleBrowserAnnotationsHandedOff,
  canSendBrowserAnnotations,
  handleCopyBrowserAnnotations,
  browserAnnotationsCopied,
  createBrowserAnnotationsClearRequest,
  sendableAnnotationCount,
  handleDeleteBrowserAnnotation,
  handleUpdateBrowserAnnotation,
  submitToHost
}: BrowserPageAnnotationTrayProps): React.JSX.Element {
  const t = useTranslate()
  const [editingAnnotationId, setEditingAnnotationId] = useState<string | null>(null)
  const [editComment, setEditComment] = useState('')
  const [editIntent, setEditIntent] = useState<BrowserAnnotationIntent>('change')
  const editImages = useBrowserAnnotationImages(worktreeId)
  const { expanded, setExpanded, headerRef } = useAnnotationTrayReveal(revealSignal)
  const clearConfirm = useClearNotesConfirm()
  const ToggleChevron = expanded ? ChevronDown : ChevronRight

  // Why: a delete or clear while a row is mid-edit must not leave edit state pointing at nothing.
  if (
    editingAnnotationId &&
    !browserAnnotations.some((annotation) => annotation.id === editingAnnotationId)
  ) {
    setEditingAnnotationId(null)
    editImages.resetImages()
  }

  const handleStartEdit = (annotation: BrowserPageAnnotation): void => {
    setEditingAnnotationId(annotation.id)
    setEditComment(annotation.comment)
    setEditIntent(annotation.intent)
    editImages.resetImages(annotation.imagePaths)
  }

  const handleCancelEdit = (): void => {
    setEditingAnnotationId(null)
    editImages.resetImages()
  }

  const canSaveEdit = Boolean(editComment.trim()) && !editImages.saving
  const handleSaveEdit = (): void => {
    if (!canSaveEdit || !editingAnnotationId) {
      return
    }
    handleUpdateBrowserAnnotation(
      editingAnnotationId,
      editComment.trim(),
      editIntent,
      editImages.imagePaths
    )
    handleCancelEdit()
  }

  return (
    <Collapsible asChild open={expanded} onOpenChange={setExpanded}>
      <div
        data-slot="browser-annotation-tray"
        onKeyDown={(event) => {
          // Opened from the palette's note count: Esc closes the list before it leaves the mode.
          if (
            event.key === 'Escape' &&
            onDismiss &&
            !event.nativeEvent.isComposing &&
            event.keyCode !== 229
          ) {
            event.preventDefault()
            event.stopPropagation()
            onDismiss()
          }
        }}
        className="absolute right-3 bottom-3 z-30 flex max-h-[45%] w-[min(20rem,calc(100%-1.5rem))] flex-col overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-[0_10px_24px_rgba(0,0,0,0.18)]"
        style={placement}
      >
        <div className="flex items-center gap-2 px-3 py-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <CollapsibleTrigger asChild>
                <button
                  ref={headerRef}
                  type="button"
                  className="flex min-h-6 min-w-0 cursor-pointer items-center gap-1.5 rounded-sm text-left text-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  <span className="truncate">
                    {t('auto.components.right.sidebar.SourceControl.cc474e0b8c', 'Notes')}
                  </span>
                  <ToggleChevron className="size-4 shrink-0 text-muted-foreground" />
                </button>
              </CollapsibleTrigger>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              {expanded
                ? t('browser.annotatePalette.collapseNotes', 'Collapse notes')
                : t('browser.annotatePalette.expandNotes', 'Expand notes')}
            </TooltipContent>
          </Tooltip>
          <SendNotesSlot className="justify-end">
            {/* In the annotate mode the palette's Send is the one Send. */}
            {onDismiss ? null : submitToHost ? (
              <PrototypeReviewSubmitButton submit={submitToHost} />
            ) : (
              <BrowserAnnotationSendMenu
                annotationCount={browserAnnotations.length}
                sendableCount={sendableAnnotationCount}
                open={annotationTraySendOpen}
                onOpenChange={handleAnnotationTraySendOpenChange}
                worktreeId={worktreeId}
                groupId={activeGroupId ?? worktreeId}
                prompt={browserAnnotationsPrompt}
                includePageDetails={includePageDetails}
                onIncludePageDetailsChange={handleIncludePageDetailsChange}
                onPromptDelivered={handleBrowserAnnotationsSentToAgent}
                onPromptHandedOff={handleBrowserAnnotationsHandedOff}
                canSendPrompt={canSendBrowserAnnotations}
                onCopy={handleCopyBrowserAnnotations}
                createClearRequest={createBrowserAnnotationsClearRequest}
              />
            )}
          </SendNotesSlot>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon-xs"
                variant="ghost"
                className="text-muted-foreground hover:text-foreground"
                onClick={handleCopyBrowserAnnotations}
                aria-label={browserAnnotationCopyTooltip(includePageDetails, t)}
              >
                {browserAnnotationsCopied ? (
                  <CircleCheck className="size-3.5" />
                ) : (
                  <Copy className="size-3.5" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              {browserAnnotationCopyTooltip(includePageDetails, t)}
            </TooltipContent>
          </Tooltip>
          {/* The palette's Send menu has no Clear, so annotate mode keeps it here. */}
          {onDismiss ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() => clearConfirm.requestClear(createBrowserAnnotationsClearRequest())}
                  aria-label={t('browser.annotatePalette.clearNotes', 'Clear notes')}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {t('browser.annotatePalette.clearNotes', 'Clear notes')}
              </TooltipContent>
            </Tooltip>
          ) : null}
          {clearConfirm.dialog}
        </div>
        {/* Why: stay mounted while collapsed so the list keeps its scroll position. */}
        <CollapsibleContent asChild forceMount>
          <div
            className="scrollbar-sleek min-h-0 flex-1 overflow-auto border-t border-border p-1.5"
            hidden={!expanded}
          >
            {browserAnnotations.map((annotation, index) => {
              const isEditing = annotation.id === editingAnnotationId
              const row = { rowProps: { key: annotation.id }, index }
              if (isEditing) {
                return annotationTrayRow<ReactNode, React.JSX.Element>(createElement, {
                  ...row,
                  editor: (
                    <div
                      data-slot="annotation-edit"
                      onKeyDown={(event) => {
                        // Why: useGrabMode's bail-out lets this reach any focused child; an image preview's portal only closes itself.
                        if (
                          event.key === 'Escape' &&
                          event.target instanceof Node &&
                          event.currentTarget.contains(event.target)
                        ) {
                          event.preventDefault()
                          event.stopPropagation()
                          handleCancelEdit()
                        }
                      }}
                    >
                      <ImeTextarea
                        value={editComment}
                        onChange={(event) => setEditComment(event.target.value)}
                        onPaste={editImages.handlePaste}
                        maxLength={GRAB_BUDGET.annotationCommentMaxLength}
                        autoFocus
                        aria-label={t(
                          'auto.components.browser.pane.BrowserPane.d2a7092e6e',
                          'Annotation comment'
                        )}
                        onKeyDown={(event) => {
                          if (isScreenSubmitShortcut(event)) {
                            event.preventDefault()
                            event.stopPropagation()
                            handleSaveEdit()
                          }
                        }}
                      />
                      <BrowserAnnotationImageStrip
                        images={editImages.images}
                        onRemove={editImages.removeImage}
                      />
                      <ToggleGroup
                        onKeyDown={(event) => {
                          if (isScreenSubmitShortcut(event)) {
                            event.preventDefault()
                            event.stopPropagation()
                            handleSaveEdit()
                          }
                        }}
                        type="single"
                        size="sm"
                        variant="outline"
                        value={editIntent}
                        onValueChange={(value) => {
                          if (value) {
                            setEditIntent(value as BrowserAnnotationIntent)
                          }
                        }}
                        data-annotation-intents=""
                        className="mt-1.5 h-7 w-full [&_[data-slot=toggle-group-item]]:h-7 [&_[data-slot=toggle-group-item]]:flex-1 [&_[data-slot=toggle-group-item]]:px-1.5"
                        aria-label={t(
                          'auto.components.browser.pane.annotate.browser.page.annotation.tray.449d2c2629',
                          'Annotation intent'
                        )}
                      >
                        {BROWSER_ANNOTATION_INTENT_OPTIONS.map((option) => {
                          const Icon = option.icon
                          return (
                            <ToggleGroupItem
                              key={option.value}
                              value={option.value}
                              title={option.label}
                              aria-label={option.label}
                              className="gap-1 text-[11px] data-[state=on]:border-foreground/20 data-[state=on]:bg-foreground/10 data-[state=on]:text-foreground data-[state=on]:shadow-xs data-[state=on]:hover:bg-foreground/15 data-[state=on]:hover:text-foreground"
                            >
                              <Icon className="size-3" />
                              <span>{option.label}</span>
                            </ToggleGroupItem>
                          )
                        })}
                      </ToggleGroup>
                      <div data-slot="annotation-edit-buttons">
                        <Button size="xs" variant="ghost" onClick={handleCancelEdit}>
                          {t(
                            'auto.components.browser.pane.annotate.browser.page.annotation.tray.024467ceac',
                            'Cancel'
                          )}
                        </Button>
                        <Button size="xs" disabled={!canSaveEdit} onClick={handleSaveEdit}>
                          {t(
                            'auto.components.browser.pane.annotate.browser.page.annotation.tray.c16f932cb3',
                            'Save'
                          )}
                        </Button>
                      </div>
                    </div>
                  )
                })
              }

              const intentLabel =
                BROWSER_ANNOTATION_INTENT_OPTIONS.find(
                  (option) => option.value === annotation.intent
                )?.label ?? annotation.intent
              return annotationTrayRow<ReactNode, React.JSX.Element>(createElement, {
                ...row,
                title: (() => {
                  const targets = getBrowserAnnotationPayloads(annotation)
                  if (targets.length === 1) {
                    return (
                      <div className="truncate font-medium text-foreground">
                        {annotation.payload.target.accessibility.accessibleName ||
                          annotation.payload.target.textSnippet ||
                          annotation.payload.target.tagName}
                      </div>
                    )
                  }
                  return (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="font-medium text-foreground">
                        {t('browser.annotateTray.elementCount', '{{count}} elements', {
                          count: targets.length
                        })}
                      </span>
                      {targets.slice(0, 3).map((item, targetIndex) => (
                        <span
                          key={`${annotation.id}-${targetIndex}`}
                          title={item.target.selector}
                          className="inline-flex max-w-28 items-center gap-1 truncate rounded bg-muted px-1 py-0.5 font-mono text-3xs text-muted-foreground"
                        >
                          {item.target.tagName}
                        </span>
                      ))}
                      {targets.length > 3 ? (
                        <span className="text-3xs text-muted-foreground">
                          +{targets.length - 3}
                        </span>
                      ) : null}
                    </div>
                  )
                })(),
                comment: annotation.comment,
                meta: (
                  <>
                    <span>
                      {annotation.author ? `${annotation.author} · ${intentLabel}` : intentLabel}
                    </span>
                    {annotation.imagePaths?.length ? (
                      <span className="flex items-center gap-0.5">
                        <ImageIcon className="size-3" />
                        {annotation.imagePaths.length}
                      </span>
                    ) : null}
                    {currentUrl !== undefined &&
                    !browserAnnotationMatchesPageUrl(
                      annotation.payload.page.sanitizedUrl,
                      currentUrl
                    ) ? (
                      <span className="truncate" title={annotation.payload.page.sanitizedUrl}>
                        {annotation.payload.page.sanitizedUrl}
                      </span>
                    ) : null}
                  </>
                ),
                actions: (
                  <>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      onClick={() => handleStartEdit(annotation)}
                      aria-label={t(
                        'auto.components.browser.pane.annotate.browser.page.annotation.tray.09a7c1df70',
                        'Edit annotation {{value0}}',
                        { value0: index + 1 }
                      )}
                    >
                      <Pencil className="size-3" />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      onClick={() => handleDeleteBrowserAnnotation(annotation.id)}
                      aria-label={t(
                        'auto.components.browser.pane.BrowserPane.f2d0c22d67',
                        'Delete annotation {{value0}}',
                        { value0: index + 1 }
                      )}
                    >
                      <Trash2 className="size-3" />
                    </Button>
                  </>
                )
              })
            })}
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  )
}
