// Schema sanitizer for Gemini / Antigravity `function_response.parts` / `functionResponse.parts`.
// Gemini's protobuf `FunctionResponsePart` message only permits media fields (`inlineData` /
// `inline_data` / `fileData` / `file_data`) — never `text`. Any illegal `text` or non-media field
// inside `function_response.parts` causes HTTP 400 INVALID_ARGUMENT across `/compact` and normal
// turns. This module idempotently migrates illegal `text` into `function_response.response` and
// strips disallowed keys while preserving exact byte identity when a payload is already clean.

export type FunctionResponseFieldKey = 'functionResponse' | 'function_response'

export type FunctionResponseHost = {
  fnResponse: Record<string, unknown>
  fnKey: FunctionResponseFieldKey
}

export type AntigravityPayloadSanitizeResult = {
  sanitized: boolean
  rawBody: Buffer
  sanitizedParts: number
}

const FUNCTION_RESPONSE_CAMEL = Buffer.from('"functionResponse"')
const FUNCTION_RESPONSE_SNAKE = Buffer.from('"function_response"')
const PARTS_KEY = Buffer.from('"parts"')
const OMITTED_IMAGE_PREFIX = '[Image omitted from earlier context'
const ALLOWED_FUNCTION_RESPONSE_PART_KEYS = new Set([
  'inlineData',
  'inline_data',
  'fileData',
  'file_data'
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function collectContentContainers(root: Record<string, unknown>): Record<string, unknown>[] {
  const containers: Record<string, unknown>[] = [root]
  if (isRecord(root.request)) {
    containers.push(root.request)
  }
  if (Array.isArray(root.requests)) {
    for (const item of root.requests) {
      if (!isRecord(item)) {
        continue
      }
      containers.push(item)
      if (isRecord(item.request)) {
        containers.push(item.request)
      }
    }
  }
  return containers
}

export function hasValidFunctionResponsePartMedia(part: Record<string, unknown>): boolean {
  return (
    isRecord(part.inlineData) ||
    isRecord(part.inline_data) ||
    isRecord(part.fileData) ||
    isRecord(part.file_data)
  )
}

export function appendNoteToFunctionResponse(
  host: FunctionResponseHost,
  note: string,
  kind: 'omitted-image' | 'migrated-text'
): void {
  const { fnResponse, fnKey } = host
  let responseObj: Record<string, unknown>
  if (isRecord(fnResponse.response)) {
    responseObj = fnResponse.response
  } else {
    responseObj =
      fnResponse.response !== undefined && fnResponse.response !== null
        ? { value: fnResponse.response }
        : {}
    fnResponse.response = responseObj
  }
  const noteKey =
    kind === 'omitted-image'
      ? fnKey === 'function_response'
        ? 'omitted_images'
        : 'omittedImages'
      : fnKey === 'function_response'
        ? 'migrated_part_text'
        : 'migratedPartText'
  const existing = responseObj[noteKey]
  if (typeof existing === 'string' && existing.length > 0) {
    responseObj[noteKey] = `${existing}\n${note}`
  } else if (Array.isArray(existing)) {
    existing.push(note)
  } else {
    responseObj[noteKey] = note
  }
}

export function migrateIllegalFunctionResponsePartText(
  host: FunctionResponseHost,
  part: Record<string, unknown>
): boolean {
  if (typeof part.text !== 'string') {
    return false
  }
  const trimmed = part.text.trim()
  if (trimmed.length > 0) {
    appendNoteToFunctionResponse(
      host,
      part.text,
      trimmed.startsWith(OMITTED_IMAGE_PREFIX) ? 'omitted-image' : 'migrated-text'
    )
  }
  delete part.text
  return true
}

function sanitizeFunctionResponsePartsArray(host: FunctionResponseHost): number {
  const { fnResponse } = host
  if (!Array.isArray(fnResponse.parts)) {
    return 0
  }
  let sanitizedCount = 0
  const cleanedParts: Record<string, unknown>[] = []
  for (const fnPart of fnResponse.parts) {
    if (!isRecord(fnPart)) {
      sanitizedCount += 1
      continue
    }
    // Recursively sanitize any nested function_response objects before stripping disallowed keys.
    sanitizedCount += sanitizePartsList([fnPart])

    let partModified = migrateIllegalFunctionResponsePartText(host, fnPart)

    for (const key of Object.keys(fnPart)) {
      if (!ALLOWED_FUNCTION_RESPONSE_PART_KEYS.has(key)) {
        delete fnPart[key]
        partModified = true
      }
    }

    if (hasValidFunctionResponsePartMedia(fnPart)) {
      cleanedParts.push(fnPart)
      if (partModified) {
        sanitizedCount += 1
      }
    } else {
      sanitizedCount += 1
    }
  }

  if (cleanedParts.length === 0) {
    if (fnResponse.parts.length > 0 || sanitizedCount > 0) {
      delete fnResponse.parts
    }
  } else if (sanitizedCount > 0) {
    fnResponse.parts = cleanedParts
  }

  return sanitizedCount
}

function sanitizePartsList(parts: unknown): number {
  if (!Array.isArray(parts)) {
    return 0
  }
  let sanitizedCount = 0
  for (const part of parts) {
    if (!isRecord(part)) {
      continue
    }
    const fnKey: FunctionResponseFieldKey | null = isRecord(part.functionResponse)
      ? 'functionResponse'
      : isRecord(part.function_response)
        ? 'function_response'
        : null
    if (fnKey !== null) {
      const fnResponse = part[fnKey]
      if (isRecord(fnResponse) && Array.isArray(fnResponse.parts)) {
        sanitizedCount += sanitizeFunctionResponsePartsArray({ fnResponse, fnKey })
      }
    }
  }
  return sanitizedCount
}

/** Sanitize all `function_response.parts` / `functionResponse.parts` arrays in a parsed Gemini
 *  request object so they strictly conform to `FunctionResponsePart` (only `inlineData` /
 *  `inline_data` / `fileData` / `file_data`). Any illegal `text` is migrated into
 *  `function_response.response` so no context is lost and Gemini never rejects with 400. */
export function sanitizeFunctionResponsePartsInObject(root: Record<string, unknown>): number {
  let sanitizedCount = 0
  for (const container of collectContentContainers(root)) {
    if (Array.isArray(container.contents)) {
      for (const content of container.contents) {
        if (isRecord(content)) {
          sanitizedCount += sanitizePartsList(content.parts)
        }
      }
    }
  }
  return sanitizedCount
}

/** Fast pre-check before JSON parsing to skip payloads that cannot contain `function_response.parts`. */
export function mayContainFunctionResponseParts(rawJson: Buffer): boolean {
  return (
    rawJson.includes(PARTS_KEY) &&
    (rawJson.includes(FUNCTION_RESPONSE_SNAKE) || rawJson.includes(FUNCTION_RESPONSE_CAMEL))
  )
}

/** Idempotently sanitize any illegal fields (such as `text`) inside `function_response.parts`.
 *  Returns `{ sanitized: false, rawBody: rawJson }` without re-serializing when the payload is
 *  already schema-valid, preserving exact byte identity for incremental gzip caching. */
export function sanitizeAntigravityFunctionResponseParts(
  rawJson: Buffer
): AntigravityPayloadSanitizeResult {
  if (!mayContainFunctionResponseParts(rawJson)) {
    return { sanitized: false, rawBody: rawJson, sanitizedParts: 0 }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson.toString('utf8'))
  } catch {
    return { sanitized: false, rawBody: rawJson, sanitizedParts: 0 }
  }
  if (!isRecord(parsed)) {
    return { sanitized: false, rawBody: rawJson, sanitizedParts: 0 }
  }
  const sanitizedParts = sanitizeFunctionResponsePartsInObject(parsed)
  if (sanitizedParts === 0) {
    return { sanitized: false, rawBody: rawJson, sanitizedParts: 0 }
  }
  return {
    sanitized: true,
    rawBody: Buffer.from(JSON.stringify(parsed), 'utf8'),
    sanitizedParts
  }
}
