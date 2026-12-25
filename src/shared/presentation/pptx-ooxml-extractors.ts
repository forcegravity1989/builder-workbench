import type {
  SlideParagraph,
  SlideRectPt,
  SlideTableCell,
  SlideTableData,
  SlideTableRow,
  SlideTextAlign,
  SlideTextRun
} from './presentation-types'
import {
  collectText,
  findChild,
  findChildren,
  findDescendant,
  type XmlNode
} from './pptx-xml-parser'

export const EMU_PER_PT = 12700

export function emuToPt(value: string | undefined): number {
  if (!value) {
    return 0
  }
  const n = Number.parseInt(value, 10)
  return Number.isFinite(n) ? n / EMU_PER_PT : 0
}

export function normalizeZipPath(baseDir: string, target: string): string {
  if (target.startsWith('/')) {
    return target.slice(1)
  }
  const combined = baseDir ? `${baseDir}/${target}` : target
  const parts = combined.split('/')
  const resolved: string[] = []
  for (const part of parts) {
    if (!part || part === '.') {
      continue
    }
    if (part === '..') {
      resolved.pop()
    } else {
      resolved.push(part)
    }
  }
  return resolved.join('/')
}

export function dirnameOf(zipPath: string): string {
  const idx = zipPath.lastIndexOf('/')
  return idx === -1 ? '' : zipPath.slice(0, idx)
}

export function relsPathFor(partPath: string): string {
  const dir = dirnameOf(partPath)
  const file = dir ? partPath.slice(dir.length + 1) : partPath
  return dir ? `${dir}/_rels/${file}.rels` : `_rels/${file}.rels`
}

export type RelationshipMap = Map<string, { target: string; type: string }>

export function parseRelationships(relsNode: XmlNode | null): RelationshipMap {
  const map: RelationshipMap = new Map()
  if (!relsNode) {
    return map
  }
  for (const rel of findChildren(relsNode, 'Relationship')) {
    const id = rel.attrs.Id
    const target = rel.attrs.Target
    const type = rel.attrs.Type ?? ''
    if (id && target) {
      map.set(id, { target, type })
    }
  }
  return map
}

export type ThemeColorMap = Record<string, string>

const DEFAULT_THEME_COLORS: ThemeColorMap = {
  dk1: '#1F2328',
  lt1: '#FFFFFF',
  dk2: '#334155',
  lt2: '#F1F5F9',
  tx1: '#1F2328',
  bg1: '#FFFFFF',
  tx2: '#475569',
  bg2: '#F8FAFC',
  accent1: '#2563EB',
  accent2: '#EA580C',
  accent3: '#64748B',
  accent4: '#D97706',
  accent5: '#0284C7',
  accent6: '#16A34A',
  hlink: '#2563EB',
  folHlink: '#7C3AED'
}

export function parseThemeColors(themeNode: XmlNode | null): ThemeColorMap {
  const colors: ThemeColorMap = { ...DEFAULT_THEME_COLORS }
  const clrScheme = findDescendant(themeNode, 'clrScheme')
  if (!clrScheme) {
    return colors
  }
  for (const entry of clrScheme.children) {
    const srgb = findChild(entry, 'srgbClr')
    const sys = findChild(entry, 'sysClr')
    const hex = srgb?.attrs.val ?? sys?.attrs.lastClr
    if (hex && /^[0-9a-fA-F]{6}$/.test(hex)) {
      colors[entry.localName] = `#${hex.toUpperCase()}`
    }
  }
  if (colors.dk1) {
    colors.tx1 = colors.dk1
  }
  if (colors.lt1) {
    colors.bg1 = colors.lt1
  }
  if (colors.dk2) {
    colors.tx2 = colors.dk2
  }
  if (colors.lt2) {
    colors.bg2 = colors.lt2
  }
  return colors
}

export function resolveColorNode(
  container: XmlNode | null | undefined,
  theme: ThemeColorMap
): string | undefined {
  if (!container) {
    return undefined
  }
  const srgb = findChild(container, 'srgbClr')
  if (srgb?.attrs.val && /^[0-9a-fA-F]{6}$/.test(srgb.attrs.val)) {
    return `#${srgb.attrs.val.toUpperCase()}`
  }
  const scheme = findChild(container, 'schemeClr')
  if (scheme?.attrs.val) {
    return theme[scheme.attrs.val] ?? DEFAULT_THEME_COLORS[scheme.attrs.val]
  }
  const prst = findChild(container, 'prstClr')
  if (prst?.attrs.val) {
    return prst.attrs.val
  }
  return undefined
}

export function extractFillColor(
  node: XmlNode | null | undefined,
  theme: ThemeColorMap
): string | undefined {
  if (!node) {
    return undefined
  }
  if (findChild(node, 'noFill')) {
    return undefined
  }
  const solidFill = findChild(node, 'solidFill')
  if (solidFill) {
    return resolveColorNode(solidFill, theme)
  }
  const gradFill = findChild(node, 'gradFill')
  if (gradFill) {
    const gs = findDescendant(gradFill, 'gs')
    return resolveColorNode(gs, theme)
  }
  return undefined
}

export function extractTransform(xfrm: XmlNode | null | undefined): {
  rect: SlideRectPt
  rotationDeg?: number
} | null {
  if (!xfrm) {
    return null
  }
  const off = findChild(xfrm, 'off')
  const ext = findChild(xfrm, 'ext')
  if (!off && !ext) {
    return null
  }
  const rotRaw = xfrm.attrs.rot ? Number.parseInt(xfrm.attrs.rot, 10) : 0
  const rotationDeg = Number.isFinite(rotRaw) && rotRaw !== 0 ? rotRaw / 60000 : undefined
  return {
    rect: {
      x: emuToPt(off?.attrs.x),
      y: emuToPt(off?.attrs.y),
      w: emuToPt(ext?.attrs.cx),
      h: emuToPt(ext?.attrs.cy)
    },
    rotationDeg
  }
}

