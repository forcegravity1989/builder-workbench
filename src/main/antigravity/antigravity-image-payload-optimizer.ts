// In-flight inline image payload optimizer and FunctionResponsePart schema sanitizer for
// Antigravity (`agy acp` / Gemini API) POST requests.
// 1) Sanitizes any illegal non-media fields (such as `text`) inside `function_response.parts` /
//    `functionResponse.parts` by migrating text into `response`, preventing Gemini HTTP 400
//    INVALID_ARGUMENT across `/compact`, normal turns, and replayed/dirty sessions.
// 2) When a request's gzipped wire size exceeds the safe upload budget (e.g. 850 KB under a
//    ~1 MB corporate gateway cutoff), progressively downscales/re-encodes `inlineData` images
//    to JPEG (with content-addressed LRU caching) and, as a last resort, prunes oldest
//    historical images while preserving `thoughtSignature` and valid Gemini tool schema.

import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import {
  appendNoteToFunctionResponse,
  collectContentContainers,
  hasValidFunctionResponsePartMedia,
  mayContainFunctionResponseParts,
  migrateIllegalFunctionResponsePartText,
  sanitizeFunctionResponsePartsInObject,
  type FunctionResponseFieldKey,
  type FunctionResponseHost
} from './antigravity-function-response-sanitizer'

export {
  mayContainFunctionResponseParts,
  sanitizeAntigravityFunctionResponseParts,
  sanitizeFunctionResponsePartsInObject,
  type AntigravityPayloadSanitizeResult
} from './antigravity-function-response-sanitizer'

export type AntigravityImageTranscodeInput = {
  buffer: Buffer
  mimeType: string
  maxDimension: number
  jpegQuality: number
}

export type AntigravityImageTranscodeResult = {
  buffer: Buffer
  mimeType: string
}

export type AntigravityImageTranscoder = (
  input: AntigravityImageTranscodeInput
) => AntigravityImageTranscodeResult | null

export type AntigravityImageOptimizeOptions = {
  targetWireBytes: number
  transcoder?: AntigravityImageTranscoder
  cache?: AntigravityImageTranscodeCache
  gzipLevel?: number
}

export type AntigravityImageOptimizeResult = {
  optimized: boolean
  rawBody: Buffer
  gzipBody: Buffer
  imagesFound: number
  imagesReencoded: number
  imagesPruned: number
  sanitizedParts: number
}

type InlineImageFieldKey = 'inlineData' | 'inline_data'
type MimeFieldKey = 'mimeType' | 'mime_type'

type DiscoveredImageRef = {
  parentPart: Record<string, unknown>
  hostFunctionResponse: FunctionResponseHost | null
  inlineKey: InlineImageFieldKey
  mimeKey: MimeFieldKey
  mimeType: string
  originalBase64: string
  originalDecodedBytes: number
  currentBase64: string
  currentMimeType: string
  pruned: boolean
}

type TranscodeStep = {
  maxDimension: number
  jpegQuality: number
}

const TRANSCODE_LADDER: readonly TranscodeStep[] = [
  { maxDimension: 1280, jpegQuality: 75 },
  { maxDimension: 960, jpegQuality: 60 },
  { maxDimension: 768, jpegQuality: 45 },
  { maxDimension: 512, jpegQuality: 35 }
]

const INLINE_DATA_CAMEL = Buffer.from('"inlineData"')
const INLINE_DATA_SNAKE = Buffer.from('"inline_data"')
const DEFAULT_MAX_CACHE_ENTRIES = 64
const DEFAULT_MAX_CACHE_BYTES = 16 * 1024 * 1024

type CachedTranscodeEntry = {
  base64: string
  mimeType: string
  bytes: number
}

export class AntigravityImageTranscodeCache {
  private readonly maxEntries: number
  private readonly maxBytes: number
  private readonly entries = new Map<string, CachedTranscodeEntry>()
  private totalBytes = 0

