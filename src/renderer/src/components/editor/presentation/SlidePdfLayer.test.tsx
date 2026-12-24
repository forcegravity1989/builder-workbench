// @vitest-environment happy-dom
import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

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

describe('SlidePdfLayer', () => {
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
})
