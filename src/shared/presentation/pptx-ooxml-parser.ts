import type { Unzipped } from 'fflate'
import type {
  ParsedSlide,
  PresentationParseResult,
  SlideRectPt,
  SlideShape,
  SlideShapeKind
} from './presentation-types'
import { unzipPptxArchive } from './pptx-zip-archive'
import {
  bytesToDataUrl,
  computeFastHash,
  dirnameOf,
  emuToPt,
  extractFillColor,
  extractParagraphs,
  extractTable,
  extractTransform,
  normalizeZipPath,
  parseRelationships,
  parseThemeColors,
  relsPathFor,
  summarizeParagraphs,
  type RelationshipMap,
  type ThemeColorMap
} from './pptx-ooxml-extractors'
import {
  collectText,
  findChild,
  findChildren,
  findDescendant,
  parseXml,
  type XmlNode
} from './pptx-xml-parser'

const DEFAULT_SLIDE_WIDTH_PT = 960
const DEFAULT_SLIDE_HEIGHT_PT = 540

const UTF8_DECODER = new TextDecoder('utf-8')

function readZipXml(files: Unzipped, path: string): XmlNode | null {
  const entry = files[path]
  if (!entry) {
    return null
  }
  return parseXml(UTF8_DECODER.decode(entry))
}

type PlaceholderMap = Map<string, SlideRectPt>

function placeholderKey(type: string | undefined, idx: string | undefined): string {
  return `${type ?? ''}:${idx ?? ''}`
}

function collectPlaceholders(layoutNode: XmlNode | null): PlaceholderMap {
  const map: PlaceholderMap = new Map()
  const spTree = findDescendant(layoutNode, 'spTree')
  if (!spTree) {
    return map
  }
  for (const sp of findChildren(spTree, 'sp')) {
    const ph = findDescendant(findChild(sp, 'nvSpPr'), 'ph')
    const xfrm = extractTransform(findChild(findChild(sp, 'spPr'), 'xfrm'))
    if (ph && xfrm) {
      map.set(placeholderKey(ph.attrs.type, ph.attrs.idx), xfrm.rect)
      if (ph.attrs.type) {
        map.set(placeholderKey(ph.attrs.type, undefined), xfrm.rect)
      }
    }
  }
  return map
}

type GroupTransform = {
  scaleX: number
  scaleY: number
  offsetX: number
  offsetY: number
  parentGroupId?: string
}

function applyGroupTransform(rect: SlideRectPt, transform: GroupTransform | null): SlideRectPt {
  if (!transform) {
    return rect
  }
  return {
    x: transform.offsetX + rect.x * transform.scaleX,
    y: transform.offsetY + rect.y * transform.scaleY,
    w: rect.w * transform.scaleX,
    h: rect.h * transform.scaleY
  }
}