  constructor(options: { maxEntries?: number; maxBytes?: number } = {}) {
    this.maxEntries = Math.max(1, Math.trunc(options.maxEntries ?? DEFAULT_MAX_CACHE_ENTRIES))
    this.maxBytes = Math.max(1024, Math.trunc(options.maxBytes ?? DEFAULT_MAX_CACHE_BYTES))
  }

  get size(): number {
    return this.entries.size
  }

  get(key: string): { base64: string; mimeType: string } | undefined {
    const existing = this.entries.get(key)
    if (!existing) {
      return undefined
    }
    this.entries.delete(key)
    this.entries.set(key, existing)
    return { base64: existing.base64, mimeType: existing.mimeType }
  }

  set(key: string, value: { base64: string; mimeType: string }): void {
    const bytes = value.base64.length
    if (bytes > this.maxBytes) {
      return
    }
    const existing = this.entries.get(key)
    if (existing) {
      this.totalBytes -= existing.bytes
      this.entries.delete(key)
    }
    this.entries.set(key, { ...value, bytes })
    this.totalBytes += bytes
    for (const [candidateKey, candidate] of this.entries) {
      if (this.entries.size <= this.maxEntries && this.totalBytes <= this.maxBytes) {
        break
      }
      if (candidateKey === key) {
        continue
      }
      this.entries.delete(candidateKey)
      this.totalBytes -= candidate.bytes
    }
  }

  clear(): void {
    this.entries.clear()
    this.totalBytes = 0
  }
}

let defaultImageTranscoder: AntigravityImageTranscoder | null = null

export function registerDefaultAntigravityImageTranscoder(
  transcoder: AntigravityImageTranscoder | null
): void {
  defaultImageTranscoder = transcoder
}

