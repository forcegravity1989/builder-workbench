import { randomBytes } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import {
  AntigravityImageTranscodeCache,
  mayContainInlineImages,
  optimizeAntigravityImagePayload,
  sanitizeAntigravityFunctionResponseParts,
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

  it('removes pruned snake_case function_response.parts without writing text and deletes empty parts', () => {
    const thumb1 = makeIncompressibleImage(40_000)
    const thumb2 = makeIncompressibleImage(40_000)
    const newestImg = makeIncompressibleImage(20_000)
    const payload = Buffer.from(
      JSON.stringify({
        request: {
          contents: [
            {
              role: 'user',
              parts: [
                {
                  function_response: {
                    name: 'read_file',
                    response: { path: 'thumb_1.jpg' },
                    parts: [{ inline_data: { mime_type: 'image/jpeg', data: thumb1 } }]
                  }
                },
                {
                  function_response: {
                    name: 'read_file',
                    response: { path: 'thumb_2.jpg' },
                    parts: [{ inline_data: { mime_type: 'image/png', data: thumb2 } }]
                  }
                }
              ]
            },
            {
              role: 'user',
              parts: [{ inline_data: { mime_type: 'image/jpeg', data: newestImg } }]
            }
          ]
        }
      }),
      'utf8'
    )

    const result = optimizeAntigravityImagePayload(payload, {
      targetWireBytes: 30_000,
      transcoder: () => null
    })
    expect(result.optimized).toBe(true)
    expect(result.imagesFound).toBe(3)
    expect(result.imagesPruned).toBe(2)
    expect(result.gzipBody.length).toBeLessThanOrEqual(30_000)

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture JSON matches the expected request shape.
    const decoded = JSON.parse(gunzipSync(result.gzipBody).toString('utf8')) as {
      request: {
        contents: {
          parts: {
            inline_data?: { mime_type: string; data: string }
            function_response?: {
              name: string
              response: { path?: string; omitted_images?: string }
              parts?: Record<string, unknown>[]
            }
          }[]
        }[]
      }
    }
    const fn0 = decoded.request.contents[0]!.parts[0]!.function_response!
    const fn1 = decoded.request.contents[0]!.parts[1]!.function_response!
    expect('parts' in fn0).toBe(false)
    expect('parts' in fn1).toBe(false)
    expect(fn0.response.path).toBe('thumb_1.jpg')
    expect(fn0.response.omitted_images).toContain('Image omitted from earlier context')
    expect(fn0.response.omitted_images).toContain('image/jpeg')
    expect(fn1.response.path).toBe('thumb_2.jpg')
    expect(fn1.response.omitted_images).toContain('Image omitted from earlier context')
    expect(fn1.response.omitted_images).toContain('image/png')
    expect(decoded.request.contents[1]!.parts[0]!.inline_data?.data).toBe(newestImg)
  })

  it('partially prunes multi-image camelCase functionResponse.parts while preserving remaining parts and notes', () => {
    const img1 = makeIncompressibleImage(40_000)
    const img2 = makeIncompressibleImage(40_000)
    const img3 = makeIncompressibleImage(15_000)
    const payload = Buffer.from(
      JSON.stringify({
        request: {
          contents: [
            {
              role: 'user',
              parts: [
                {
                  thoughtSignature: 'sig-keep',
                  functionResponse: {
                    name: 'read_file',
                    response: { status: 'ok' },
                    parts: [
                      { inlineData: { mimeType: 'image/png', data: img1 } },
                      { inlineData: { mimeType: 'image/webp', data: img2 } },
                      { fileData: { mimeType: 'application/pdf', fileUri: 'gs://bucket/doc.pdf' } },
                      { inlineData: { mimeType: 'image/jpeg', data: img3 } }
                    ]
                  }
                }
              ]
            }
          ]
        }
      }),
      'utf8'
    )

    const result = optimizeAntigravityImagePayload(payload, {
      targetWireBytes: 25_000,
      transcoder: () => null
    })
    expect(result.optimized).toBe(true)
    expect(result.imagesFound).toBe(3)
    expect(result.imagesPruned).toBe(2)
    expect(result.gzipBody.length).toBeLessThanOrEqual(25_000)

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture JSON matches the expected request shape.
    const decoded = JSON.parse(gunzipSync(result.gzipBody).toString('utf8')) as {
      request: {
        contents: {
          parts: {
            thoughtSignature?: string
            functionResponse?: {
              name: string
              response: { status?: string; omittedImages?: string }
              parts?: Record<string, unknown>[]
            }
          }[]
        }[]
      }
    }
    const outerPart = decoded.request.contents[0]!.parts[0]!
    expect(outerPart.thoughtSignature).toBe('sig-keep')
    const fnResp = outerPart.functionResponse!
    expect(fnResp.parts).toHaveLength(2)
    expect(fnResp.parts![0]).toEqual({
      fileData: { mimeType: 'application/pdf', fileUri: 'gs://bucket/doc.pdf' }
    })
    expect(fnResp.parts![1]).toEqual({
      inlineData: { mimeType: 'image/jpeg', data: img3 }
    })
    for (const part of fnResp.parts!) {
      expect('text' in part).toBe(false)
    }
    expect(fnResp.response.status).toBe('ok')
    expect(fnResp.response.omittedImages).toContain('image/png')
    expect(fnResp.response.omittedImages).toContain('image/webp')
  })

  it('prunes mixed top-level text/image parts and function_response.parts without regressing top-level Part.text', () => {
    const topImg = makeIncompressibleImage(40_000)
    const toolImg = makeIncompressibleImage(40_000)
    const latestImg = makeIncompressibleImage(15_000)
    const payload = Buffer.from(
      JSON.stringify({
        request: {
          contents: [
            {
              role: 'user',
              parts: [
                { text: 'User screenshot:', inlineData: { mimeType: 'image/png', data: topImg } }
              ]
            },
            {
              role: 'user',
              parts: [
                {
                  function_response: {
                    name: 'read_file',
                    parts: [{ inline_data: { mime_type: 'image/jpeg', data: toolImg } }]
                  }
                }
              ]
            },
            {
              role: 'user',
              parts: [{ inlineData: { mimeType: 'image/jpeg', data: latestImg } }]
            }
          ]
        }
      }),
      'utf8'
    )

    const result = optimizeAntigravityImagePayload(payload, {
      targetWireBytes: 25_000,
      transcoder: () => null
    })
    expect(result.optimized).toBe(true)
    expect(result.imagesPruned).toBe(2)

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture JSON matches the expected request shape.
    const decoded = JSON.parse(gunzipSync(result.gzipBody).toString('utf8')) as {
      request: {
        contents: {
          parts: {
            text?: string
            inlineData?: { mimeType: string; data: string }
            function_response?: {
              name: string
              response?: { omitted_images?: string }
              parts?: Record<string, unknown>[]
            }
          }[]
        }[]
      }
    }
    const topPart = decoded.request.contents[0]!.parts[0]!
    expect(topPart.inlineData).toBeUndefined()
    expect(topPart.text).toContain('User screenshot:\n[Image omitted from earlier context')

    const fnResp = decoded.request.contents[1]!.parts[0]!.function_response!
    expect('parts' in fnResp).toBe(false)
    expect(fnResp.response?.omitted_images).toContain('Image omitted from earlier context')
    expect(decoded.request.contents[2]!.parts[0]!.inlineData?.data).toBe(latestImg)
  })

  it('sanitizes pre-existing illegal text in function_response.parts even when no inline images exist', () => {
    const dirtyPayload = Buffer.from(
      JSON.stringify({
        request: {
          contents: [
            {
              role: 'user',
              parts: [
                {
                  function_response: {
                    name: 'read_file',
                    response: { path: 'screen.png' },
                    parts: [
                      {
                        text: '[Image omitted from earlier context to stay within network upload limit (original: image/png, 42 KB)]'
                      }
                    ]
                  }
                }
              ]
            }
          ]
        }
      }),
      'utf8'
    )

    const result = optimizeAntigravityImagePayload(dirtyPayload, { targetWireBytes: 100_000 })
    expect(result.optimized).toBe(true)
    expect(result.imagesFound).toBe(0)
    expect(result.sanitizedParts).toBe(1)

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture JSON matches the expected request shape.
    const decoded = JSON.parse(gunzipSync(result.gzipBody).toString('utf8')) as {
      request: {
        contents: {
          parts: {
            function_response?: {
              name: string
              response: { path?: string; omitted_images?: string }
              parts?: Record<string, unknown>[]
            }
          }[]
        }[]
      }
    }
    const fnResp = decoded.request.contents[0]!.parts[0]!.function_response!
    expect('parts' in fnResp).toBe(false)
    expect(fnResp.response.path).toBe('screen.png')
    expect(fnResp.response.omitted_images).toContain('Image omitted from earlier context')
  })
})

