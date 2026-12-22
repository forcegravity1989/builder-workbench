import { randomBytes } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import {
  AntigravityImageTranscodeCache,
  mayContainInlineImages,
  optimizeAntigravityImagePayload,
  type AntigravityImageTranscoder
} from './antigravity-image-payload-optimizer'

function makeIncompressibleImage(bytes: number): string {
  return randomBytes(bytes).toString('base64')
}

describe('optimizeAntigravityImagePayload', () => {
  it('skips pure-text payloads via fast buffer pre-check without parsing', () => {
    const raw = Buffer.from(
      JSON.stringify({
        request: {
          contents: [{ role: 'user', parts: [{ text: 'hello world'.repeat(500) }] }]
        }
      }),
      'utf8'
    )
    expect(mayContainInlineImages(raw)).toBe(false)
    const result = optimizeAntigravityImagePayload(raw, { targetWireBytes: 100 })
    expect(result.optimized).toBe(false)
    expect(result.imagesFound).toBe(0)
  })

  it('progressively downscales camelCase and nested functionResponse inlineData images with LRU caching', () => {
    const img1 = makeIncompressibleImage(60_000)
    const img2 = makeIncompressibleImage(60_000)
    const payload = Buffer.from(
      JSON.stringify({
        request: {
          contents: [
            {
              role: 'user',
              parts: [
                { text: 'Check these images' },
                { inlineData: { mimeType: 'image/png', data: img1 } }
              ]
            },
            {
              role: 'user',
              parts: [
                {
                  thoughtSignature: 'sig-keep-me',
                  functionResponse: {
                    name: 'read_file',
                    response: { status: 'ok' },
                    parts: [{ inline_data: { mime_type: 'image/jpeg', data: img2 } }]
                  }
                }
              ]
            }
          ]
        }
      }),
      'utf8'
    )

    const transcoder = vi.fn<AntigravityImageTranscoder>(({ buffer, maxDimension }) => {
      // Simulate progressive shrinking as maxDimension drops.
      const scale = maxDimension >= 1280 ? 0.6 : maxDimension >= 960 ? 0.25 : 0.1
      return {
        buffer: buffer.subarray(0, Math.max(128, Math.floor(buffer.length * scale))),
        mimeType: 'image/jpeg'
      }
    })
    const cache = new AntigravityImageTranscodeCache()

    const first = optimizeAntigravityImagePayload(payload, {
      targetWireBytes: 45_000,
      transcoder,
      cache
    })
    expect(first.optimized).toBe(true)
    expect(first.imagesFound).toBe(2)
    expect(first.imagesReencoded).toBe(2)
    expect(first.imagesPruned).toBe(0)
    expect(first.gzipBody.length).toBeLessThanOrEqual(45_000)

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture JSON matches the expected request shape.
    const decoded = JSON.parse(gunzipSync(first.gzipBody).toString('utf8')) as {
      request: {
        contents: {
          parts: {
            inlineData?: { mimeType: string; data: string }
            thoughtSignature?: string
            functionResponse?: {
              name: string
              parts: { inline_data?: { mime_type: string; data: string } }[]
            }
          }[]
        }[]
      }
    }
    expect(decoded.request.contents[0]!.parts[1]!.inlineData?.mimeType).toBe('image/jpeg')
    expect(decoded.request.contents[1]!.parts[0]!.thoughtSignature).toBe('sig-keep-me')
    expect(decoded.request.contents[1]!.parts[0]!.functionResponse?.name).toBe('read_file')
    expect(
      decoded.request.contents[1]!.parts[0]!.functionResponse?.parts[0]!.inline_data?.mime_type
    ).toBe('image/jpeg')

    const callsAfterFirst = transcoder.mock.calls.length
    // Second run with the same images reuses cached transcoded blobs without invoking transcoder.
    const second = optimizeAntigravityImagePayload(payload, {
      targetWireBytes: 45_000,
      transcoder,
      cache
    })
    expect(second.optimized).toBe(true)
    expect(transcoder.mock.calls.length).toBe(callsAfterFirst)
  })

  it('prunes oldest historical images first when transcoding alone cannot meet wire budget', () => {
    const oldImg = makeIncompressibleImage(40_000)
    const midImg = makeIncompressibleImage(40_000)
    const newestImg = makeIncompressibleImage(20_000)
    const payload = Buffer.from(
      JSON.stringify({
        contents: [
          { role: 'user', parts: [{ inlineData: { mimeType: 'image/jpeg', data: oldImg } }] },
          { role: 'user', parts: [{ inlineData: { mimeType: 'image/jpeg', data: midImg } }] },
          { role: 'user', parts: [{ inlineData: { mimeType: 'image/jpeg', data: newestImg } }] }
        ]
      }),
      'utf8'
    )

    // Transcoder returns null (simulating already-minimal images or unavailable nativeImage).
    const result = optimizeAntigravityImagePayload(payload, {
      targetWireBytes: 30_000,
      transcoder: () => null
    })
    expect(result.optimized).toBe(true)
    expect(result.imagesFound).toBe(3)
    expect(result.imagesPruned).toBe(2)
    expect(result.gzipBody.length).toBeLessThanOrEqual(30_000)

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture JSON matches the expected contents shape.
    const decoded = JSON.parse(gunzipSync(result.gzipBody).toString('utf8')) as {
      contents: {
        parts: { text?: string; inlineData?: { mimeType: string; data: string } }[]
      }[]
    }
    expect(decoded.contents[0]!.parts[0]!.inlineData).toBeUndefined()
    expect(decoded.contents[0]!.parts[0]!.text).toContain('Image omitted from earlier context')
    expect(decoded.contents[1]!.parts[0]!.inlineData).toBeUndefined()
    // Newest image is preserved intact.
    expect(decoded.contents[2]!.parts[0]!.inlineData?.data).toBe(newestImg)
  })
})
