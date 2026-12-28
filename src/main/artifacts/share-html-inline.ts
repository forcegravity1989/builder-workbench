import { readFile, stat } from 'node:fs/promises'
import nativePath, { dirname, extname, isAbsolute } from 'node:path'

const MAX_RESOURCE_BYTES = 200 * 1024 * 1024
const MAX_IMPORT_DEPTH = 8

const ASSET_MIME: Record<string, string> = {
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon'
}

// The share service stores one HTML string, so relative stylesheets, their @import chain and
// url() assets would 404 on the share origin. Remote tuples require a reader bound to the live preview.
const HAS_LOCAL_ASSETS = /<(?:link|style|script|img|source|video|audio)\b|\sstyle\s*=/i

export type AssetReader = {
  dir: string
  paths: Pick<typeof nativePath, 'resolve' | 'dirname'>
  read: (path: string) => Promise<Buffer | null>
}

export async function inlineLocalHtmlAssets(
  content: string,
  sourceKey: string,
  reader?: AssetReader | null
): Promise<string> {
  const local = reader === undefined ? localBaseDir(sourceKey) : null
  const baseDir = local ? { dir: local, paths: nativePath, read: readResource } : reader
  if (!baseDir || !HAS_LOCAL_ASSETS.test(content)) {
    return content
  }
  try {
    return await inlineHtml(content, baseDir)
  } catch (error) {
    console.error('Workbench share asset inlining failed; uploading original content:', error)
    return content
  }
}

function localBaseDir(sourceKey: string): string | null {
  try {
    if (Array.isArray(JSON.parse(sourceKey))) {
      return null
    }
  } catch {
    // A plain filesystem path is not JSON.
  }
  return isAbsolute(sourceKey) ? dirname(sourceKey) : null
}

type Edit = { start: number; end: number; text: string }