function mapTextAlign(algn: string | undefined): SlideTextAlign | undefined {
  if (!algn) {
    return undefined
  }
  if (algn === 'ctr') {
    return 'center'
  }
  if (algn === 'r') {
    return 'right'
  }
  if (algn === 'just') {
    return 'justify'
  }
  if (algn === 'l') {
    return 'left'
  }
  return undefined
}

export function extractParagraphs(
  txBody: XmlNode | null | undefined,
  theme: ThemeColorMap
): SlideParagraph[] {
  if (!txBody) {
    return []
  }
  const paragraphs: SlideParagraph[] = []
  let autoNumCounter = 1

  for (const pNode of findChildren(txBody, 'p')) {
    const pPr = findChild(pNode, 'pPr')
    const align = mapTextAlign(pPr?.attrs.algn)
    const level = pPr?.attrs.lvl ? Number.parseInt(pPr.attrs.lvl, 10) : 0
    let bullet: string | undefined
    if (pPr) {
      const buChar = findChild(pPr, 'buChar')
      const buAutoNum = findChild(pPr, 'buAutoNum')
      if (buChar?.attrs.char) {
        bullet = buChar.attrs.char
      } else if (buAutoNum) {
        bullet = `${autoNumCounter}.`
        autoNumCounter += 1
      }
    }

    const runs: SlideTextRun[] = []
    for (const child of pNode.children) {
      if (child.localName === 'r' || child.localName === 'fld') {
        const tNode = findChild(child, 't')
        const text = collectText(tNode)
        if (!text) {
          continue
        }
        const rPr = findChild(child, 'rPr')
        const szRaw = rPr?.attrs.sz ? Number.parseInt(rPr.attrs.sz, 10) : undefined
        const fontSizePt = szRaw && Number.isFinite(szRaw) ? szRaw / 100 : undefined
        const latin = findChild(rPr, 'latin')
        const ea = findChild(rPr, 'ea')
        runs.push({
          text,
          bold: rPr?.attrs.b === '1' || rPr?.attrs.b === 'true',
          italic: rPr?.attrs.i === '1' || rPr?.attrs.i === 'true',
          underline: Boolean(rPr?.attrs.u && rPr.attrs.u !== 'none'),
          fontSizePt,
          color: extractFillColor(rPr, theme),
          fontFamily: ea?.attrs.typeface ?? latin?.attrs.typeface
        })
      } else if (child.localName === 'br') {
        runs.push({ text: '\n' })
      }
    }

    paragraphs.push({
      align,
      bullet,
      level: Number.isFinite(level) ? level : 0,
      runs
    })
  }
  return paragraphs
}

export function summarizeParagraphs(paragraphs: readonly SlideParagraph[]): string {
  return paragraphs
    .map((p) => p.runs.map((r) => r.text).join(''))
    .join('\n')
    .trim()
}

export function extractTable(tblNode: XmlNode, theme: ThemeColorMap): SlideTableData {
  const tblGrid = findChild(tblNode, 'tblGrid')
  const colWidthsPt = findChildren(tblGrid, 'gridCol').map((col) => emuToPt(col.attrs.w))

  const rows: SlideTableRow[] = findChildren(tblNode, 'tr').map((tr) => {
    const heightPt = Math.max(18, emuToPt(tr.attrs.h))
    const cells: SlideTableCell[] = findChildren(tr, 'tc').map((tc) => {
      const txBody = findChild(tc, 'txBody')
      const tcPr = findChild(tc, 'tcPr')
      const paragraphs = extractParagraphs(txBody, theme)
      const text = summarizeParagraphs(paragraphs)
      const firstRun = paragraphs.find((p) => p.runs.length > 0)?.runs[0]
      const colSpan = tc.attrs.gridSpan ? Number.parseInt(tc.attrs.gridSpan, 10) : undefined
      const rowSpan = tc.attrs.rowSpan ? Number.parseInt(tc.attrs.rowSpan, 10) : undefined
      const merged = tc.attrs.hMerge === '1' || tc.attrs.vMerge === '1'
      return {
        text,
        fill: extractFillColor(tcPr, theme),
        bold: firstRun?.bold,
        align: paragraphs[0]?.align,
        colSpan: colSpan && colSpan > 1 ? colSpan : undefined,
        rowSpan: rowSpan && rowSpan > 1 ? rowSpan : undefined,
        merged: merged || undefined
      }
    })
    return { heightPt, cells }
  })

  return { colWidthsPt, rows }
}

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp'
}

export function bytesToDataUrl(bytes: Uint8Array, zipPath: string): string | undefined {
  const ext = zipPath.split('.').pop()?.toLowerCase() ?? ''
  const mime = IMAGE_MIME_BY_EXT[ext]
  if (!mime) {
    return undefined
  }
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  const base64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64')
  return `data:${mime};base64,${base64}`
}

export function computeFastHash(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  const step = Math.max(1, Math.floor(bytes.length / 4096))
  for (let i = 0; i < bytes.length; i += step) {
    h1 ^= bytes[i]
    h1 = Math.imul(h1, 0x01000193)
    h2 ^= bytes[bytes.length - 1 - i]
    h2 = Math.imul(h2, 0x85ebca6b)
  }
  h1 ^= bytes.length
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0')
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0')
  return `${hex1}${hex2}`
}
