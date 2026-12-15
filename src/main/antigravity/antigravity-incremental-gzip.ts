// Single-member RFC 1952 gzip encoder with Z_FULL_FLUSH stable-block caching and GF(2) crc32_combine.
// Preserves request bytes verbatim (never parses or mutates JSON) while avoiding re-compressing
// unchanged multi-turn history blocks on every Antigravity request.

import { constants as zlibConstants, crc32, deflateRawSync, gzipSync } from 'node:zlib'

const GZIP_HEADER = Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x03])
const CONTENTS_ANCHOR = Buffer.from('"contents":[')
const ANCHOR_SAMPLE_BYTES = 64
const MAX_PREFIX_SCAN_BYTES = 65_536
const TAIL_MARGIN_BYTES = 512
const CRC32_POLYNOMIAL = 0xedb88320
const GF2_DIM = 32
const gf2OddScratch = new Uint32Array(GF2_DIM)
const gf2EvenScratch = new Uint32Array(GF2_DIM)

export const DEFAULT_MIN_COMPRESS_BYTES = 1024
export const DEFAULT_WIRE_BUDGET_BYTES = 1_000_000
export const DEFAULT_WIRE_HIGH_WATER_RATIO = 0.85

export type CompressedSegment = {
  deflate: Buffer
  crc32: number
  rawLength: number
}

export type IncrementalGzipOptions = {
  minCompressBytes?: number
  minCacheBlockBytes?: number
  promoteChunkBytes?: number
  maxCachedBlocksPerSession?: number
  maxSessions?: number
  maxCacheMemoryBytes?: number
  wireBudgetBytes?: number
  wireHighWaterRatio?: number
}

export type IncrementalGzipResult = {
  compressed: boolean
  body: Buffer
  rawBytes: number
  wireBytes: number
  cacheHit: boolean
  reusedBytes: number
  durationMs: number
  nearWireBudget: boolean
  wireBudgetBytes: number
}

type CachedBlock = CompressedSegment & {
  raw: Buffer
}

type SessionCacheEntry = {
  anchor: Buffer
  blocks: CachedBlock[]
  memoryBytes: number
  footerMarginBytes: number
}

function gf2MatrixTimes(mat: Uint32Array, vec: number): number {
  let sum = 0
  let v = vec >>> 0
  let i = 0
  while (v !== 0) {
    if ((v & 1) !== 0) {
      sum = (sum ^ mat[i]!) >>> 0
    }
    v >>>= 1
    i += 1
  }
  return sum >>> 0
}

function gf2MatrixSquare(square: Uint32Array, mat: Uint32Array): void {
  for (let n = 0; n < GF2_DIM; n += 1) {
    square[n] = gf2MatrixTimes(mat, mat[n]!)
  }
}

/** Combine two CRC-32 checksums in O(log(len2)) using GF(2) matrix squaring (zlib crc32_combine). */
export function crc32Combine(crc1: number, crc2: number, len2: number): number {
  let remaining = Math.trunc(len2)
  if (remaining <= 0) {
    return crc1 >>> 0
  }
  const odd = gf2OddScratch
  const even = gf2EvenScratch
  odd[0] = CRC32_POLYNOMIAL
  let row = 1
  for (let n = 1; n < GF2_DIM; n += 1) {
    odd[n] = row
    row <<= 1
  }
  gf2MatrixSquare(even, odd)
  gf2MatrixSquare(odd, even)

  let combined = crc1 >>> 0
  while (remaining > 0) {
    gf2MatrixSquare(even, odd)
    if ((remaining & 1) !== 0) {
      combined = gf2MatrixTimes(even, combined)
    }
    remaining = Math.floor(remaining / 2)
    if (remaining === 0) {
      break
    }
    gf2MatrixSquare(odd, even)
    if ((remaining & 1) !== 0) {
      combined = gf2MatrixTimes(odd, combined)
    }
    remaining = Math.floor(remaining / 2)
  }
  return (combined ^ (crc2 >>> 0)) >>> 0
}