describe('sanitizeAntigravityFunctionResponseParts', () => {
  it('returns original buffer untouched when function_response.parts only contains valid media', () => {
    const clean = Buffer.from(
      JSON.stringify({
        request: {
          contents: [
            {
              role: 'user',
              parts: [
                {
                  function_response: {
                    name: 'read_file',
                    response: { status: 'ok' },
                    parts: [{ inline_data: { mime_type: 'image/png', data: 'AAAA' } }]
                  }
                }
              ]
            }
          ]
        }
      }),
      'utf8'
    )

    const result = sanitizeAntigravityFunctionResponseParts(clean)
    expect(result.sanitized).toBe(false)
    expect(result.sanitizedParts).toBe(0)
    expect(result.rawBody).toBe(clean)
  })

  it('migrates illegal text and strips disallowed fields across camelCase, snake_case, and batch requests idempotently', () => {
    const dirty = Buffer.from(
      JSON.stringify({
        requests: [
          {
            request: {
              contents: [
                {
                  role: 'user',
                  parts: [
                    {
                      functionResponse: {
                        name: 'capture_screen',
                        response: 'legacy-non-object-response',
                        parts: [
                          {
                            text: 'caption attached to image',
                            inlineData: { mimeType: 'image/png', data: 'BBBB' },
                            unexpectedKey: true
                          },
                          {
                            text: 'orphan text part'
                          },
                          {
                            fileData: { mimeType: 'application/pdf', fileUri: 'gs://b/a.pdf' }
                          },
                          {
                            emptyInvalidKey: 123
                          }
                        ]
                      }
                    }
                  ]
                }
              ]
            }
          }
        ]
      }),
      'utf8'
    )

    const first = sanitizeAntigravityFunctionResponseParts(dirty)
    expect(first.sanitized).toBe(true)
    expect(first.sanitizedParts).toBe(3)

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture JSON matches the expected batch request shape.
    const decoded = JSON.parse(first.rawBody.toString('utf8')) as {
      requests: {
        request: {
          contents: {
            parts: {
              functionResponse: {
                response: { value?: string; migratedPartText?: string }
                parts: Record<string, unknown>[]
              }
            }[]
          }[]
        }
      }[]
    }
    const fnResp = decoded.requests[0]!.request.contents[0]!.parts[0]!.functionResponse
    expect(fnResp.response.value).toBe('legacy-non-object-response')
    expect(fnResp.response.migratedPartText).toBe('caption attached to image\norphan text part')
    expect(fnResp.parts).toEqual([
      { inlineData: { mimeType: 'image/png', data: 'BBBB' } },
      { fileData: { mimeType: 'application/pdf', fileUri: 'gs://b/a.pdf' } }
    ])

    // Second pass is a pure no-op (strictly idempotent).
    const second = sanitizeAntigravityFunctionResponseParts(first.rawBody)
    expect(second.sanitized).toBe(false)
    expect(second.sanitizedParts).toBe(0)
    expect(second.rawBody).toBe(first.rawBody)
  })
})
