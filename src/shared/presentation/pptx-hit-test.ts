import type { HitTestCandidate, SlideRectPt, SlideShape } from './presentation-types'

const BACKGROUND_AREA_THRESHOLD = 0.8
const MIN_REGION_COVERAGE = 0.05

function isBackgroundBackdrop(
  shape: SlideShape,
  slideWidthPt: number,
  slideHeightPt: number
): boolean {
  const slideArea = slideWidthPt * slideHeightPt
  if (slideArea <= 0) {
    return false
  }
  if (shape.textSummary.trim().length > 0 || shape.kind === 'table' || shape.kind === 'chart') {
    return false
  }
  const shapeArea = Math.max(0, shape.rect.w) * Math.max(0, shape.rect.h)
  return shapeArea / slideArea >= BACKGROUND_AREA_THRESHOLD
}

function pointInRect(x: number, y: number, rect: SlideRectPt): boolean {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h
}

function intersectionArea(a: SlideRectPt, b: SlideRectPt): number {
  const x1 = Math.max(a.x, b.x)
  const y1 = Math.max(a.y, b.y)
  const x2 = Math.min(a.x + a.w, b.x + b.w)
  const y2 = Math.min(a.y + a.h, b.y + b.h)
  if (x2 <= x1 || y2 <= y1) {
    return 0
  }
  return (x2 - x1) * (y2 - y1)
}

/**
 * Hit-tests a single point (in pt) on a slide, ordered by reverse zOrder while
 * filtering full-bleed background shapes that carry no text.
 */
export function hitTestSlidePoint(
  shapes: readonly SlideShape[],
  pointPt: { x: number; y: number },
  slideWidthPt: number,
  slideHeightPt: number
): SlideShape | null {
  const ordered = [...shapes].sort((a, b) => b.zOrder - a.zOrder)
  let fallbackBackground: SlideShape | null = null

  for (const shape of ordered) {
    if (shape.rect.w <= 0 || shape.rect.h <= 0) {
      continue
    }
    if (!pointInRect(pointPt.x, pointPt.y, shape.rect)) {
      continue
    }
    if (isBackgroundBackdrop(shape, slideWidthPt, slideHeightPt)) {
      if (!fallbackBackground) {
        fallbackBackground = shape
      }
      continue
    }
    return shape
  }

  return fallbackBackground
}

/**
 * Ranks shapes overlapping a marquee selection region (in pt) using
 * 0.65 * coverage + 0.35 * regionShare + zOrder * 0.0001.
 */
export function hitTestSlideRegion(
  shapes: readonly SlideShape[],
  regionPt: SlideRectPt,
  slideWidthPt: number,
  slideHeightPt: number,
  maxCandidates = 5
): HitTestCandidate[] {
  const regionArea = Math.max(0, regionPt.w) * Math.max(0, regionPt.h)
  if (regionArea <= 0) {
    return []
  }

  const candidates: HitTestCandidate[] = []

  for (const shape of shapes) {
    if (shape.rect.w <= 0 || shape.rect.h <= 0) {
      continue
    }
    if (isBackgroundBackdrop(shape, slideWidthPt, slideHeightPt)) {
      continue
    }
    const shapeArea = shape.rect.w * shape.rect.h
    if (shapeArea <= 0) {
      continue
    }
    const overlap = intersectionArea(regionPt, shape.rect)
    if (overlap <= 0) {
      continue
    }
    const coverage = overlap / shapeArea
    const regionShare = overlap / regionArea
    if (coverage < MIN_REGION_COVERAGE && regionShare < MIN_REGION_COVERAGE) {
      continue
    }
    const score = coverage * 0.65 + regionShare * 0.35 + shape.zOrder * 0.0001
    candidates.push({
      shapeId: shape.id,
      shapeName: shape.name,
      shapeKind: shape.kind,
      rect: shape.rect,
      textSummary: shape.textSummary,
      score
    })
  }

  candidates.sort((a, b) => b.score - a.score)
  return candidates.slice(0, maxCandidates)
}