// Consume quoted attributes and raw text before looking for asset-bearing elements.
const HTML_SCAN =
  /(?<comment><!--[\s\S]*?(?:-->|$))|(?<rawOpen><(?<rawText>script|textarea|title|xmp|iframe|noembed|noframes)(?=[\t\n\f\r />])(?:[^"'<>]|"[^"]*"|'[^']*')*>)[\s\S]*?(?:<\/\k<rawText>[\t\n\f\r ]*>|$)|(?<link><link(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>)|(?<styleOpen><style(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>)(?<styleBody>[\s\S]*?)<\/style\s*>|(?<tag><[a-z](?:[^"'<>]|"[^"]*"|'[^']*')*>)/gi

async function inlineHtml(content: string, baseDir: AssetReader): Promise<string> {
  const edits: Edit[] = []
  for (const match of content.matchAll(HTML_SCAN)) {
    const start = match.index ?? 0
    const link = match.groups?.link
    const styleOpen = match.groups?.styleOpen
    const tag = match.groups?.tag
    if (match.groups?.rawText?.toLowerCase() === 'script') {
      const opening = match.groups.rawOpen!
      const replacement = await inlineScript(opening, baseDir)
      if (replacement !== null) {
        edits.push({ start, end: start + opening.length, text: replacement })
      }
    } else if (link !== undefined) {
      const replacement = await inlineLinkTag(link, baseDir)
      if (replacement !== null) {
        edits.push({ start, end: start + match[0].length, text: replacement })
      }
    } else if (styleOpen !== undefined) {
      const body = match.groups?.styleBody ?? ''
      const processed = await inlineCss(body, baseDir, 0, new Set())
      if (processed !== body) {
        edits.push({
          start,
          end: start + match[0].length,
          text: `${styleOpen}${escapeStyleText(processed)}</style>`
        })
      }
    } else if (tag !== undefined) {
      const replacement = await inlineTagAssets(tag, baseDir)
      if (replacement !== null) {
        edits.push({ start, end: start + match[0].length, text: replacement })
      }
    }
  }
  return applyEdits(content, edits)
}

const ATTR = /([a-z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi

const TAG_NAME = /^<\s*([a-z][a-z0-9-]*)/i

const SCRIPT_ATTR =
  /[\t\n\f\r ]+([^\t\n\f\r "'<>/=]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r >]+)))?/g

async function inlineScript(tag: string, baseDir: AssetReader): Promise<string | null> {
  const attrs = Array.from(tag.matchAll(SCRIPT_ATTR))
  const first = (name: string) => attrs.find((attr) => attr[1]?.toLowerCase() === name)
  const value = (attr: RegExpMatchArray | undefined) => attr?.[2] ?? attr?.[3] ?? attr?.[4] ?? ''
  const explicitType = first('type')
  const language = value(first('language'))
  const type = explicitType ? value(explicitType) : language ? `text/${language}` : ''
  const src = first('src')
  const path = relativeLocalPath(value(src))
  if (!src || !path || /^[a-z]:|^[/\\]/i.test(path) || extname(path).toLowerCase() !== '.js') {
    return null
  }
  if (
    type &&
    !/^(?:(?:text|application)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))$/i.test(
      type.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '')
    )
  ) {
    return null
  }
  const bytes = await baseDir.read(baseDir.paths.resolve(baseDir.dir, path))
  if (!bytes) {
    return null
  }
  return applyEdits(tag, [
    {
      start: src.index,
      end: src.index + src[0].length,
      text: ` src="data:text/javascript;base64,${bytes.toString('base64')}"`
    }
  ])
}

// Image/media tags carry their source outside CSS, so `<style>` inlining alone leaves the share
// page's pictures pointing at files that only exist beside the original HTML.
const TAG_ASSET_ATTRS: Record<string, readonly string[]> = {
  img: ['src', 'srcset'],
  source: ['src', 'srcset'],
  video: ['src', 'poster'],
  audio: ['src']
}

async function inlineTagAssets(tag: string, baseDir: AssetReader): Promise<string | null> {
  const name = (TAG_NAME.exec(tag)?.[1] ?? '').toLowerCase()
  const assetAttrs = Object.hasOwn(TAG_ASSET_ATTRS, name) ? TAG_ASSET_ATTRS[name] : undefined
  const edits: Edit[] = []
  for (const match of tag.matchAll(ATTR)) {
    const attr = (match[1] ?? '').toLowerCase()
    const value = match[2] ?? match[3] ?? match[4] ?? ''
    let replacement: string | null = null
    if (attr === 'style') {
      replacement = await inlineCssUrls(value, baseDir)
    } else if (assetAttrs?.includes(attr)) {
      replacement =
        attr === 'srcset'
          ? await inlineSrcset(value, baseDir)
          : await inlineAssetRef(value, baseDir)
    }
    if (replacement === null || replacement === value) {
      continue
    }
    const start = match.index ?? 0
    edits.push({
      start,
      end: start + match[0].length,
      text: `${match[1]}="${escapeAttr(replacement)}"`
    })
  }
  return edits.length === 0 ? null : applyEdits(tag, edits)
}

async function inlineSrcset(raw: string, baseDir: AssetReader): Promise<string | null> {
  // Comma-separated commas live inside data URIs too; leave an already-inlined set untouched.
  if (raw.includes('data:')) {
    return null
  }
  let changed = false
  const candidates: string[] = []
  for (const part of raw.split(',')) {
    const candidate = part.trim()
    if (!candidate) {
      continue
    }
    const [url = '', ...descriptors] = candidate.split(/\s+/)
    const inlined = await inlineAssetRef(url, baseDir)
    if (inlined === null) {
      candidates.push(candidate)
      continue
    }
    changed = true
    candidates.push([inlined, ...descriptors].join(' '))
  }
  return changed ? candidates.join(', ') : null
}

async function inlineLinkTag(tag: string, baseDir: AssetReader): Promise<string | null> {
  const attrs = new Map<string, string>()
  for (const match of tag.matchAll(ATTR)) {
    attrs.set((match[1] ?? '').toLowerCase(), match[2] ?? match[3] ?? match[4] ?? '')
  }
  if ((attrs.get('rel') ?? '').trim().toLowerCase() !== 'stylesheet') {
    return null
  }
  const href = relativeLocalPath(attrs.get('href') ?? '')
  if (!href || extname(href).toLowerCase() !== '.css') {
    return null
  }
  const path = baseDir.paths.resolve(baseDir.dir, href)
  const css = await readResourceText(path, baseDir)
  if (css === null) {
    return null
  }
  const processed = await inlineCss(
    css,
    { ...baseDir, dir: baseDir.paths.dirname(path) },
    0,
    new Set([path])
  )
  const media = attrs.get('media')
  return `<style${media ? ` media="${escapeAttr(media)}"` : ''}>${escapeStyleText(processed)}</style>`
}

// Only relative references are read from disk; schemes, drive letters and leading slashes stay.
function relativeLocalPath(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.startsWith('#')) {
    return null
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return null
  }
  if (trimmed.startsWith('//') || trimmed.startsWith('/') || trimmed.startsWith('\\')) {
    return null
  }
  const pathPart = trimmed.split(/[?#]/)[0]
  if (!pathPart) {
    return null
  }
  try {
    return decodeURIComponent(pathPart)
  } catch {
    return pathPart
  }
}

const CSS_SCAN =
  /\/\*[\s\S]*?\*\/|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|(?<imp>@import\s+(?<impBody>[^;]+);)|url\(\s*(?:"(?<dq>[^"]*)"|'(?<sq>[^']*)'|(?<uq>[^)]*?))\s*\)/gi

async function inlineCss(
  css: string,
  cssDir: AssetReader,
  depth: number,
  seen: Set<string>
): Promise<string> {
  const edits: Edit[] = []
  for (const match of css.matchAll(CSS_SCAN)) {
    const start = match.index ?? 0
    const impBody = match.groups?.impBody
    if (impBody !== undefined) {
      const replacement = await inlineImport(impBody, cssDir, depth, seen)
      if (replacement !== null) {
        edits.push({ start, end: start + match[0].length, text: replacement })
      }
      continue
    }
    const edit = await urlAssetEdit(match, cssDir)
    if (edit !== null) {
      edits.push(edit)
    }
  }
  return applyEdits(css, edits)
}

// Only url() references, for CSS that is not a stylesheet resource (an element's style attribute).
async function inlineCssUrls(css: string, cssDir: AssetReader): Promise<string> {
  const edits: Edit[] = []
  for (const match of css.matchAll(CSS_SCAN)) {
    if (match.groups?.impBody !== undefined) {
      continue
    }
    const edit = await urlAssetEdit(match, cssDir)
    if (edit !== null) {
      edits.push(edit)
    }
  }
  return applyEdits(css, edits)
}

async function urlAssetEdit(match: RegExpMatchArray, cssDir: AssetReader): Promise<Edit | null> {
  const dq = match.groups?.dq
  const sq = match.groups?.sq
  const uq = match.groups?.uq
  if (dq === undefined && sq === undefined && uq === undefined) {
    return null
  }
  const replacement = await inlineAssetRef(dq ?? sq ?? uq ?? '', cssDir)
  if (replacement === null) {
    return null
  }
  const quote = dq !== undefined ? '"' : sq !== undefined ? "'" : ''
  const start = match.index ?? 0
  return {
    start,
    end: start + match[0].length,
    text: `url(${quote}${replacement}${quote})`
  }
}

async function inlineImport(
  body: string,
  cssDir: AssetReader,
  depth: number,
  seen: Set<string>
): Promise<string | null> {
  if (depth >= MAX_IMPORT_DEPTH) {
    return null
  }
  const reference =
    /^\s*(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)|"([^"]*)"|'([^']*)')/i.exec(body)
  if (!reference) {
    return null
  }
  const href = reference[1] ?? reference[2] ?? reference[3] ?? reference[4] ?? reference[5]
  const rel = relativeLocalPath(href ?? '')
  if (!rel || extname(rel).toLowerCase() !== '.css') {
    return null
  }
  const path = cssDir.paths.resolve(cssDir.dir, rel)
  if (seen.has(path)) {
    return null
  }
  const css = await readResourceText(path, cssDir)
  if (css === null) {
    return null
  }
  seen.add(path)
  const processed = await inlineCss(
    css,
    { ...cssDir, dir: cssDir.paths.dirname(path) },
    depth + 1,
    seen
  )
  // A file imported through two branches (diamond) must inline in both; only cycles are skipped.
  seen.delete(path)
  // Preserve import ordering and layer/supports/media grammar; only the resource URL changes.
  const data = Buffer.from(processed).toString('base64')
  return `@import url("data:text/css;base64,${data}")${body.slice(reference[0].length)};`
}

async function inlineAssetRef(raw: string, dir: AssetReader): Promise<string | null> {
  const rel = relativeLocalPath(raw)
  if (!rel) {
    return null
  }
  const mime = ASSET_MIME[extname(rel).toLowerCase()]
  if (!mime) {
    return null
  }
  const bytes = await dir.read(dir.paths.resolve(dir.dir, rel))
  if (bytes === null) {
    return null
  }
  const fragment = raw.trim().includes('#') ? raw.trim().slice(raw.trim().indexOf('#')) : ''
  return `data:${mime};base64,${bytes.toString('base64')}${fragment}`
}

async function readResourceText(path: string, reader: AssetReader): Promise<string | null> {
  const bytes = await reader.read(path)
  return bytes === null ? null : bytes.toString('utf8')
}

async function readResource(path: string): Promise<Buffer | null> {
  try {
    const info = await stat(path)
    if (!info.isFile() || info.size > MAX_RESOURCE_BYTES) {
      console.error('Workbench share inline skipped (not a file or too large):', path)
      return null
    }
    return await readFile(path)
  } catch (error) {
    console.error('Workbench share inline skipped (unreadable):', path, error)
    return null
  }
}

function applyEdits(content: string, edits: Edit[]): string {
  if (edits.length === 0) {
    return content
  }
  let out = ''
  let cursor = 0
  for (const edit of edits) {
    out += content.slice(cursor, edit.start) + edit.text
    cursor = edit.end
  }
  return out + content.slice(cursor)
}

function escapeAttr(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
}

function escapeStyleText(css: string): string {
  // HTML raw-text parsing recognizes end tags even inside CSS strings and comments.
  return css.replace(/<\/style/gi, (match) => `\\3c ${match.slice(1)}`)
}