/** Deflate a non-final segment with Z_FULL_FLUSH so it can be spliced into a single gzip member. */
export function deflateFullFlushBlock(raw: Buffer, level: number): CompressedSegment {
  const deflate = deflateRawSync(raw, {
    level,
    flush: zlibConstants.Z_FULL_FLUSH,
    finishFlush: zlibConstants.Z_FULL_FLUSH
  })
  return {
    deflate,
    crc32: crc32(raw) >>> 0,
    rawLength: raw.length
  }
}

/** Deflate the final segment with Z_FINISH to close a single gzip member stream. */
export function deflateFinalBlock(raw: Buffer, level: number): CompressedSegment {
  const deflate = deflateRawSync(raw, {
    level,
    flush: zlibConstants.Z_FINISH,
    finishFlush: zlibConstants.Z_FINISH
  })
  return {
    deflate,
    crc32: crc32(raw) >>> 0,
    rawLength: raw.length
  }
}

/** Assemble pre-deflated raw segments into one valid RFC 1952 single-member gzip buffer. */
export function buildSingleMemberGzip(segments: readonly CompressedSegment[]): Buffer {
  const parts: Buffer[] = [GZIP_HEADER]
  let combinedCrc = 0
  let totalLength = 0
  for (const segment of segments) {
    parts.push(segment.deflate)
    combinedCrc =
      totalLength === 0
        ? segment.crc32 >>> 0
        : crc32Combine(combinedCrc, segment.crc32, segment.rawLength)
    totalLength += segment.rawLength
  }
  const trailer = Buffer.allocUnsafe(8)
  trailer.writeUInt32LE(combinedCrc >>> 0, 0)
  trailer.writeUInt32LE(totalLength >>> 0, 4)
  parts.push(trailer)
  return Buffer.concat(parts)
}

function longestCommonPrefixLength(body: Buffer, offset: number, expected: Buffer): number {
  const maxLen = Math.min(body.length - offset, expected.length)
  const step = 4096
  let matched = 0
  while (matched + step <= maxLen) {
    if (
      !body
        .subarray(offset + matched, offset + matched + step)
        .equals(expected.subarray(matched, matched + step))
    ) {
      break
    }
    matched += step
  }
  while (matched < maxLen && body[offset + matched] === expected[matched]) {
    matched += 1
  }
  return matched
}

function findStableStartOffset(body: Buffer): number {
  const scanLimit = Math.min(body.length, MAX_PREFIX_SCAN_BYTES)
  const anchorIndex = body.subarray(0, scanLimit).indexOf(CONTENTS_ANCHOR)
  return Math.max(anchorIndex, 0)
}

function createCachedBlock(rawSlice: Buffer, level: number): CachedBlock {
  const raw = Buffer.from(rawSlice)
  const segment = deflateFullFlushBlock(raw, level)
  return { ...segment, raw }
}

function blockMemoryBytes(block: CachedBlock): number {
  return block.raw.length + block.deflate.length
}

export class AntigravityIncrementalGzipEngine {
  private readonly minCompressBytes: number
  private readonly minCacheBlockBytes: number
  private readonly promoteChunkBytes: number
  private readonly maxCachedBlocksPerSession: number
  private readonly maxSessions: number
  private readonly maxCacheMemoryBytes: number
  private readonly wireBudgetBytes: number
  private readonly wireHighWaterBytes: number
  private readonly cache = new Map<string, SessionCacheEntry>()
  private totalCacheMemoryBytes = 0

  constructor(options: IncrementalGzipOptions = {}) {
    this.minCompressBytes = options.minCompressBytes ?? DEFAULT_MIN_COMPRESS_BYTES
    this.minCacheBlockBytes = options.minCacheBlockBytes ?? 16_384
    this.promoteChunkBytes = options.promoteChunkBytes ?? 32_768
    this.maxCachedBlocksPerSession = options.maxCachedBlocksPerSession ?? 64
    this.maxSessions = options.maxSessions ?? 16
    this.maxCacheMemoryBytes = options.maxCacheMemoryBytes ?? 32 * 1024 * 1024
    this.wireBudgetBytes = options.wireBudgetBytes ?? DEFAULT_WIRE_BUDGET_BYTES
    const ratio = options.wireHighWaterRatio ?? DEFAULT_WIRE_HIGH_WATER_RATIO
    this.wireHighWaterBytes = Math.floor(this.wireBudgetBytes * ratio)
  }

