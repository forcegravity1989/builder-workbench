import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  FileText,
  Loader2,
  Maximize2,
  MessageSquare,
  RotateCcw,
  Sparkles,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { readRuntimeFileBytes } from '@/runtime/files/reads/runtime-paged-file-read'
import { isClientLocalRuntimeFile } from '@/runtime/files/reads/runtime-file-default-app-open'
import { useAppStateValue } from '@/store/retained-views/app-state-view'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { parsePptxBytes } from '../../../../../shared/presentation/pptx-ooxml-parser'
import {
  PRESENTATION_MAX_BYTES,
  resolvePresentationSettings,
  type ParsedPresentation,
  type PresentationAnnotation,
  type PresentationAnnotationTarget,
  type PresentationGlobalSettings,
  type PresentationRenderMode
} from '../../../../../shared/presentation/presentation-types'
import { BinaryFileDefaultAppButton } from '../document-media/BinaryFileDefaultAppButton'
import type { FileContent } from '../loading/editor-panel-content-types'
import { PresentationAnnotationDrawer } from './PresentationAnnotationDrawer'
import { PresentationSlideStage } from './PresentationSlideStage'
import { PresentationThumbnailRail } from './PresentationThumbnailRail'

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; presentation: ParsedPresentation }
  | { status: 'error'; message: string }

type OfficeHdState =
  | { status: 'idle' }
  | { status: 'converting' }
  | { status: 'ready'; pdfBase64: string; engine: 'powerpoint' | 'wps'; cached: boolean }
  | { status: 'unavailable'; reason: string }

type PresentationViewerProps = {
  file: OpenFile
  fileContent: FileContent
  onReload: () => void
  settingsOverride?: Partial<PresentationGlobalSettings>
}

const MIN_ZOOM = 0.5
const MAX_ZOOM = 2.5
const ZOOM_STEP = 0.15

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
}

