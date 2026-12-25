import React, { useCallback, useRef, useState } from 'react'
import {
  hitTestSlidePoint,
  hitTestSlideRegion
} from '../../../../../shared/presentation/pptx-hit-test'
import type {
  ParsedSlide,
  PresentationAnnotation,
  PresentationAnnotationTarget,
  SlideRectPt,
  SlideShape
} from '../../../../../shared/presentation/presentation-types'
import { cn } from '@/lib/class-names'
import { SlidePdfLayer } from './SlidePdfLayer'
import { SlideSvgCanvas } from './SlideSvgCanvas'
import { PresentationAnnotationPopover } from './PresentationAnnotationPopover'

type PresentationSlideStageProps = {
  filePath: string
  fileHash: string
  worktreeId: string
  slide: ParsedSlide
  slideWidthPt: number
  slideHeightPt: number
  scale: number
  hotspotsEnabled: boolean
  pdfBase64: string | null
  slideAnnotations: readonly PresentationAnnotation[]
  highlightedShapeId: string | null
  onAddAnnotation: (target: PresentationAnnotationTarget, comment: string) => void
  onPdfRenderError?: (reason: string) => void
}

type PendingDraft = {
  slideNumber: number
  target: PresentationAnnotationTarget
  anchorPct: { x: number; y: number }
}

type DragBox = {
  slideNumber: number
  startX: number
  startY: number
  currentX: number
  currentY: number
}

type HoveredShapeState = {
  slideNumber: number
  shape: SlideShape
}