  get cacheMemoryBytes(): number {
    return this.totalCacheMemoryBytes
  }

  get cachedSessionCount(): number {
    return this.cache.size
  }

  clearSession(sessionKey: string): void {
    const existing = this.cache.get(sessionKey)
    if (!existing) {
      return
    }
    this.totalCacheMemoryBytes -= existing.memoryBytes
    this.cache.delete(sessionKey)
  }

  clearAll(): void {
    this.cache.clear()
    this.totalCacheMemoryBytes = 0
  }

  compress(sessionKey: string, body: Buffer): IncrementalGzipResult {
    const startedAt = performance.now()
    if (body.length < this.minCompressBytes) {
      return this.finishResult(false, body, body.length, false, 0, startedAt)
    }

    const existing = this.touchSession(sessionKey)
    if (existing && existing.blocks.length > 0) {
      const scanLimit = Math.min(body.length, MAX_PREFIX_SCAN_BYTES + existing.anchor.length)
      const anchorPos = body.subarray(0, scanLimit).indexOf(existing.anchor)
      if (anchorPos !== -1 && anchorPos <= MAX_PREFIX_SCAN_BYTES) {
        const hit = this.tryCacheHit(sessionKey, body, existing, anchorPos, startedAt)
        if (hit) {
          return hit
        }
        const splitLen = longestCommonPrefixLength(body, anchorPos, existing.blocks[0]!.raw)
        if (splitLen >= this.minCacheBlockBytes) {
          const footerMargin = Math.max(
            existing.footerMarginBytes,
            existing.blocks[0]!.rawLength - splitLen + TAIL_MARGIN_BYTES
          )
          return this.compressAndCacheRange(
            sessionKey,
            body,
            anchorPos,
            anchorPos + splitLen,
            startedAt,
            footerMargin
          )
        }
      }
    }

    const stableStart = findStableStartOffset(body)
    const stableEnd = body.length - TAIL_MARGIN_BYTES
    if (stableEnd - stableStart >= this.minCacheBlockBytes) {
      return this.compressAndCacheRange(sessionKey, body, stableStart, stableEnd, startedAt)
    }

    const gzipped = gzipSync(body, { level: 6 })
    return this.finishResult(true, gzipped, body.length, false, 0, startedAt)
  }

  private tryCacheHit(
    sessionKey: string,
    body: Buffer,
    entry: SessionCacheEntry,
    anchorPos: number,
    startedAt: number
  ): IncrementalGzipResult | null {
    const reusedBlocks: CachedBlock[] = []
    let cursor = anchorPos
    let reusedBytes = 0
    let footerMargin = entry.footerMarginBytes
    let cacheUpdated = false
    for (const block of entry.blocks) {
      if (
        cursor + block.rawLength <= body.length &&
        body.subarray(cursor, cursor + block.rawLength).equals(block.raw)
      ) {
        reusedBlocks.push(block)
        cursor += block.rawLength
        reusedBytes += block.rawLength
        continue
      }
      // Trim a trailing block whose tail included a moving JSON footer so promotion keeps growing.
      if (reusedBlocks.length > 0) {
        const splitLen = longestCommonPrefixLength(body, cursor, block.raw)
        if (splitLen >= this.minCacheBlockBytes) {
          const trimmed = createCachedBlock(body.subarray(cursor, cursor + splitLen), 6)
          reusedBlocks.push(trimmed)
          cursor += splitLen
          footerMargin = Math.max(footerMargin, block.rawLength - splitLen + TAIL_MARGIN_BYTES)
          cacheUpdated = true
        }
      }
      break
    }
    if (reusedBlocks.length === 0) {
      return null
    }

    const segments: CompressedSegment[] = []
    if (anchorPos > 0) {
      segments.push(deflateFullFlushBlock(body.subarray(0, anchorPos), 1))
    }
    segments.push(...reusedBlocks)

    const remaining = body.length - cursor
    if (
      remaining >= this.promoteChunkBytes + footerMargin &&
      reusedBlocks.length < this.maxCachedBlocksPerSession
    ) {
      const promoteEnd = body.length - footerMargin
      const promoted = createCachedBlock(body.subarray(cursor, promoteEnd), 6)
      reusedBlocks.push(promoted)
      segments.push(promoted)
      cursor = promoteEnd
      cacheUpdated = true
    }

    if (cacheUpdated) {
      this.storeSessionBlocks(sessionKey, reusedBlocks, footerMargin)
    }

    segments.push(deflateFinalBlock(body.subarray(cursor), 1))
    const gzipped = buildSingleMemberGzip(segments)
    return this.finishResult(true, gzipped, body.length, true, reusedBytes, startedAt)
  }

