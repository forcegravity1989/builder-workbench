import { describe, expect, it } from 'vitest'
import {
  buildPresentationAnnotationPrompt,
  formatAnnotationTargetSummary
} from './pptx-annotation-prompt'
import { hitTestSlidePoint, hitTestSlideRegion } from './pptx-hit-test'
import type { PresentationAnnotation, SlideShape } from './presentation-types'

const SAMPLE_SHAPES: SlideShape[] = [
  {
    id: '1',
    name: 'Full Backdrop',
    kind: 'shape',
    rect: { x: 0, y: 0, w: 960, h: 540 },
    zOrder: 1,
    textSummary: ''
  },
  {
    id: '2',
    name: 'Title Box',
    kind: 'text',
    rect: { x: 60, y: 40, w: 800, h: 80 },
    zOrder: 2,
    textSummary: '核心架构演进'
  },
  {
    id: '3',
    name: 'Summary Card',
    kind: 'shape',
    rect: { x: 80, y: 160, w: 360, h: 200 },
    zOrder: 3,
    textSummary: '纯前端秒出画 + Office 高清升级'
  },
  {
    id: '4',
    name: 'Badge Overlay',
    kind: 'shape',
    rect: { x: 100, y: 180, w: 120, h: 40 },
    zOrder: 4,
    textSummary: 'P0 必选'
  }
]

describe('pptx-hit-test and annotation prompt', () => {
  it('picks highest zOrder foreground shape and skips full-bleed empty backdrop', () => {
    const hitBadge = hitTestSlidePoint(SAMPLE_SHAPES, { x: 130, y: 195 }, 960, 540)
    expect(hitBadge?.id).toBe('4')

    const hitCard = hitTestSlidePoint(SAMPLE_SHAPES, { x: 300, y: 260 }, 960, 540)
    expect(hitCard?.id).toBe('3')

    const hitEmptyArea = hitTestSlidePoint(SAMPLE_SHAPES, { x: 900, y: 500 }, 960, 540)
    expect(hitEmptyArea?.id).toBe('1')
  })

  it('ranks overlapping shapes in marquee region and excludes empty backdrop', () => {
    const candidates = hitTestSlideRegion(SAMPLE_SHAPES, { x: 90, y: 170, w: 140, h: 60 }, 960, 540)
    expect(candidates.map((c) => c.shapeId)).toEqual(['4', '3'])
    expect(candidates[0].score).toBeGreaterThan(candidates[1].score)
  })

  it('builds structured Agent annotation prompt for both shape and region targets', () => {
    const annotations: PresentationAnnotation[] = [
      {
        id: 'a1',
        slideNumber: 1,
        target: {
          kind: 'shape',
          shapeId: '2',
          shapeName: 'Title Box',
          shapeKind: 'text',
          rect: { x: 60, y: 40, w: 800, h: 80 },
          textSummary: '核心架构演进'
        },
        comment: '把标题改成「混合渲染架构」',
        createdAt: 1000
      },
      {
        id: 'a2',
        slideNumber: 2,
        target: {
          kind: 'region',
          rect: { x: 80, y: 160, w: 360, h: 200 },
          candidates: [
            {
              shapeId: '3',
              shapeName: 'Summary Card',
              shapeKind: 'shape',
              rect: { x: 80, y: 160, w: 360, h: 200 },
              textSummary: '纯前端秒出画',
              score: 0.92
            }
          ]
        },
        comment: '补充离线容错说明',
        createdAt: 2000
      }
    ]

    expect(formatAnnotationTargetSummary(annotations[0])).toBe('第 1 页 · Title Box (#2)')
    const prompt = buildPresentationAnnotationPrompt({
      filePath: 'docs/demo.pptx',
      fileHash: 'abcd1234',
      annotations
    })
    expect(prompt).toContain('`docs/demo.pptx`')
    expect(prompt).toContain('`abcd1234`')
    expect(prompt).toContain('shapeId=`2`')
    expect(prompt).toContain('把标题改成「混合渲染架构」')
    expect(prompt).toContain('Summary Card (#3)')
    expect(prompt).toContain('补充离线容错说明')
  })
})
