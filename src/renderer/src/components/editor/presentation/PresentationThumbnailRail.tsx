import React from 'react'
import { MessageSquare } from 'lucide-react'
import type { ParsedSlide } from '../../../../../shared/presentation/presentation-types'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { SlideSvgCanvas } from './SlideSvgCanvas'

type PresentationThumbnailRailProps = {
  slides: readonly ParsedSlide[]
  slideWidthPt: number
  slideHeightPt: number
  activeIndex: number
  annotationCountBySlide: ReadonlyMap<number, number>
  onSelectSlide: (index: number) => void
}

const THUMB_WIDTH_PX = 148

export function PresentationThumbnailRail({
  slides,
  slideWidthPt,
  slideHeightPt,
  activeIndex,
  annotationCountBySlide,
  onSelectSlide
}: PresentationThumbnailRailProps): React.JSX.Element {
  const t = useTranslate()
  const thumbScale = THUMB_WIDTH_PX / Math.max(1, slideWidthPt)

  return (
    <aside
      aria-label={t('auto.components.editor.presentation.thumbnailRailLabel', 'Slide thumbnails')}
      data-testid="presentation-thumbnail-rail"
      className="flex w-[184px] shrink-0 flex-col gap-2.5 overflow-y-auto scrollbar-sleek border-r border-border bg-muted/25 p-2.5"
    >
      {slides.map((slide, idx) => {
        const isActive = idx === activeIndex
        const noteCount = annotationCountBySlide.get(slide.slideNumber) ?? 0
        return (
          <button
            key={slide.slideNumber}
            type="button"
            data-testid={`presentation-thumb-${slide.slideNumber}`}
            onClick={() => onSelectSlide(idx)}
            title={`${slide.slideNumber}. ${slide.title}`}
            className={cn(
              'group relative flex flex-col items-start gap-1 rounded-md p-1.5 text-left transition-colors',
              isActive
                ? 'bg-primary/10 ring-2 ring-primary'
                : 'hover:bg-muted/70 ring-1 ring-border/70'
            )}
          >
            <div className="flex w-full items-center justify-between text-[11px] text-muted-foreground">
              <span className={cn('font-medium tabular-nums', isActive && 'text-primary')}>
                {slide.slideNumber}
              </span>
              {noteCount > 0 ? (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                  <MessageSquare className="size-2.5" />
                  {noteCount}
                </span>
              ) : null}
            </div>
            <div className="overflow-hidden rounded-sm border border-border/80 bg-background shadow-xs pointer-events-none">
              <SlideSvgCanvas
                slide={slide}
                slideWidthPt={slideWidthPt}
                slideHeightPt={slideHeightPt}
                scale={thumbScale}
              />
            </div>
            <span className="w-full truncate text-[11px] text-muted-foreground">{slide.title}</span>
          </button>
        )
      })}
    </aside>
  )
}