function parseSpTreeShapes({
  container,
  files,
  slideDir,
  rels,
  theme,
  placeholders,
  groupTransform,
  zOrderRef,
  out
}: {
  container: XmlNode
  files: Unzipped
  slideDir: string
  rels: RelationshipMap
  theme: ThemeColorMap
  placeholders: PlaceholderMap
  groupTransform: GroupTransform | null
  zOrderRef: { value: number }
  out: SlideShape[]
}): void {
  // Office stores equations as an unsupported Choice plus a rasterized Fallback.
  // Read only one branch so the same shape never appears twice.
  const children = container.children.flatMap((node) =>
    node.localName === 'AlternateContent' ? (findChild(node, 'Fallback')?.children ?? []) : [node]
  )
  for (const child of children) {
    const isShape = child.localName === 'sp'
    const spPr = findChild(child, 'spPr')
    const pictureFill = findChild(isShape ? spPr : child, 'blipFill')
    const paragraphs = isShape ? extractParagraphs(findChild(child, 'txBody'), theme) : []
    const textSummary = summarizeParagraphs(paragraphs)
    if (isShape && (!pictureFill || textSummary || !findChild(spPr, 'xfrm'))) {
      const nvSpPr = findChild(child, 'nvSpPr')
      const cNvPr = findChild(nvSpPr, 'cNvPr')
      const id = cNvPr?.attrs.id ?? String(zOrderRef.value + 1)
      const name = cNvPr?.attrs.name ?? `Shape ${id}`
      const xfrm = extractTransform(findChild(spPr, 'xfrm'))
      let rect = xfrm?.rect
      if (!rect) {
        const ph = findDescendant(nvSpPr, 'ph')
        rect =
          placeholders.get(placeholderKey(ph?.attrs.type, ph?.attrs.idx)) ??
          placeholders.get(placeholderKey(ph?.attrs.type, undefined))
      }
      if (!rect) {
        continue
      }
      const mappedRect = applyGroupTransform(rect, groupTransform)
      const fill = extractFillColor(spPr, theme)
      const ln = findChild(spPr, 'ln')
      const stroke = extractFillColor(ln, theme)
      const strokeWidthPt = ln?.attrs.w ? Math.max(0.5, emuToPt(ln.attrs.w)) : undefined
      const geometry = findChild(spPr, 'prstGeom')?.attrs.prst
      const kind: SlideShapeKind = textSummary && !fill && !stroke ? 'text' : 'shape'

      out.push({
        id,
        name,
        kind,
        rect: mappedRect,
        rotationDeg: xfrm?.rotationDeg,
        zOrder: (zOrderRef.value += 1),
        fill,
        stroke,
        strokeWidthPt,
        geometry,
        paragraphs,
        textSummary,
        parentGroupId: groupTransform?.parentGroupId
      })
    } else if (child.localName === 'pic' || isShape) {
      const nvPicPr = findChild(child, isShape ? 'nvSpPr' : 'nvPicPr')
      const cNvPr = findChild(nvPicPr, 'cNvPr')
      const id = cNvPr?.attrs.id ?? String(zOrderRef.value + 1)
      const name = cNvPr?.attrs.name ?? `Image ${id}`
      const xfrm = extractTransform(findChild(spPr, 'xfrm'))
      if (!xfrm) {
        continue
      }
      const blip = findDescendant(pictureFill, 'blip')
      const rId = blip?.attrs['r:embed'] ?? blip?.attrs.embed
      const rel = rId ? rels.get(rId) : undefined
      let imageDataUrl: string | undefined
      if (rel) {
        const mediaPath = normalizeZipPath(slideDir, rel.target)
        const mediaBytes = files[mediaPath]
        if (mediaBytes) {
          imageDataUrl = bytesToDataUrl(mediaBytes, mediaPath)
        }
      }
      out.push({
        id,
        name,
        kind: 'image',
        rect: applyGroupTransform(xfrm.rect, groupTransform),
        rotationDeg: xfrm.rotationDeg,
        zOrder: (zOrderRef.value += 1),
        textSummary: cNvPr?.attrs.descr ?? name,
        imageDataUrl,
        parentGroupId: groupTransform?.parentGroupId
      })
    } else if (child.localName === 'graphicFrame') {
      const nvPr = findChild(child, 'nvGraphicFramePr')
      const cNvPr = findChild(nvPr, 'cNvPr')
      const id = cNvPr?.attrs.id ?? String(zOrderRef.value + 1)
      const name = cNvPr?.attrs.name ?? `Frame ${id}`
      const xfrm = extractTransform(findChild(child, 'xfrm'))
      if (!xfrm) {
        continue
      }
      const tblNode = findDescendant(child, 'tbl')
      const chartNode = findDescendant(child, 'chart')
      if (tblNode) {
        const table = extractTable(tblNode, theme)
        const textSummary = table.rows
          .map((row) =>
            row.cells
              .map((cell) => cell.text)
              .filter(Boolean)
              .join(' | ')
          )
          .filter(Boolean)
          .join('\n')
        out.push({
          id,
          name,
          kind: 'table',
          rect: applyGroupTransform(xfrm.rect, groupTransform),
          zOrder: (zOrderRef.value += 1),
          table,
          textSummary,
          parentGroupId: groupTransform?.parentGroupId
        })
      } else if (chartNode) {
        out.push({
          id,
          name,
          kind: 'chart',
          rect: applyGroupTransform(xfrm.rect, groupTransform),
          zOrder: (zOrderRef.value += 1),
          textSummary: `[图表] ${name}`,
          parentGroupId: groupTransform?.parentGroupId
        })
      }
    } else if (child.localName === 'grpSp') {
      const nvGrpPr = findChild(child, 'nvGrpSpPr')
      const cNvPr = findChild(nvGrpPr, 'cNvPr')
      const grpId = cNvPr?.attrs.id ?? String(zOrderRef.value + 1)
      const xfrmNode = findChild(findChild(child, 'grpSpPr'), 'xfrm')
      const outer = extractTransform(xfrmNode)
      const chOff = findChild(xfrmNode, 'chOff')
      const chExt = findChild(xfrmNode, 'chExt')
      let nextTransform: GroupTransform | null = groupTransform
      if (outer && chOff && chExt) {
        const chW = emuToPt(chExt.attrs.cx)
        const chH = emuToPt(chExt.attrs.cy)
        const chX = emuToPt(chOff.attrs.x)
        const chY = emuToPt(chOff.attrs.y)
        const localScaleX = chW > 0 ? outer.rect.w / chW : 1
        const localScaleY = chH > 0 ? outer.rect.h / chH : 1
        const parentScaleX = groupTransform?.scaleX ?? 1
        const parentScaleY = groupTransform?.scaleY ?? 1
        const parentOffsetX = groupTransform?.offsetX ?? 0
        const parentOffsetY = groupTransform?.offsetY ?? 0
        nextTransform = {
          scaleX: parentScaleX * localScaleX,
          scaleY: parentScaleY * localScaleY,
          offsetX: parentOffsetX + parentScaleX * (outer.rect.x - chX * localScaleX),
          offsetY: parentOffsetY + parentScaleY * (outer.rect.y - chY * localScaleY),
          parentGroupId: grpId
        }
      }
      parseSpTreeShapes({
        container: child,
        files,
        slideDir,
        rels,
        theme,
        placeholders,
        groupTransform: nextTransform,
        zOrderRef,
        out
      })
    }
  }
}