export default function PresentationViewer({
  file,
  fileContent,
  onReload,
  settingsOverride
}: PresentationViewerProps): React.JSX.Element {
  const t = useTranslate()
  const storeSettings = useAppStateValue((s) => s.settings)
  const resolvedSettings = resolvePresentationSettings(settingsOverride ?? storeSettings)
  const defaultRenderMode = resolvedSettings.presentationDefaultRenderMode
  const defaultShowHotspots = resolvedSettings.presentationShowHotspotsByDefault

  const viewportRef = useRef<HTMLDivElement | null>(null)
  const [loadState, setLoadState] = useState<LoadState>({ status: 'loading' })
  const [activeIndex, setActiveIndex] = useState(0)
  const [zoomMode, setZoomMode] = useState<'fit' | 'manual'>('fit')
  const [manualZoom, setManualZoom] = useState(1)
  const [viewportSize, setViewportSize] = useState({ width: 960, height: 600 })
  const [hotspotsOverride, setHotspotsOverride] = useState<boolean | null>(null)
  const [showNotes, setShowNotes] = useState(false)
  const [showDrawer, setShowDrawer] = useState(false)
  const [annotations, setAnnotations] = useState<PresentationAnnotation[]>([])
  const [highlightedShapeId, setHighlightedShapeId] = useState<string | null>(null)
  const [renderModeOverride, setRenderModeOverride] = useState<PresentationRenderMode | null>(null)
  const [officeHdState, setOfficeHdState] = useState<OfficeHdState>({ status: 'idle' })

  const hotspotsEnabled = hotspotsOverride ?? defaultShowHotspots
  const renderMode = renderModeOverride ?? defaultRenderMode

  const byteSource = fileContent.byteSource
  const isLocalFile = byteSource ? isClientLocalRuntimeFile(byteSource) : false

  useEffect(() => {
    if (!byteSource) {
      setLoadState({
        status: 'error',
        message: translate(
          'auto.components.editor.presentation.noByteSource',
          'Cannot read presentation bytes: this file source does not support binary paging.'
        )
      })
      return
    }
    let cancelled = false
    setLoadState({ status: 'loading' })
    setOfficeHdState({ status: 'idle' })
    setRenderModeOverride(null)

    void readRuntimeFileBytes(byteSource, PRESENTATION_MAX_BYTES)
      .then((read) => {
        if (cancelled) {
          return
        }
        if (read.kind === 'too_large') {
          const mb = (read.size / (1024 * 1024)).toFixed(1)
          setLoadState({
            status: 'error',
            message: translate(
              'auto.components.editor.presentation.fileTooLarge',
              'Presentation is {{sizeMb}} MB, exceeding the 30 MB built-in preview limit. Open it with the default app instead.',
              { sizeMb: mb }
            )
          })
          return
        }
        if (read.kind !== 'ok') {
          setLoadState({
            status: 'error',
            message: translate(
              'auto.components.editor.presentation.hostUnsupported',
              'This host cannot stream binary bytes for this presentation. Try downloading and opening with the default app.'
            )
          })
          return
        }
        const parsed = parsePptxBytes(read.bytes)
        if (!parsed.ok) {
          setLoadState({ status: 'error', message: parsed.message })
          return
        }
        setLoadState({ status: 'ready', presentation: parsed.presentation })
        setActiveIndex((prev) => Math.min(prev, Math.max(0, parsed.presentation.slides.length - 1)))
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          const detail = error instanceof Error ? error.message : String(error)
          setLoadState({
            status: 'error',
            message: translate(
              'auto.components.editor.presentation.readFailed',
              'Failed to read presentation: {{detail}}',
              { detail }
            )
          })
        }
      })

    return () => {
      cancelled = true
    }
  }, [byteSource, fileContent])

  useEffect(() => {
    const el = viewportRef.current
    if (!el) {
      return
    }
    const update = (): void => {
      setViewportSize({ width: el.clientWidth, height: el.clientHeight })
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [loadState.status, showDrawer, showNotes])

  const presentation = loadState.status === 'ready' ? loadState.presentation : null
  const totalSlides = presentation?.slides.length ?? 0
  const currentSlide = presentation?.slides[activeIndex] ?? null

  useEffect(() => {
    if (totalSlides <= 1) {
      return
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (isEditableElement(event.target)) {
        return
      }
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === 'PageDown') {
        event.preventDefault()
        setActiveIndex((prev) => Math.min(totalSlides - 1, prev + 1))
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp' || event.key === 'PageUp') {
        event.preventDefault()
        setActiveIndex((prev) => Math.max(0, prev - 1))
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [totalSlides])

  const triggerOfficeHdUpgrade = useCallback(async () => {
    if (!isLocalFile) {
      setOfficeHdState({
        status: 'unavailable',
        reason: translate(
          'auto.components.editor.presentation.remoteHostNoOffice',
          'This file is on a remote host; local Office conversion is skipped and built-in preview stays active.'
        )
      })
      return
    }
    const api = window.api?.presentation
    if (!api) {
      setOfficeHdState({
        status: 'unavailable',
        reason: translate(
          'auto.components.editor.presentation.officeApiUnavailable',
          'Local Office conversion bridge is unavailable in this environment; built-in preview stays active.'
        )
      })
      return
    }
    setOfficeHdState({ status: 'converting' })
    try {
      const result = await api.convertToPdf(file.filePath)
      if (result.ok) {
        setOfficeHdState({
          status: 'ready',
          pdfBase64: result.pdfBase64,
          engine: result.engine,
          cached: result.cached
        })
      } else {
        setOfficeHdState({ status: 'unavailable', reason: result.reason })
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      setOfficeHdState({
        status: 'unavailable',
        reason: translate(
          'auto.components.editor.presentation.officeConvertError',
          'Local Office HD conversion failed ({{detail}}); built-in preview stays active.',
          { detail }
        )
      })
    }
  }, [file.filePath, isLocalFile])

  const handleSwitchRenderMode = (nextMode: PresentationRenderMode): void => {
    setRenderModeOverride(nextMode)
    if (nextMode === 'office-hd' && officeHdState.status !== 'ready') {
      void triggerOfficeHdUpgrade()
    }
  }

  useEffect(() => {
    if (
      loadState.status === 'ready' &&
      renderMode === 'office-hd' &&
      officeHdState.status === 'idle'
    ) {
      void triggerOfficeHdUpgrade()
    }
  }, [loadState.status, officeHdState.status, renderMode, triggerOfficeHdUpgrade])

  const annotationCountBySlide = useMemo(() => {
    const counts = new Map<number, number>()
    for (const note of annotations) {
      counts.set(note.slideNumber, (counts.get(note.slideNumber) ?? 0) + 1)
    }
    return counts
  }, [annotations])

  const currentSlideAnnotations = useMemo(
    () =>
      currentSlide
        ? annotations.filter((note) => note.slideNumber === currentSlide.slideNumber)
        : [],
    [annotations, currentSlide]
  )

  const fitScale = useMemo(() => {
    if (!presentation) {
      return 1
    }
    const padX = 48
    const padY = 48
    const availW = Math.max(240, viewportSize.width - padX)
    const availH = Math.max(180, viewportSize.height - padY)
    return Math.min(availW / presentation.slideWidthPt, availH / presentation.slideHeightPt, 1.5)
  }, [presentation, viewportSize.height, viewportSize.width])

  const effectiveScale = zoomMode === 'fit' ? fitScale : manualZoom

  const handlePdfRenderError = useCallback((reason: string) => {
    setOfficeHdState({ status: 'unavailable', reason })
  }, [])

  const handleAddAnnotation = useCallback(
    (target: PresentationAnnotationTarget, comment: string) => {
      if (!currentSlide) {
        return
      }
      const next: PresentationAnnotation = {
        id: `ppt-note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        slideNumber: currentSlide.slideNumber,
        target,
        comment,
        createdAt: Date.now()
      }
      setAnnotations((prev) => [...prev, next])
      setShowDrawer(true)
    },
    [currentSlide]
  )

  const handleJumpToAnnotation = useCallback(
    (annotation: PresentationAnnotation) => {
      if (!presentation) {
        return
      }
      const idx = presentation.slides.findIndex((s) => s.slideNumber === annotation.slideNumber)
      if (idx !== -1) {
        setActiveIndex(idx)
      }
      if (annotation.target.kind === 'shape') {
        setHighlightedShapeId(annotation.target.shapeId)
        window.setTimeout(() => {
          setHighlightedShapeId((curr) =>
            curr === (annotation.target.kind === 'shape' ? annotation.target.shapeId : null)
              ? null
              : curr
          )
        }, 1800)
      }
    },
    [presentation]
  )

  if (loadState.status === 'loading') {
    return (
      <div
        data-testid="presentation-loading"
        className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground"
      >
        <Loader2 className="size-5 animate-spin text-primary" />
        <span>{t('auto.components.editor.presentation.loading', 'Parsing presentation…')}</span>
      </div>
    )
  }

  if (loadState.status === 'error') {
    return (
      <div
        data-testid="presentation-error"
        className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center"
      >
        <div className="flex max-w-lg flex-col items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-5">
          <AlertCircle className="size-6 text-destructive" />
          <p className="text-sm font-medium text-foreground" role="alert">
            {loadState.message}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" size="toolbar" variant="outline" onClick={onReload}>
            <RotateCcw className="size-3.5" />
            {t('auto.components.editor.presentation.retry', 'Retry')}
          </Button>
          {byteSource ? <BinaryFileDefaultAppButton source={byteSource} /> : null}
        </div>
      </div>
    )
  }

  const activePdfBase64 =
    renderMode === 'office-hd' && officeHdState.status === 'ready' ? officeHdState.pdfBase64 : null

  return (
    <div
      data-testid="presentation-viewer"
      className="flex h-full min-h-0 flex-col bg-background text-foreground"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card/80 px-3 py-1.5">
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="icon-toolbar"
            variant="ghost"
            data-testid="presentation-prev-slide"
            disabled={activeIndex <= 0}
            onClick={() => setActiveIndex((prev) => Math.max(0, prev - 1))}
            title={t('auto.components.editor.presentation.prevSlide', 'Previous slide')}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <span
            data-testid="presentation-page-indicator"
            className="min-w-[54px] text-center text-xs font-medium tabular-nums text-foreground"
          >
            {activeIndex + 1} / {totalSlides}
          </span>
          <Button
            type="button"
            size="icon-toolbar"
            variant="ghost"
            data-testid="presentation-next-slide"
            disabled={activeIndex >= totalSlides - 1}
            onClick={() => setActiveIndex((prev) => Math.min(totalSlides - 1, prev + 1))}
            title={t('auto.components.editor.presentation.nextSlide', 'Next slide')}
          >
            <ChevronRight className="size-4" />
          </Button>

          <div className="mx-1 h-4 w-px bg-border" />

          <Button
            type="button"
            size="icon-toolbar"
            variant="ghost"
            data-testid="presentation-zoom-out"
            onClick={() => {
              setZoomMode('manual')
              setManualZoom(Math.max(MIN_ZOOM, Number((effectiveScale - ZOOM_STEP).toFixed(2))))
            }}
            title={t('auto.components.editor.presentation.zoomOut', 'Zoom out')}
          >
            <ZoomOut className="size-3.5" />
          </Button>
          <span
            data-testid="presentation-zoom-label"
            className="min-w-[44px] text-center text-xs tabular-nums text-muted-foreground"
          >
            {Math.round(effectiveScale * 100)}%
          </span>
          <Button
            type="button"
            size="icon-toolbar"
            variant="ghost"
            data-testid="presentation-zoom-in"
            onClick={() => {
              setZoomMode('manual')
              setManualZoom(Math.min(MAX_ZOOM, Number((effectiveScale + ZOOM_STEP).toFixed(2))))
            }}
            title={t('auto.components.editor.presentation.zoomIn', 'Zoom in')}
          >
            <ZoomIn className="size-3.5" />
          </Button>
          <Button
            type="button"
            size="toolbar"
            variant={zoomMode === 'fit' ? 'secondary' : 'ghost'}
            data-testid="presentation-zoom-fit"
            onClick={() => setZoomMode('fit')}
            title={t('auto.components.editor.presentation.fitWindow', 'Fit to window')}
          >
            <Maximize2 className="size-3" />
            {t('auto.components.editor.presentation.fit', 'Fit')}
          </Button>
        </div>

        <div className="flex items-center gap-1.5">
          <div
            role="group"
            aria-label={t('auto.components.editor.presentation.renderModeGroup', 'Render mode')}
            className="inline-flex items-center rounded-md border border-border bg-muted/40 p-0.5"
          >
            <button
              type="button"
              data-testid="presentation-mode-fast"
              onClick={() => handleSwitchRenderMode('fast')}
              className={cn(
                'rounded px-2 py-0.5 text-xs font-medium transition-colors',
                renderMode === 'fast'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {t('auto.components.editor.presentation.fastPreview', 'Fast preview')}
            </button>
            <button
              type="button"
              data-testid="presentation-mode-office-hd"
              onClick={() => handleSwitchRenderMode('office-hd')}
              className={cn(
                'inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium transition-colors',
                renderMode === 'office-hd'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {officeHdState.status === 'converting' ? (
                <Loader2 className="size-3 animate-spin" />
              ) : (
                <Sparkles className="size-3" />
              )}
              {t('auto.components.editor.presentation.officeHd', 'Office HD')}
            </button>
          </div>

          <Button
            type="button"
            size="toolbar"
            variant={hotspotsEnabled ? 'secondary' : 'ghost'}
            data-testid="presentation-hotspot-toggle"
            onClick={() => setHotspotsOverride(!hotspotsEnabled)}
          >
            <Crosshair className="size-3.5" />
            {t('auto.components.editor.presentation.hotspots', 'Hotspots')}
          </Button>

          <Button
            type="button"
            size="toolbar"
            variant={showNotes ? 'secondary' : 'ghost'}
            onClick={() => setShowNotes((prev) => !prev)}
          >
            <FileText className="size-3.5" />
            {t('auto.components.editor.presentation.notes', 'Notes')}
          </Button>

          <Button
            type="button"
            size="toolbar"
            variant={showDrawer ? 'secondary' : 'outline'}
            data-testid="presentation-drawer-toggle"
            onClick={() => setShowDrawer((prev) => !prev)}
          >
            <MessageSquare className="size-3.5" />
            {annotations.length > 0
              ? t(
                  'auto.components.editor.presentation.annotationsWithCount',
                  'Annotations ({{count}})',
                  { count: annotations.length }
                )
              : t('auto.components.editor.presentation.annotations', 'Annotations')}
          </Button>
        </div>
      </div>

      {renderMode === 'office-hd' && officeHdState.status === 'unavailable' ? (
        <div
          data-testid="presentation-office-fallback-banner"
          role="status"
          className="flex items-center justify-between border-b border-border bg-muted/60 px-3 py-1 text-xs text-status-warning-foreground"
        >
          <span>{officeHdState.reason}</span>
          <button
            type="button"
            onClick={() => setRenderModeOverride('fast')}
            className="ml-3 shrink-0 underline hover:no-underline"
          >
            {t('auto.components.editor.presentation.switchToFast', 'Back to fast preview')}
          </button>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1">
        {presentation ? (
          <PresentationThumbnailRail
            slides={presentation.slides}
            slideWidthPt={presentation.slideWidthPt}
            slideHeightPt={presentation.slideHeightPt}
            activeIndex={activeIndex}
            annotationCountBySlide={annotationCountBySlide}
            onSelectSlide={setActiveIndex}
          />
        ) : null}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div
            ref={viewportRef}
            className="flex min-h-0 flex-1 items-center justify-center overflow-auto scrollbar-sleek bg-muted/30 p-6"
          >
            {presentation && currentSlide ? (
              <PresentationSlideStage
                filePath={file.filePath}
                fileHash={presentation.fileHash}
                worktreeId={file.worktreeId}
                slide={currentSlide}
                slideWidthPt={presentation.slideWidthPt}
                slideHeightPt={presentation.slideHeightPt}
                scale={effectiveScale}
                hotspotsEnabled={hotspotsEnabled}
                pdfBase64={activePdfBase64}
                slideAnnotations={currentSlideAnnotations}
                highlightedShapeId={highlightedShapeId}
                onAddAnnotation={handleAddAnnotation}
                onPdfRenderError={handlePdfRenderError}
              />
            ) : null}
          </div>

          {showNotes && currentSlide ? (
            <div className="max-h-32 overflow-y-auto scrollbar-sleek border-t border-border bg-card px-4 py-2 text-xs text-muted-foreground">
              <div className="mb-1 font-semibold text-foreground">
                {t(
                  'auto.components.editor.presentation.speakerNotesHeader',
                  'Slide {{slideNumber}} · Speaker notes',
                  { slideNumber: currentSlide.slideNumber }
                )}
              </div>
              <p className="whitespace-pre-wrap">
                {currentSlide.notesText ||
                  t(
                    'auto.components.editor.presentation.noSpeakerNotes',
                    'No speaker notes on this slide'
                  )}
              </p>
            </div>
          ) : null}
        </div>

        {showDrawer && presentation ? (
          <PresentationAnnotationDrawer
            filePath={file.filePath}
            fileHash={presentation.fileHash}
            worktreeId={file.worktreeId}
            annotations={annotations}
            onJumpToAnnotation={handleJumpToAnnotation}
            onRemoveAnnotation={(id) =>
              setAnnotations((prev) => prev.filter((item) => item.id !== id))
            }
            onClearAll={() => setAnnotations([])}
            onClose={() => setShowDrawer(false)}
          />
        ) : null}
      </div>
    </div>
  )
}
