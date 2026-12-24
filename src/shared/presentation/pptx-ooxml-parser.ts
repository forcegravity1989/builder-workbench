import { unzipSync, type Unzipped } from 'fflate'
import {
  PRESENTATION_MAX_BYTES,
  type ParsedSlide,
  type PresentationParseResult,
  type SlideRectPt,
  type SlideShape,
  type SlideShapeKind
} from './presentation-types'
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

function isOle2CompoundDoc(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  )
}

function isZipSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
  )
}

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
  for (const child of container.children) {
    if (child.localName === 'sp') {
      const nvSpPr = findChild(child, 'nvSpPr')
      const cNvPr = findChild(nvSpPr, 'cNvPr')
      const id = cNvPr?.attrs.id ?? String(zOrderRef.value + 1)
      const name = cNvPr?.attrs.name ?? `Shape ${id}`
      const spPr = findChild(child, 'spPr')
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
      const paragraphs = extractParagraphs(findChild(child, 'txBody'), theme)
      const textSummary = summarizeParagraphs(paragraphs)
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
    } else if (child.localName === 'pic') {
      const nvPicPr = findChild(child, 'nvPicPr')
      const cNvPr = findChild(nvPicPr, 'cNvPr')
      const id = cNvPr?.attrs.id ?? String(zOrderRef.value + 1)
      const name = cNvPr?.attrs.name ?? `Image ${id}`
      const spPr = findChild(child, 'spPr')
      const xfrm = extractTransform(findChild(spPr, 'xfrm'))
      if (!xfrm) {
        continue
      }
      const blip = findDescendant(findChild(child, 'blipFill'), 'blip')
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
  if (bytes.byteLength === 0) {
    return {
      ok: false,
      errorCode: 'empty',
      message: '无法读取此演示文稿：文件为空（0 字节）。'
    }
  }
  if (bytes.byteLength > PRESENTATION_MAX_BYTES) {
    const mb = (bytes.byteLength / (1024 * 1024)).toFixed(1)
    return {
      ok: false,
      errorCode: 'too_large',
      message: `演示文稿体积为 ${mb} MB，超过内置预览上限 30 MB，请使用系统默认应用打开。`
    }
  }
  if (isOle2CompoundDoc(bytes)) {
    return {
      ok: false,
      errorCode: 'encrypted',
      message:
        '此演示文稿已加密或为旧版二进制 .ppt 格式，暂不支持直接预览；请解除密码或另存为 .pptx 后重试。'
    }
  }
  if (!isZipSignature(bytes)) {
    return {
      ok: false,
      errorCode: 'not_zip',
      message: '无法读取此演示文稿：文件不是有效的 ZIP/OOXML 压缩包（文件可能已损坏或格式不匹配）。'
    }
  }

  let files: Unzipped
  try {
    files = unzipSync(bytes)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      errorCode: 'not_zip',
      message: `无法解压演示文稿压缩包：${detail}`
    }
  }

  if (files.EncryptedPackage || files.EncryptionInfo) {
    return {
      ok: false,
      errorCode: 'encrypted',
      message: '此演示文稿受密码保护（EncryptedPackage），暂不支持直接预览；请解除密码后重试。'
    }
  }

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