function extractSlideNotes(
  files: Unzipped,
  slideDir: string,
  rels: RelationshipMap
): string | undefined {
  for (const rel of rels.values()) {
    if (!rel.type.includes('notesSlide')) {
      continue
    }
    const notesPath = normalizeZipPath(slideDir, rel.target)
    const notesNode = readZipXml(files, notesPath)
    if (!notesNode) {
      continue
    }
    const spTree = findDescendant(notesNode, 'spTree')
    const chunks: string[] = []
    for (const sp of findChildren(spTree, 'sp')) {
      const ph = findDescendant(findChild(sp, 'nvSpPr'), 'ph')
      if (ph?.attrs.type === 'sldNum') {
        continue
      }
      const text = collectText(findChild(sp, 'txBody')).trim()
      if (text) {
        chunks.push(text)
      }
    }
    const joined = chunks.join('\n').trim()
    if (joined) {
      return joined
    }
  }
  return undefined
}

function extractSlideBackground(
  slideNode: XmlNode,
  files: Unzipped,
  slideDir: string,
  rels: RelationshipMap,
  theme: ThemeColorMap
): { backgroundColor?: string; backgroundImageDataUrl?: string } {
  const bg = findDescendant(slideNode, 'bg')
  const bgPr = findChild(bg, 'bgPr')
  if (!bgPr) {
    return {}
  }
  const backgroundColor = extractFillColor(bgPr, theme)
  const blip = findDescendant(findChild(bgPr, 'blipFill'), 'blip')
  const rId = blip?.attrs['r:embed'] ?? blip?.attrs.embed
  const rel = rId ? rels.get(rId) : undefined
  let backgroundImageDataUrl: string | undefined
  if (rel) {
    const mediaPath = normalizeZipPath(slideDir, rel.target)
    const mediaBytes = files[mediaPath]
    if (mediaBytes) {
      backgroundImageDataUrl = bytesToDataUrl(mediaBytes, mediaPath)
    }
  }
  return { backgroundColor, backgroundImageDataUrl }
}

/**
 * Pure TypeScript OOXML (.pptx/.pptm/.ppsx) parser.
 * Produces slide dimensions, shapes with stable OOXML shapeIds, text paragraphs,
 * embedded images, tables, speaker notes, and explicit diagnostic errors.
 */