export function getDefaultAntigravityImageTranscoder(): AntigravityImageTranscoder | null {
  return defaultImageTranscoder
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function collectInlineImagesFromParts(
  parts: unknown,
  out: DiscoveredImageRef[],
  hostFunctionResponse: FunctionResponseHost | null = null
): void {
  if (!Array.isArray(parts)) {
    return
  }
  for (const part of parts) {
    if (!isRecord(part)) {
      continue
    }
    const inlineKey: InlineImageFieldKey | null = isRecord(part.inlineData)
      ? 'inlineData'
      : isRecord(part.inline_data)
        ? 'inline_data'
        : null
    if (inlineKey !== null) {
      const inlineObj = part[inlineKey]
      if (!isRecord(inlineObj)) {
        continue
      }
      const mimeKey: MimeFieldKey | null =
        typeof inlineObj.mimeType === 'string'
          ? 'mimeType'
          : typeof inlineObj.mime_type === 'string'
            ? 'mime_type'
            : null
      const mimeRaw = mimeKey ? inlineObj[mimeKey] : undefined
      const mimeType = typeof mimeRaw === 'string' ? mimeRaw : ''
      const data = typeof inlineObj.data === 'string' ? inlineObj.data : ''
      if (mimeKey && mimeType.toLowerCase().startsWith('image/') && data.length > 0) {
        out.push({
          parentPart: part,
          hostFunctionResponse,
          inlineKey,
          mimeKey,
          mimeType,
          originalBase64: data,
          originalDecodedBytes: Math.floor((data.length * 3) / 4),
          currentBase64: data,
          currentMimeType: mimeType,
          pruned: false
        })
      }
    }
    const fnKey: FunctionResponseFieldKey | null = isRecord(part.functionResponse)
      ? 'functionResponse'
      : isRecord(part.function_response)
        ? 'function_response'
        : null
    if (fnKey !== null) {
      const fnResponse = part[fnKey]
      if (isRecord(fnResponse) && Array.isArray(fnResponse.parts)) {
        collectInlineImagesFromParts(fnResponse.parts, out, { fnResponse, fnKey })
      }
    }
  }
}

function collectInlineImages(root: Record<string, unknown>): DiscoveredImageRef[] {
  const out: DiscoveredImageRef[] = []
  for (const container of collectContentContainers(root)) {
    if (Array.isArray(container.contents)) {
      for (const content of container.contents) {
        if (isRecord(content)) {
          collectInlineImagesFromParts(content.parts, out)
        }
      }
    }
  }
  return out
}

function formatOmittedImagePlaceholder(mimeType: string, originalBytes: number): string {
  const kb = Math.max(1, Math.round(originalBytes / 1024))
  return `[Image omitted from earlier context to stay within network upload limit (original: ${mimeType}, ${kb} KB)]`
}

function applyImageMutation(ref: DiscoveredImageRef, base64: string, mimeType: string): void {
  const inlineObj = ref.parentPart[ref.inlineKey]
  if (!isRecord(inlineObj)) {
    return
  }
  inlineObj.data = base64
  inlineObj[ref.mimeKey] = mimeType
  ref.currentBase64 = base64
  ref.currentMimeType = mimeType
}

function appendOmittedImageNoteToFunctionResponse(
  host: FunctionResponseHost,
  placeholder: string
): void {
  appendNoteToFunctionResponse(host, placeholder, 'omitted-image')
}

function pruneImagePart(ref: DiscoveredImageRef): void {
  delete ref.parentPart[ref.inlineKey]
  const placeholder = formatOmittedImagePlaceholder(ref.mimeType, ref.originalDecodedBytes)
  if (ref.hostFunctionResponse) {
    // Gemini FunctionResponsePart only allows media data (inline_data/file_data), never `text`.
    migrateIllegalFunctionResponsePartText(ref.hostFunctionResponse, ref.parentPart)
    const { fnResponse } = ref.hostFunctionResponse
    const fnParts = fnResponse.parts
    if (Array.isArray(fnParts)) {
      const idx = fnParts.indexOf(ref.parentPart)
      if (idx !== -1 && !hasValidFunctionResponsePartMedia(ref.parentPart)) {
        fnParts.splice(idx, 1)
      }
      if (fnParts.length === 0) {
        delete fnResponse.parts
      }
    }
    appendOmittedImageNoteToFunctionResponse(ref.hostFunctionResponse, placeholder)
  } else {
    ref.parentPart.text =
      typeof ref.parentPart.text === 'string' && ref.parentPart.text.length > 0
        ? `${ref.parentPart.text}\n${placeholder}`
        : placeholder
  }
  ref.pruned = true
}

function serializeAndGzip(
  parsed: Record<string, unknown>,
  gzipLevel: number
): { rawBody: Buffer; gzipBody: Buffer } {
  const rawBody = Buffer.from(JSON.stringify(parsed), 'utf8')
  const gzipBody = gzipSync(rawBody, { level: gzipLevel })
  return { rawBody, gzipBody }
}

/** Fast pre-check before JSON parsing to avoid touching pure-text payloads. */
export function mayContainInlineImages(rawJson: Buffer): boolean {
  return rawJson.includes(INLINE_DATA_CAMEL) || rawJson.includes(INLINE_DATA_SNAKE)
}

/** Optimize inline images inside an Antigravity/Gemini JSON request so its gzipped wire size
 *  fits within `targetWireBytes`. Returns `{ optimized: false }` when no images are present or
 *  optimization cannot reduce wire size. */
export function optimizeAntigravityImagePayload(
  rawJson: Buffer,
  options: AntigravityImageOptimizeOptions
): AntigravityImageOptimizeResult {
  const gzipLevel = options.gzipLevel ?? 6
  const unchanged = (): AntigravityImageOptimizeResult => ({
    optimized: false,
    rawBody: rawJson,
    gzipBody: Buffer.alloc(0),
    imagesFound: 0,
    imagesReencoded: 0,
    imagesPruned: 0,
    sanitizedParts: 0
  })

  const hasImagesHint = mayContainInlineImages(rawJson)
  const hasFnPartsHint = mayContainFunctionResponseParts(rawJson)
  if (!hasImagesHint && !hasFnPartsHint) {
    return unchanged()
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson.toString('utf8'))
  } catch {
    return unchanged()
  }
  if (!isRecord(parsed)) {
    return unchanged()
  }

  const sanitizedParts = hasFnPartsHint ? sanitizeFunctionResponsePartsInObject(parsed) : 0
  const images = hasImagesHint ? collectInlineImages(parsed) : []
  if (images.length === 0) {
    if (sanitizedParts === 0) {
      return unchanged()
    }
    const sanitizedSerialized = serializeAndGzip(parsed, gzipLevel)
    return {
      optimized: true,
      rawBody: sanitizedSerialized.rawBody,
      gzipBody: sanitizedSerialized.gzipBody,
      imagesFound: 0,
      imagesReencoded: 0,
      imagesPruned: 0,
      sanitizedParts
    }
  }

  const transcoder = options.transcoder ?? defaultImageTranscoder
  const cache = options.cache
  const reencodedIndices = new Set<number>()
  let best: { rawBody: Buffer; gzipBody: Buffer } | null = null

  // Tier 1: Progressively downscale and JPEG-reencode inline images (newest and oldest alike).
  if (transcoder) {
    const decodedCache = new Map<number, { buffer: Buffer; digest: string }>()
    for (const step of TRANSCODE_LADDER) {
      let stepChanged = false
      for (let i = 0; i < images.length; i += 1) {
        const ref = images[i]!
        if (ref.pruned) {
          continue
        }
        let decoded = decodedCache.get(i)
        if (!decoded) {
          const buffer = Buffer.from(ref.originalBase64, 'base64')
          const digest = createHash('sha256').update(buffer).digest('hex')
          decoded = { buffer, digest }
          decodedCache.set(i, decoded)
        }
        const cacheKey = `${decoded.digest}:${step.maxDimension}:${step.jpegQuality}`
        let candidate = cache?.get(cacheKey)
        if (!candidate) {
          const transcoded = transcoder({
            buffer: decoded.buffer,
            mimeType: ref.mimeType,
            maxDimension: step.maxDimension,
            jpegQuality: step.jpegQuality
          })
          if (transcoded && transcoded.buffer.length > 0) {
            candidate = {
              base64: transcoded.buffer.toString('base64'),
              mimeType: transcoded.mimeType
            }
            cache?.set(cacheKey, candidate)
          }
        }
        if (candidate && candidate.base64.length < ref.currentBase64.length) {
          applyImageMutation(ref, candidate.base64, candidate.mimeType)
          reencodedIndices.add(i)
          stepChanged = true
        }
      }
      if (!stepChanged) {
        continue
      }
      best = serializeAndGzip(parsed, gzipLevel)
      if (best.gzipBody.length <= options.targetWireBytes) {
        return {
          optimized: true,
          rawBody: best.rawBody,
          gzipBody: best.gzipBody,
          imagesFound: images.length,
          imagesReencoded: reencodedIndices.size,
          imagesPruned: 0,
          sanitizedParts
        }
      }
    }
  }

  // Tier 2: Still above target budget — prune oldest historical images first while keeping
  // the most recent images intact whenever possible.
  let imagesPruned = 0
  for (let i = 0; i < images.length; i += 1) {
    const ref = images[i]!
    pruneImagePart(ref)
    imagesPruned += 1
    best = serializeAndGzip(parsed, gzipLevel)
    if (best.gzipBody.length <= options.targetWireBytes) {
      break
    }
  }

  if (!best) {
    if (sanitizedParts === 0) {
      return unchanged()
    }
    best = serializeAndGzip(parsed, gzipLevel)
  }

  return {
    optimized: true,
    rawBody: best.rawBody,
    gzipBody: best.gzipBody,
    imagesFound: images.length,
    imagesReencoded: reencodedIndices.size,
    imagesPruned,
    sanitizedParts
  }
}
