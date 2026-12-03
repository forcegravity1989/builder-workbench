import { zstdDecompressSync } from 'node:zlib'
import { StringDecoder } from 'node:string_decoder'

/**
 * DSH keeps one concatenated-Zstandard JSONL log per session under
 * `$DSH_HOME/sessions/<cwd slug>/<session id>/session.v<version>.jsonl.zstd`.
 * Node's one-shot zstd decoder stops at the first frame, so the container's
 * frame boundaries are walked explicitly (same layout dsh-session-persistence-jsonl writes).
 */
const ZSTD_MAGIC = 0xfd2fb528

const MAX_FRAME_BYTES = 8 * 1024 * 1024
const MAX_DECODED_LOG_BYTES = 128 * 1024 * 1024
const MAX_ROW_CHARS = 8 * 1024 * 1024

export class DshHistoryLimitError extends Error {}

function decodeDshFrame(frame: Buffer): Buffer {
  try {
    return zstdDecompressSync(frame, { maxOutputLength: MAX_FRAME_BYTES })
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ERR_BUFFER_TOO_LARGE') {
      throw new DshHistoryLimitError('DSH frame exceeds the decoded history size limit', {
        cause: error
      })
    }
    throw error
  }
}

/** Complete frames only; a torn final frame (crash mid-append) is reported instead of decoded. */
function* scanZstdFrames(buffer: Buffer): Generator<Buffer> {
  let offset = 0
  while (offset < buffer.length) {
    const start = offset
    if (buffer.length - offset < 4) {
      return
    }
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) {
      throw new Error(`corrupt Zstandard session log: invalid frame magic at byte ${offset}`)
    }
    offset += 4
    if (offset === buffer.length) {
      return
    }
    const descriptor = buffer.readUInt8(offset)
    offset += 1
    if ((descriptor & 24) !== 0) {
      throw new Error(
        `corrupt Zstandard session log: reserved frame-header bit at byte ${offset - 1}`
      )
    }
    const contentSizeFlag = descriptor >>> 6
    const singleSegment = (descriptor & 32) !== 0
    const checksum = (descriptor & 4) !== 0
    const dictionaryFlag = descriptor & 3
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag
    const remainingHeaderBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes
    if (buffer.length - offset < remainingHeaderBytes) {
      return
    }
    offset += remainingHeaderBytes
    for (;;) {
      if (buffer.length - offset < 3) {
        return
      }
      const blockHeader = buffer.readUIntLE(offset, 3)
      offset += 3
      const lastBlock = (blockHeader & 1) !== 0
      const blockType = (blockHeader >>> 1) & 3
      const blockSize = blockHeader >>> 3
      if (blockType === 3) {
        throw new Error(`corrupt Zstandard session log: reserved block type at byte ${offset - 3}`)
      }
      const payloadBytes = blockType === 1 ? 1 : blockSize
      if (buffer.length - offset < payloadBytes) {
        return
      }
      offset += payloadBytes
      if (lastBlock) {
        break
      }
    }
    if (checksum) {
      if (buffer.length - offset < 4) {
        return
      }
      offset += 4
    }
    yield buffer.subarray(start, offset)
  }
}

export function* dshSessionLines(
  buffer: Buffer,
  compressed: boolean,
  signal?: AbortSignal
): Generator<string> {
  if (!compressed) {
    yield* buffer.toString('utf8').split('\n')
    return
  }
  const decoder = new StringDecoder('utf8')
  let decodedBytes = 0
  let carry = ''
  for (const frame of scanZstdFrames(buffer)) {
    signal?.throwIfAborted()
    const decoded = decodeDshFrame(frame)
    decodedBytes += decoded.length
    if (decodedBytes > MAX_DECODED_LOG_BYTES) {
      throw new DshHistoryLimitError('DSH session exceeds the decoded history size limit')
    }
    const parts = (carry + decoder.write(decoded)).split('\n')
    carry = parts.pop() ?? ''
    if (carry.length > MAX_ROW_CHARS) {
      throw new DshHistoryLimitError('DSH session exceeds the history row size limit')
    }
    yield* parts
  }
  const lastLine = carry + decoder.end()
  if (lastLine) {
    yield lastLine
  }
}