export function parsePptxBytes(bytes: Uint8Array): PresentationParseResult {
  const archive = unzipPptxArchive(bytes)
  if (!archive.ok) {
    return archive
  }
  const { files } = archive

  const presentationNode = readZipXml(files, 'ppt/presentation.xml')
  if (!presentationNode) {
    return {
      ok: false,
      errorCode: 'missing_presentation_xml',
      message: '无法读取此演示文稿：压缩包内缺少 ppt/presentation.xml。'
    }
  }

  const sldSz = findChild(presentationNode, 'sldSz')
  const slideWidthPt = sldSz?.attrs.cx ? emuToPt(sldSz.attrs.cx) : DEFAULT_SLIDE_WIDTH_PT
  const slideHeightPt = sldSz?.attrs.cy ? emuToPt(sldSz.attrs.cy) : DEFAULT_SLIDE_HEIGHT_PT

  const presRels = parseRelationships(readZipXml(files, relsPathFor('ppt/presentation.xml')))
  const themeEntryPath = Object.keys(files).find((k) => /^ppt\/theme\/theme\d+\.xml$/i.test(k))
  const theme = parseThemeColors(themeEntryPath ? readZipXml(files, themeEntryPath) : null)

  const sldIdLst = findChild(presentationNode, 'sldIdLst')
  const slideEntries: string[] = []
  for (const sldId of findChildren(sldIdLst, 'sldId')) {
    const rId = sldId.attrs['r:id'] ?? sldId.attrs.id
    const rel = rId ? presRels.get(rId) : undefined
    if (rel) {
      slideEntries.push(normalizeZipPath('ppt', rel.target))
    }
  }

  if (slideEntries.length === 0) {
    const numericCollator = new Intl.Collator(undefined, { numeric: true })
    const fallbackSlides = Object.keys(files)
      .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
      .sort(numericCollator.compare)
    slideEntries.push(...fallbackSlides)
  }

  if (slideEntries.length === 0) {
    return {
      ok: false,
      errorCode: 'no_slides',
      message: '无法读取此演示文稿：文件中不包含任何幻灯片页面。'
    }
  }

  const warnings: string[] = []
  const slides: ParsedSlide[] = []

  for (let index = 0; index < slideEntries.length; index += 1) {
    const slidePath = slideEntries[index]
    const slideNode = readZipXml(files, slidePath)
    if (!slideNode) {
      warnings.push(`第 ${index + 1} 页 XML (${slidePath}) 缺失或无法解析，已跳过。`)
      continue
    }
    const slideDir = dirnameOf(slidePath)
    const rels = parseRelationships(readZipXml(files, relsPathFor(slidePath)))

    let placeholders: PlaceholderMap = new Map()
    for (const rel of rels.values()) {
      if (rel.type.includes('slideLayout')) {
        const layoutPath = normalizeZipPath(slideDir, rel.target)
        placeholders = collectPlaceholders(readZipXml(files, layoutPath))
        break
      }
    }

    const spTree = findDescendant(slideNode, 'spTree')
    const shapes: SlideShape[] = []
    if (spTree) {
      parseSpTreeShapes({
        container: spTree,
        files,
        slideDir,
        rels,
        theme,
        placeholders,
        groupTransform: null,
        zOrderRef: { value: 0 },
        out: shapes
      })
    }

    const bg = extractSlideBackground(slideNode, files, slideDir, rels, theme)
    const notesText = extractSlideNotes(files, slideDir, rels)
    const firstTextShape = shapes.find((s) => s.textSummary.trim().length > 0)
    const titleLine = firstTextShape?.textSummary.split('\n')[0]?.trim() || `幻灯片 ${index + 1}`

    slides.push({
      index,
      slideNumber: index + 1,
      title: titleLine,
      backgroundColor: bg.backgroundColor,
      backgroundImageDataUrl: bg.backgroundImageDataUrl,
      notesText,
      shapes
    })
  }

  if (slides.length === 0) {
    return {
      ok: false,
      errorCode: 'corrupt_xml',
      message: '无法读取此演示文稿：所有幻灯片 XML 均已损坏或无法解析。'
    }
  }

  const coreXml = readZipXml(files, 'docProps/core.xml')
  const title = collectText(findDescendant(coreXml, 'title')).trim() || undefined

  return {
    ok: true,
    presentation: {
      slideWidthPt: slideWidthPt > 0 ? slideWidthPt : DEFAULT_SLIDE_WIDTH_PT,
      slideHeightPt: slideHeightPt > 0 ? slideHeightPt : DEFAULT_SLIDE_HEIGHT_PT,
      slides,
      title,
      fileHash: computeFastHash(bytes),
      warnings
    }
  }
}