export function PresentationSlideStage({
  filePath,
  fileHash,
  worktreeId,
  slide,
  slideWidthPt,
  slideHeightPt,
  scale,
  hotspotsEnabled,
  pdfBase64,
  slideAnnotations,
  highlightedShapeId,
  onAddAnnotation,
  onPdfRenderError
}: PresentationSlideStageProps): React.JSX.Element {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const [hoveredShapeState, setHoveredShapeState] = useState<HoveredShapeState | null>(null)
  const [pendingDraftState, setPendingDraftState] = useState<PendingDraft | null>(null)
  const [dragBoxState, setDragBoxState] = useState<DragBox | null>(null)

  const hoveredShape =
    hoveredShapeState?.slideNumber === slide.slideNumber ? hoveredShapeState.shape : null
  const pendingDraft =
    pendingDraftState?.slideNumber === slide.slideNumber ? pendingDraftState : null
  const dragBox = dragBoxState?.slideNumber === slide.slideNumber ? dragBoxState : null

  const widthPx = Math.max(1, slideWidthPt * scale)
  const heightPx = Math.max(1, slideHeightPt * scale)

  const clientToPt = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } | null => {
      const el = stageRef.current
      if (!el) {
        return null
      }
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) {
        return null
      }
      const x = Math.min(Math.max(0, clientX - rect.left), rect.width)
      const y = Math.min(Math.max(0, clientY - rect.top), rect.height)
      return {
        x: (x / rect.width) * slideWidthPt,
        y: (y / rect.height) * slideHeightPt
      }
    },
    [slideHeightPt, slideWidthPt]
  )

  const handleMouseMove = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (!hotspotsEnabled) {
      return
    }
    const pt = clientToPt(event.clientX, event.clientY)
    if (!pt) {
      return
    }
    if (dragBox) {
      setDragBoxState((prev) =>
        prev && prev.slideNumber === slide.slideNumber
          ? { ...prev, currentX: pt.x, currentY: pt.y }
          : null
      )
      return
    }
    const hit = hitTestSlidePoint(slide.shapes, pt, slideWidthPt, slideHeightPt)
    setHoveredShapeState(hit ? { slideNumber: slide.slideNumber, shape: hit } : null)
  }

  const handleMouseDown = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (!hotspotsEnabled || event.button !== 0) {
      return
    }
    const pt = clientToPt(event.clientX, event.clientY)
    if (!pt) {
      return
    }
    setDragBoxState({
      slideNumber: slide.slideNumber,
      startX: pt.x,
      startY: pt.y,
      currentX: pt.x,
      currentY: pt.y
    })
  }

  const handleMouseUp = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (!hotspotsEnabled || !dragBox) {
      return
    }
    const pt = clientToPt(event.clientX, event.clientY) ?? {
      x: dragBox.currentX,
      y: dragBox.currentY
    }
    const dx = Math.abs(pt.x - dragBox.startX)
    const dy = Math.abs(pt.y - dragBox.startY)
    setDragBoxState(null)

    if (dx >= 12 && dy >= 12) {
      const regionRect: SlideRectPt = {
        x: Math.min(dragBox.startX, pt.x),
        y: Math.min(dragBox.startY, pt.y),
        w: dx,
        h: dy
      }
      const candidates = hitTestSlideRegion(slide.shapes, regionRect, slideWidthPt, slideHeightPt)
      setPendingDraftState({
        slideNumber: slide.slideNumber,
        target: { kind: 'region', rect: regionRect, candidates },
        anchorPct: {
          x: ((regionRect.x + regionRect.w) / slideWidthPt) * 100,
          y: (regionRect.y / slideHeightPt) * 100
        }
      })
      return
    }

    const hit = hitTestSlidePoint(slide.shapes, pt, slideWidthPt, slideHeightPt)
    if (!hit) {
      setPendingDraftState(null)
      return
    }
    setPendingDraftState({
      slideNumber: slide.slideNumber,
      target: {
        kind: 'shape',
        shapeId: hit.id,
        shapeName: hit.name,
        shapeKind: hit.kind,
        rect: hit.rect,
        textSummary: hit.textSummary
      },
      anchorPct: {
        x: ((hit.rect.x + hit.rect.w * 0.6) / slideWidthPt) * 100,
        y: ((hit.rect.y + hit.rect.h * 0.4) / slideHeightPt) * 100
      }
    })
  }

  const handleSelectCandidate = (candidateIndex: number): void => {
    if (!pendingDraft || pendingDraft.target.kind !== 'region') {
      return
    }
    const candidate = pendingDraft.target.candidates[candidateIndex]
    if (!candidate) {
      return
    }
    setPendingDraftState({
      slideNumber: slide.slideNumber,
      target: {
        kind: 'shape',
        shapeId: candidate.shapeId,
        shapeName: candidate.shapeName,
        shapeKind: candidate.shapeKind,
        rect: candidate.rect,
        textSummary: candidate.textSummary
      },
      anchorPct: pendingDraft.anchorPct
    })
  }

  const selectedRect = pendingDraft?.target.rect ?? null
  const selectedShapeId = pendingDraft?.target.kind === 'shape' ? pendingDraft.target.shapeId : null

  return (
    <div
      ref={stageRef}
      data-testid="presentation-slide-stage"
      onMouseMove={handleMouseMove}
      onMouseDown={handleMouseDown}
      onMouseUp={handleMouseUp}
      onMouseLeave={() => {
        setHoveredShapeState(null)
        if (dragBox) {
          setDragBoxState(null)
        }
      }}
      className={cn(
        'relative rounded-md border border-border/90 bg-background shadow-lg',
        hotspotsEnabled && 'cursor-crosshair'
      )}
      style={{ width: `${widthPx}px`, height: `${heightPx}px` }}
    >
      {pdfBase64 ? (
        <SlidePdfLayer
          pdfBase64={pdfBase64}
          slideNumber={slide.slideNumber}
          widthPx={widthPx}
          heightPx={heightPx}
          onRenderError={onPdfRenderError}
        />
      ) : (
        <SlideSvgCanvas
          slide={slide}
          slideWidthPt={slideWidthPt}
          slideHeightPt={slideHeightPt}
          scale={scale}
        />
      )}

      {hotspotsEnabled ? (
        <div
          data-testid="presentation-hotspot-layer"
          className="pointer-events-none absolute inset-0 z-20"
        >
          {hoveredShape && hoveredShape.id !== selectedShapeId ? (
            <div
              data-testid={`presentation-hover-hotspot-${hoveredShape.id}`}
              className="absolute rounded-[2px] border-2 border-primary/80 bg-primary/10 transition-all duration-75"
              style={{
                left: `${(hoveredShape.rect.x / slideWidthPt) * 100}%`,
                top: `${(hoveredShape.rect.y / slideHeightPt) * 100}%`,
                width: `${(hoveredShape.rect.w / slideWidthPt) * 100}%`,
                height: `${(hoveredShape.rect.h / slideHeightPt) * 100}%`
              }}
            >
              <span className="absolute -top-5 left-0 max-w-[220px] truncate rounded bg-primary px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground shadow">
                #{hoveredShape.id} · {hoveredShape.name}
              </span>
            </div>
          ) : null}

          {selectedRect ? (
            <div
              className="absolute rounded-[2px] border-2 border-primary bg-primary/12"
              style={{
                left: `${(selectedRect.x / slideWidthPt) * 100}%`,
                top: `${(selectedRect.y / slideHeightPt) * 100}%`,
                width: `${(selectedRect.w / slideWidthPt) * 100}%`,
                height: `${(selectedRect.h / slideHeightPt) * 100}%`
              }}
            />
          ) : null}

          {highlightedShapeId
            ? slide.shapes
                .filter((shape) => shape.id === highlightedShapeId)
                .map((shape) => (
                  <div
                    key={shape.id}
                    className="absolute rounded-[2px] border-2 border-ring bg-ring/15 animate-pulse"
                    style={{
                      left: `${(shape.rect.x / slideWidthPt) * 100}%`,
                      top: `${(shape.rect.y / slideHeightPt) * 100}%`,
                      width: `${(shape.rect.w / slideWidthPt) * 100}%`,
                      height: `${(shape.rect.h / slideHeightPt) * 100}%`
                    }}
                  />
                ))
            : null}

          {dragBox ? (
            <div
              className="absolute border-2 border-dashed border-primary bg-primary/10"
              style={{
                left: `${(Math.min(dragBox.startX, dragBox.currentX) / slideWidthPt) * 100}%`,
                top: `${(Math.min(dragBox.startY, dragBox.currentY) / slideHeightPt) * 100}%`,
                width: `${(Math.abs(dragBox.currentX - dragBox.startX) / slideWidthPt) * 100}%`,
                height: `${(Math.abs(dragBox.currentY - dragBox.startY) / slideHeightPt) * 100}%`
              }}
            />
          ) : null}

          {slideAnnotations.map((note, idx) => {
            const rect = note.target.rect
            return (
              <div
                key={note.id}
                className="absolute flex size-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-background bg-primary text-[10px] font-bold text-primary-foreground shadow"
                style={{
                  left: `${(rect.x / slideWidthPt) * 100}%`,
                  top: `${(rect.y / slideHeightPt) * 100}%`
                }}
              >
                {idx + 1}
              </div>
            )
          })}
        </div>
      ) : null}

      {pendingDraft ? (
        <PresentationAnnotationPopover
          filePath={filePath}
          fileHash={fileHash}
          worktreeId={worktreeId}
          slideNumber={slide.slideNumber}
          target={pendingDraft.target}
          anchorPct={pendingDraft.anchorPct}
          onSelectCandidate={handleSelectCandidate}
          onAddAnnotation={(comment) => {
            onAddAnnotation(pendingDraft.target, comment)
          }}
          onClose={() => setPendingDraftState(null)}
        />
      ) : null}
    </div>
  )
}
