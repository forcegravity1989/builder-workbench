export const PRESENTATION_EXTENSIONS = ['.pptx', '.pptm', '.ppsx'] as const

export const PRESENTATION_MAX_BYTES = 30 * 1024 * 1024

export const PRESENTATION_CHECK_OFFICE_CHANNEL = 'presentation:checkOffice'
export const PRESENTATION_CONVERT_PDF_CHANNEL = 'presentation:convertToPdf'
export const PRESENTATION_CLEAR_CACHE_CHANNEL = 'presentation:clearCache'

export type PresentationCacheClearResult =
  | {
      ok: true
      removedFiles: number
      freedBytes: number
    }
  | {
      ok: false
      reason: string
    }

export type PresentationGlobalSettings = {
  presentationPreviewEnabled?: boolean
  presentationDefaultRenderMode?: PresentationRenderMode
  presentationShowHotspotsByDefault?: boolean
}

export const DEFAULT_PRESENTATION_SETTINGS: Required<PresentationGlobalSettings> = {
  presentationPreviewEnabled: true,
  presentationDefaultRenderMode: 'fast',
  presentationShowHotspotsByDefault: true
}

export function resolvePresentationSettings(
  settings?: Partial<PresentationGlobalSettings> | null
): Required<PresentationGlobalSettings> {
  return {
    presentationPreviewEnabled: settings?.presentationPreviewEnabled !== false,
    presentationDefaultRenderMode:
      settings?.presentationDefaultRenderMode === 'office-hd' ? 'office-hd' : 'fast',
    presentationShowHotspotsByDefault: settings?.presentationShowHotspotsByDefault !== false
  }
}

export function isPresentationFilePath(filePath: string): boolean {
  const lower = filePath.trim().toLowerCase()
  return PRESENTATION_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

export type PresentationRenderMode = 'fast' | 'office-hd'

export type PresentationOfficeEngine = 'powerpoint' | 'wps'

export type PresentationOfficeStatus = {
  available: boolean
  engine: PresentationOfficeEngine | null
  reason?: string
}

export type PresentationPdfConvertErrorCode =
  | 'unsupported_platform'
  | 'office_unavailable'
  | 'timeout'
  | 'file_too_large'
  | 'invalid_path'
  | 'conversion_failed'

export type PresentationPdfConvertResult =
  | {
      ok: true
      pdfBase64: string
      engine: PresentationOfficeEngine
      cached: boolean
    }
  | {
      ok: false
      code: PresentationPdfConvertErrorCode
      reason: string
    }

export type SlideRectPt = {
  x: number
  y: number
  w: number
  h: number
}

export type SlideTextAlign = 'left' | 'center' | 'right' | 'justify'

export type SlideTextRun = {
  text: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
  fontSizePt?: number
  color?: string
  fontFamily?: string
}

export type SlideParagraph = {
  align?: SlideTextAlign
  bullet?: string
  level?: number
  runs: SlideTextRun[]
}

export type SlideTableCell = {
  text: string
  fill?: string
  bold?: boolean
  align?: SlideTextAlign
  rowSpan?: number
  colSpan?: number
  merged?: boolean
}

export type SlideTableRow = {
  heightPt: number
  cells: SlideTableCell[]
}

export type SlideTableData = {
  colWidthsPt: number[]
  rows: SlideTableRow[]
}

export type SlideShapeKind = 'text' | 'shape' | 'image' | 'table' | 'group' | 'chart' | 'other'

export type SlideShape = {
  id: string
  name: string
  kind: SlideShapeKind
  rect: SlideRectPt
  rotationDeg?: number
  zOrder: number
  fill?: string
  stroke?: string
  strokeWidthPt?: number
  geometry?: string
  paragraphs?: SlideParagraph[]
  textSummary: string
  imageDataUrl?: string
  table?: SlideTableData
  parentGroupId?: string
}

export type ParsedSlide = {
  index: number
  slideNumber: number
  title: string
  backgroundColor?: string
  backgroundImageDataUrl?: string
  notesText?: string
  shapes: SlideShape[]
}

export type ParsedPresentation = {
  slideWidthPt: number
  slideHeightPt: number
  slides: ParsedSlide[]
  title?: string
  fileHash: string
  warnings: string[]
}

export type PresentationParseErrorCode =
  | 'empty'
  | 'too_large'
  | 'not_zip'
  | 'encrypted'
  | 'missing_presentation_xml'
  | 'no_slides'
  | 'corrupt_xml'

export type PresentationParseResult =
  | {
      ok: true
      presentation: ParsedPresentation
    }
  | {
      ok: false
      errorCode: PresentationParseErrorCode
      message: string
    }

export type HitTestCandidate = {
  shapeId: string
  shapeName: string
  shapeKind: SlideShapeKind
  rect: SlideRectPt
  textSummary: string
  score: number
}

export type PresentationAnnotationTarget =
  | {
      kind: 'shape'
      shapeId: string
      shapeName: string
      shapeKind: SlideShapeKind
      rect: SlideRectPt
      textSummary: string
    }
  | {
      kind: 'region'
      rect: SlideRectPt
      candidates: HitTestCandidate[]
    }

export type PresentationAnnotation = {
  id: string
  slideNumber: number
  target: PresentationAnnotationTarget
  comment: string
  createdAt: number
}