  private compressAndCacheRange(
    sessionKey: string,
    body: Buffer,
    stableStart: number,
    stableEnd: number,
    startedAt: number,
    footerMarginBytes = TAIL_MARGIN_BYTES
  ): IncrementalGzipResult {
    const segments: CompressedSegment[] = []
    if (stableStart > 0) {
      segments.push(deflateFullFlushBlock(body.subarray(0, stableStart), 1))
    }
    const stableBlock = createCachedBlock(body.subarray(stableStart, stableEnd), 6)
    segments.push(stableBlock)
    segments.push(deflateFinalBlock(body.subarray(stableEnd), 1))
    this.storeSessionBlocks(sessionKey, [stableBlock], footerMarginBytes)
    const gzipped = buildSingleMemberGzip(segments)
    return this.finishResult(true, gzipped, body.length, false, 0, startedAt)
  }

  private finishResult(
    compressed: boolean,
    body: Buffer,
    rawBytes: number,
    cacheHit: boolean,
    reusedBytes: number,
    startedAt: number
  ): IncrementalGzipResult {
    return {
      compressed,
      body,
      rawBytes,
      wireBytes: body.length,
      cacheHit,
      reusedBytes,
      durationMs: performance.now() - startedAt,
      nearWireBudget: body.length >= this.wireHighWaterBytes,
      wireBudgetBytes: this.wireBudgetBytes
    }
  }

  private touchSession(sessionKey: string): SessionCacheEntry | undefined {
    const existing = this.cache.get(sessionKey)
    if (!existing) {
      return undefined
    }
    this.cache.delete(sessionKey)
    this.cache.set(sessionKey, existing)
    return existing
  }

  private storeSessionBlocks(
    sessionKey: string,
    blocks: CachedBlock[],
    footerMarginBytes = TAIL_MARGIN_BYTES
  ): void {
    this.clearSession(sessionKey)
    if (blocks.length === 0) {
      return
    }
    const memoryBytes = blocks.reduce((sum, block) => sum + blockMemoryBytes(block), 0)
    if (memoryBytes > this.maxCacheMemoryBytes) {
      return
    }
    const anchor = Buffer.from(blocks[0]!.raw.subarray(0, ANCHOR_SAMPLE_BYTES))
    this.cache.set(sessionKey, { anchor, blocks, memoryBytes, footerMarginBytes })
    this.totalCacheMemoryBytes += memoryBytes
    this.evictIfNeeded(sessionKey)
  }

  private evictIfNeeded(protectedKey: string): void {
    for (const [key] of this.cache) {
      if (
        this.cache.size <= this.maxSessions &&
        this.totalCacheMemoryBytes <= this.maxCacheMemoryBytes
      ) {
        break
      }
      if (key === protectedKey) {
        continue
      }
      this.clearSession(key)
    }
  }
}
