import React, { useEffect, useRef, useState } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { translate } from '@/i18n/i18n'
import { buildPdfJsDocumentOptions } from '../pdf/pdf-js-document-options'

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl

type SlidePdfLayerProps = {
  pdfBase64: string
  slideNumber: number
  widthPx: number
  heightPx: number
  onRenderError?: (reason: string) => void
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

export function SlidePdfLayer({
  pdfBase64,
  slideNumber,
  widthPx,
  heightPx,
  onRenderError
}: SlidePdfLayerProps): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const docRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null)
  const onRenderErrorRef = useRef(onRenderError)
  const [docReadyVersion, setDocReadyVersion] = useState(0)

  useEffect(() => {
    onRenderErrorRef.current = onRenderError
  }, [onRenderError])

  useEffect(() => {
    let cancelled = false
    const bytes = decodeBase64ToBytes(pdfBase64)
    const loadingTask = pdfjsLib.getDocument(
      buildPdfJsDocumentOptions({ data: bytes }, document.baseURI)
    )
    void loadingTask.promise
      .then((pdfDoc) => {
        if (cancelled) {
          void loadingTask.destroy().catch(() => {})
          return
        }
        docRef.current = pdfDoc
        setDocReadyVersion((v) => v + 1)
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          const message = error instanceof Error ? error.message : String(error)
          onRenderErrorRef.current?.(
            translate(
              'auto.components.editor.presentation.pdfDecodeFailed',
              'Failed to decode Office HD PDF: {{message}}',
              { message }
            )
          )
        }
      })

    return () => {
      cancelled = true
      docRef.current = null
      void loadingTask.destroy().catch(() => {})
    }
  }, [pdfBase64])

  useEffect(() => {
    const pdfDoc = docRef.current
    const canvas = canvasRef.current
    if (!pdfDoc || !canvas || widthPx <= 0 || heightPx <= 0) {
      return
    }
    if (slideNumber < 1 || slideNumber > pdfDoc.numPages) {
      return
    }

    let cancelled = false
    let renderTask: pdfjsLib.RenderTask | null = null

    void pdfDoc
      .getPage(slideNumber)
      .then((page) => {
        if (cancelled) {
          return
        }
        const dpr = Math.min(window.devicePixelRatio || 1, 2)
        const baseViewport = page.getViewport({ scale: 1 })
        const fitScale = Math.min(
          (widthPx * dpr) / baseViewport.width,
          (heightPx * dpr) / baseViewport.height
        )
        const viewport = page.getViewport({ scale: Math.max(0.25, fitScale) })
        canvas.width = Math.max(1, Math.round(viewport.width))
        canvas.height = Math.max(1, Math.round(viewport.height))
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          return
        }
        renderTask = page.render({ canvas, canvasContext: ctx, viewport })
        return renderTask.promise
      })
      .catch((error: unknown) => {
        if (!cancelled && error instanceof Error && error.name !== 'RenderingCancelledException') {
          onRenderErrorRef.current?.(
            translate(
              'auto.components.editor.presentation.pdfPageRenderFailed',
              'Failed to render HD slide {{slideNumber}}: {{message}}',
              { slideNumber, message: error.message }
            )
          )
        }
      })

    return () => {
      cancelled = true
      renderTask?.cancel()
    }
  }, [docReadyVersion, slideNumber, widthPx, heightPx])

  return (
    <canvas
      ref={canvasRef}
      data-testid="presentation-pdf-canvas"
      className="block h-full w-full object-contain bg-background"
      style={{ width: `${widthPx}px`, height: `${heightPx}px` }}
    />
  )
}
