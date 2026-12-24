// @vitest-environment happy-dom
import { fireEvent, render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ParsedSlide } from '../../../../../shared/presentation/presentation-types'

const destroyMock = vi.fn().mockResolvedValue(undefined)
const getPageMock = vi.fn().mockResolvedValue({
  getViewport: () => ({ width: 960, height: 540 }),
  render: () => ({ promise: Promise.resolve(), cancel: vi.fn() })
})
const getDocumentMock = vi.fn(() => ({
  promise: Promise.resolve({ numPages: 3, getPage: getPageMock }),
  destroy: destroyMock
}))

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: getDocumentMock
}))

vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({
  default: 'mock-worker.mjs'
}))

const { SlidePdfLayer } = await import('./SlidePdfLayer')
const { PresentationSlideStage } = await import('./PresentationSlideStage')

const SLIDE_1: ParsedSlide = {
  index: 0,
  slideNumber: 1,
  title: 'Slide 1',
  shapes: [
    {
      id: '101',
      name: 'Card 1',
      kind: 'shape',
      rect: { x: 100, y: 100, w: 300, h: 200 },
      zOrder: 1,
      textSummary: 'Hello'
    }
  ]
}

const SLIDE_2: ParsedSlide = {
  index: 1,
  slideNumber: 2,
  title: 'Slide 2',
  shapes: []
}

describe('SlidePdfLayer and PresentationSlideStage', () => {
  beforeEach(() => {
    getDocumentMock.mockClear()
    destroyMock.mockClear()
    getPageMock.mockClear()
  })

  it('does not destroy and reload the PDF document when onRenderError callback identity changes', async () => {
    const pdfBase64 = Buffer.from('%PDF-1.4\n%mock').toString('base64')
    const { rerender, unmount } = render(
      <SlidePdfLayer
        pdfBase64={pdfBase64}
        slideNumber={1}
        widthPx={800}
        heightPx={450}
        onRenderError={() => {}}
      />
    )

    expect(getDocumentMock).toHaveBeenCalledTimes(1)
    expect(destroyMock).toHaveBeenCalledTimes(0)

    rerender(
      <SlidePdfLayer
        pdfBase64={pdfBase64}
        slideNumber={1}
        widthPx={800}
        heightPx={450}
        onRenderError={() => {}}
      />
    )

    expect(getDocumentMock).toHaveBeenCalledTimes(1)
    expect(destroyMock).toHaveBeenCalledTimes(0)

    unmount()
    expect(destroyMock).toHaveBeenCalledTimes(1)
  })

  it('clears annotation draft when switching slides without remounting SlidePdfLayer', () => {
    const pdfBase64 = Buffer.from('%PDF-1.4\n%mock').toString('base64')
    const { getByTestId, queryByTestId, rerender } = render(
      <PresentationSlideStage
        filePath="demo.pptx"
        fileHash="hash1"
        worktreeId="wt-1"
        slide={SLIDE_1}
        slideWidthPt={960}
        slideHeightPt={540}
        scale={1}
        hotspotsEnabled
        pdfBase64={pdfBase64}
        slideAnnotations={[]}
        highlightedShapeId={null}
        onAddAnnotation={() => {}}
      />
    )

    const stage = getByTestId('presentation-slide-stage')
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 960,
      bottom: 540,
      width: 960,
      height: 540,
      x: 0,
      y: 0,
      toJSON: () => ({})
    })

    fireEvent.mouseDown(stage, { button: 0, clientX: 200, clientY: 180 })
    fireEvent.mouseUp(stage, { button: 0, clientX: 200, clientY: 180 })
    expect(queryByTestId('presentation-annotation-popover')).not.toBeNull()
    expect(getDocumentMock).toHaveBeenCalledTimes(1)

    rerender(
      <PresentationSlideStage
        filePath="demo.pptx"
        fileHash="hash1"
        worktreeId="wt-1"
        slide={SLIDE_2}
        slideWidthPt={960}
        slideHeightPt={540}
        scale={1}
        hotspotsEnabled
        pdfBase64={pdfBase64}
        slideAnnotations={[]}
        highlightedShapeId={null}
        onAddAnnotation={() => {}}
      />
    )

    expect(queryByTestId('presentation-annotation-popover')).toBeNull()
    expect(getDocumentMock).toHaveBeenCalledTimes(1)
    expect(destroyMock).toHaveBeenCalledTimes(0)
  })
})
