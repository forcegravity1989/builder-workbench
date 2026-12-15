import { crc32, gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import {
  AntigravityIncrementalGzipEngine,
  buildSingleMemberGzip,
  crc32Combine,
  deflateFinalBlock,
  deflateFullFlushBlock,
  type CompressedSegment
} from './antigravity-incremental-gzip'

function makeMultiTurnPayload(options: {
  requestId: string
  stableBody: string
  tailDelta?: string
  footer?: string
}): Buffer {
  const { requestId, stableBody, tailDelta = '', footer = '' } = options
  const json = `{"requestId":"${requestId}","project":"proj-1","request":{"contents":[${stableBody}${tailDelta}]${footer}}}`
  return Buffer.from(json, 'utf8')
}

function makeStableMessages(count: number): string {
  const parts: string[] = []
  for (let i = 0; i < count; i += 1) {
    parts.push(
      `{"role":"${i % 2 === 0 ? 'user' : 'model'}","parts":[{"text":"turn-${i} payload ${'abcdefghij0123456789'.repeat(8)}","thoughtSignature":"sig-${i}-${'x'.repeat(40)}"}]}`
    )
  }
  return parts.join(',')
}

describe('crc32Combine', () => {
  it('matches zlib.crc32 across arbitrary buffer splits and multi-segment combinations', () => {
    const samples = [
      [Buffer.alloc(0), Buffer.from('abc')],
      [Buffer.from('a'), Buffer.from('b')],
      [Buffer.from('hello '), Buffer.from('world!')],
      [Buffer.from('prefix-12345'.repeat(37)), Buffer.from('middle-xyz'.repeat(113))],
      [
        Buffer.from('{"requestId":"r1","contents":['),
        Buffer.from(makeStableMessages(80)),
        Buffer.from(',{"role":"user","parts":[{"text":"tail"}]}]}')
      ]
    ]
    for (const segments of samples) {
      const joined = Buffer.concat(segments)
      let combined = 0
      let length = 0
      for (const seg of segments) {
        const segCrc = crc32(seg) >>> 0
        combined = length === 0 ? segCrc : crc32Combine(combined, segCrc, seg.length)
        length += seg.length
      }
      expect(combined).toBe(crc32(joined) >>> 0)
    }
  })
})

describe('buildSingleMemberGzip', () => {
  it('round-trips byte-for-byte with gunzipSync across arbitrary split points', () => {
    const raw = Buffer.from(
      `{"requestId":"req-99","contents":[${makeStableMessages(40)}],"thoughtSignature":"sig-keep-verbatim"}`,
      'utf8'
    )
    const splitSets = [
      [0, raw.length],
      [1, raw.length],
      [17, 512, raw.length],
      [33, Math.floor(raw.length / 2), raw.length - 1, raw.length],
      [12, 4096, 8192, raw.length - 128, raw.length]
    ]
    for (const points of splitSets) {
      const segments: CompressedSegment[] = []
      let prev = 0
      for (let i = 0; i < points.length; i += 1) {
        const end = points[i]!
        const slice = raw.subarray(prev, end)
        if (i < points.length - 1) {
          if (slice.length > 0) {
            segments.push(deflateFullFlushBlock(slice, i === 1 ? 6 : 1))
          }
        } else {
          segments.push(deflateFinalBlock(slice, 1))
        }
        prev = end
      }
      const gzipped = buildSingleMemberGzip(segments)
      // Single RFC 1952 member header at byte 0 and valid 8-byte trailer at end.
      expect(gzipped[0]).toBe(0x1f)
      expect(gzipped[1]).toBe(0x8b)
      expect(gzipped.readUInt32LE(gzipped.length - 8)).toBe(crc32(raw) >>> 0)
      expect(gzipped.readUInt32LE(gzipped.length - 4)).toBe(raw.length >>> 0)
      expect(gunzipSync(gzipped).equals(raw)).toBe(true)
    }
  })
})

describe('AntigravityIncrementalGzipEngine', () => {
  it('skips compression below minCompressBytes', () => {
    const engine = new AntigravityIncrementalGzipEngine({ minCompressBytes: 1024 })
    const small = Buffer.from('{"small":true}')
    const res = engine.compress('s1', small)
    expect(res.compressed).toBe(false)
    expect(res.body.equals(small)).toBe(true)
    expect(res.rawBytes).toBe(small.length)
    expect(res.wireBytes).toBe(small.length)
  })

  it('hits cached stable block despite changing requestId prefix and preserves exact bytes', () => {
    const engine = new AntigravityIncrementalGzipEngine()
    const stableBody = makeStableMessages(160)

    const turn1 = makeMultiTurnPayload({ requestId: 'req-0001', stableBody })
    const res1 = engine.compress('session-a', turn1)
    expect(res1.compressed).toBe(true)
    expect(res1.cacheHit).toBe(false)
    expect(gunzipSync(res1.body).equals(turn1)).toBe(true)

    const turn2 = makeMultiTurnPayload({
      requestId: 'req-0002-longer-id',
      stableBody,
      tailDelta: ',{"role":"user","parts":[{"text":"new turn 2"}]}'
    })
    const res2 = engine.compress('session-a', turn2)
    expect(res2.compressed).toBe(true)
    expect(res2.cacheHit).toBe(true)
    expect(res2.reusedBytes).toBeGreaterThan(30_000)
    expect(gunzipSync(res2.body).equals(turn2)).toBe(true)
  })

  it('adapts when a large trailing footer causes divergence on turn 2 and hits cache on turn 3', () => {
    const engine = new AntigravityIncrementalGzipEngine()
    const stableBody = makeStableMessages(140)
    const largeFooter = `,"tools":[${'{"name":"tool","desc":"desc"},'.repeat(80)}{"name":"end"}]`

    const turn1 = makeMultiTurnPayload({ requestId: 'r1', stableBody, footer: largeFooter })
    const res1 = engine.compress('session-footer', turn1)
    expect(gunzipSync(res1.body).equals(turn1)).toBe(true)

    const turn2 = makeMultiTurnPayload({
      requestId: 'r2',
      stableBody,
      tailDelta: ',{"role":"user","parts":[{"text":"delta-2"}]}',
      footer: largeFooter
    })
    const res2 = engine.compress('session-footer', turn2)
    expect(gunzipSync(res2.body).equals(turn2)).toBe(true)

    const turn3 = makeMultiTurnPayload({
      requestId: 'r3',
      stableBody,
      tailDelta:
        ',{"role":"user","parts":[{"text":"delta-2"}]},{"role":"model","parts":[{"text":"delta-3"}]}',
      footer: largeFooter
    })
    const res3 = engine.compress('session-footer', turn3)
    expect(res3.cacheHit).toBe(true)
    expect(res3.reusedBytes).toBeGreaterThan(25_000)
    expect(gunzipSync(res3.body).equals(turn3)).toBe(true)
  })

  it('promotes grown tail chunks and enforces LRU session and memory bounds', () => {
    const engine = new AntigravityIncrementalGzipEngine({
      promoteChunkBytes: 20_000,
      maxSessions: 2
    })
    const stableBody = makeStableMessages(120)
    const bigDelta = `,${makeStableMessages(90)}`

    const t1 = makeMultiTurnPayload({ requestId: '1', stableBody })
    engine.compress('s1', t1)

    const t2 = makeMultiTurnPayload({ requestId: '2', stableBody, tailDelta: bigDelta })
    const r2 = engine.compress('s1', t2)
    expect(r2.cacheHit).toBe(true)
    expect(gunzipSync(r2.body).equals(t2)).toBe(true)

    const t3 = makeMultiTurnPayload({
      requestId: '3',
      stableBody,
      tailDelta: `${bigDelta},{"role":"user","parts":[{"text":"tiny"}]}`
    })
    const r3 = engine.compress('s1', t3)
    expect(r3.cacheHit).toBe(true)
    expect(r3.reusedBytes).toBeGreaterThan(r2.reusedBytes)
    expect(gunzipSync(r3.body).equals(t3)).toBe(true)

    engine.compress('s2', t1)
    engine.compress('s3', t1)
    expect(engine.cachedSessionCount).toBe(2)
    expect(engine.cacheMemoryBytes).toBeGreaterThan(0)
  })

  it('flags nearWireBudget when wireBytes reaches 85% of wireBudgetBytes', () => {
    const engine = new AntigravityIncrementalGzipEngine({
      wireBudgetBytes: 2_000,
      wireHighWaterRatio: 0.85
    })
    let state = 0x12345678
    const highEntropy = Buffer.allocUnsafe(2400)
    for (let i = 0; i < highEntropy.length; i += 1) {
      state ^= state << 13
      state ^= state >>> 17
      state ^= state << 5
      highEntropy[i] = state & 0xff
    }
    const res = engine.compress('budget-session', highEntropy)
    expect(res.wireBytes).toBeGreaterThanOrEqual(1700)
    expect(res.nearWireBudget).toBe(true)
  })

  it('continuously promotes stable blocks across 10+ growing turns with a 20KB trailing footer', () => {
    const engine = new AntigravityIncrementalGzipEngine()
    const largeFooter = `,"tools":[${Array.from(
      { length: 220 },
      (_, i) => `{"name":"tool_${i}","description":"schema-${'x'.repeat(55)}"}`
    ).join(',')}]`
    expect(largeFooter.length).toBeGreaterThan(20_000)

    let contents = makeStableMessages(600) // ~190 KB initial history
    const reusedHistory: number[] = []
    for (let turn = 1; turn <= 10; turn += 1) {
      if (turn > 1) {
        contents += `,${makeStableMessages(360)}` // +~115 KB per turn -> >1.2 MB by turn 10
      }
      const payload = makeMultiTurnPayload({
        requestId: `req-growth-${turn}`,
        stableBody: contents,
        footer: largeFooter
      })
      const result = engine.compress('long-session', payload)
      expect(gunzipSync(result.body).equals(payload)).toBe(true)
      reusedHistory.push(result.reusedBytes)
    }

    // Turn 10 raw payload > 1.2 MB and reusedBytes must continuously promote well past 800 KB.
    expect(reusedHistory[2]!).toBeGreaterThan(150_000)
    expect(reusedHistory[5]!).toBeGreaterThan(reusedHistory[2]! + 200_000)
    expect(reusedHistory[9]!).toBeGreaterThan(800_000)
  })
})
