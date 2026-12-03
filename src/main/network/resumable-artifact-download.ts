import { createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { open, rm, type FileHandle } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { waitForPromiseWithSignal } from '../../shared/concurrency/abort-signal-reason'

export type DownloadArtifact = {
  url: string
  size: number
  digest: string
  algorithm: 'sha256' | 'sha512'
  encoding: 'hex' | 'base64'
}

type DownloadOptions = {
  file: string
  fetch: (url: string, init: RequestInit) => Promise<Response>
  signal: AbortSignal
  stallTimeoutMs: number
  headerTimeoutMs?: number
  requireLengthForShortBody?: boolean
  restartOnRangeError?: boolean
  retryDelay: (error: unknown, failures: number) => number | undefined
  onChunk?: (chunk: Uint8Array) => Promise<void>
  onProgress?: (offset: number) => void
}

export class DownloadProtocolError extends Error {}
class DownloadRangeError extends DownloadProtocolError {}

export class DownloadChecksumError extends DownloadProtocolError {
  constructor(
    algorithm: DownloadArtifact['algorithm'],
    readonly resumed: boolean
  ) {
    super(`The download failed its ${algorithm === 'sha512' ? 'SHA-512' : 'SHA-256'} checksum.`)
  }
}

export function artifactCacheKey(url: string, digest: string, size: number): string {
  return createHash('sha256').update(`${url}\n${digest}\n${size}`).digest('hex')
}

/** Part files stay on disk until their owner consumes or expires them. */
export async function downloadResumableArtifact(
  artifact: DownloadArtifact,
  options: DownloadOptions
): Promise<void> {
  const { file, signal, onChunk, onProgress } = options
  signal.throwIfAborted()
  // Windows cannot truncate a handle opened for append.
  const output = await open(file, constants.O_RDWR | constants.O_CREAT, 0o600)
  let checksumFailed = false
  try {
    let offset = (await output.stat()).size
    if (offset > artifact.size) {
      await output.truncate(0)
      offset = 0
    }
    const alreadyComplete = offset === artifact.size
    let resumed = offset > 0
    if (alreadyComplete) {
      await verifyArtifact(artifact, file, signal, resumed)
    }
    if (offset) {
      onProgress?.(offset)
    }
    if (offset && onChunk) {
      for await (const chunk of createReadStream(file, { end: offset - 1, signal })) {
        await onChunk(chunk)
      }
    }
    let failures = 0
    let restarted = false
    while (offset < artifact.size) {
      signal.throwIfAborted()
      const start = offset
      resumed = start > 0
      try {
        await transfer(artifact, options, start, async (chunk) => {
          await writeChunk(output, chunk, offset)
          offset += chunk.byteLength
          onProgress?.(offset)
          await onChunk?.(chunk)
        })
      } catch (error) {
        signal.throwIfAborted()
        if (
          start &&
          !restarted &&
          options.restartOnRangeError &&
          error instanceof DownloadRangeError
        ) {
          await output.truncate(0)
          offset = 0
          restarted = true
          onProgress?.(offset)
          continue
        }
        if (error instanceof DownloadProtocolError) {
          await output.truncate(start)
          throw error
        }
        const waitMs = options.retryDelay(error, failures++)
        if (waitMs === undefined) {
          throw error
        }
        await delay(waitMs, undefined, { signal })
      }
    }
    await output.sync()
    if (!alreadyComplete) {
      await verifyArtifact(artifact, file, signal, resumed)
    }
  } catch (error) {
    checksumFailed = error instanceof DownloadChecksumError
    throw error
  } finally {
    await output.close()
    if (checksumFailed) {
      await rm(file, { force: true })
    }
  }
}

async function verifyArtifact(
  artifact: DownloadArtifact,
  file: string,
  signal: AbortSignal,
  resumed: boolean
): Promise<void> {
  const hash = createHash(artifact.algorithm)
  for await (const chunk of createReadStream(file, { signal })) {
    hash.update(chunk)
  }
  if (hash.digest(artifact.encoding) !== artifact.digest) {
    throw new DownloadChecksumError(artifact.algorithm, resumed)
  }
}

async function transfer(
  { url, size }: DownloadArtifact,
  options: DownloadOptions,
  start: number,
  onChunk: (chunk: Uint8Array) => Promise<void>
): Promise<void> {
  const attempt = new AbortController()
  const signal = AbortSignal.any([options.signal, attempt.signal])
  const stalled = Object.assign(new Error('Download stalled without network activity.'), {
    retryable: true
  })
  const stallTimer = setTimeout(() => attempt.abort(stalled), options.stallTimeoutMs)
  const headersTimer =
    options.headerTimeoutMs === undefined
      ? undefined
      : setTimeout(() => attempt.abort(stalled), options.headerTimeoutMs)
  stallTimer.unref()
  headersTimer?.unref()
  try {
    const response = await waitForPromiseWithSignal(
      options.fetch(url, {
        headers: {
          'Accept-Encoding': 'identity',
          ...(start ? { Range: `bytes=${start}-` } : {})
        },
        signal
      }),
      signal
    ).finally(() => clearTimeout(headersTimer))
    const end = responseEnd(response, size, start)
    if (end instanceof Error || !response.body) {
      void response.body?.cancel().catch(() => undefined)
      throw end instanceof Error
        ? end
        : new DownloadProtocolError('The download response had no body.')
    }

    // A 200 may ignore Range. Discard the replayed prefix before writing any new bytes.
    let skip = response.status === 200 ? start : 0
    let offset = start
    const reader = response.body.getReader()
    stallTimer.refresh()
    try {
      for (;;) {
        signal.throwIfAborted()
        const result = await waitForPromiseWithSignal(reader.read(), signal)
        if (result.done) {
          break
        }
        if (result.value.byteLength > 0) {
          stallTimer.refresh()
        }
        const skipped = Math.min(skip, result.value.byteLength)
        skip -= skipped
        const chunk = result.value.subarray(skipped)
        if (!chunk.byteLength) {
          continue
        }
        offset += chunk.byteLength
        if (offset > end) {
          throw new DownloadProtocolError(
            'The response sent more bytes than its declared range or asset size.'
          )
        }
        await onChunk(chunk)
      }
    } finally {
      void reader.cancel().catch(() => undefined)
    }
    if (offset < size) {
      const message = 'The download response ended before the file was complete.'
      if (
        options.requireLengthForShortBody &&
        response.status === 200 &&
        Number(response.headers.get('content-length')) !== size
      ) {
        throw new DownloadProtocolError(message)
      }
      throw Object.assign(new Error(message), { retryable: true })
    }
  } catch (error) {
    throw attempt.signal.aborted && !options.signal.aborted ? attempt.signal.reason : error
  } finally {
    clearTimeout(stallTimer)
  }
}

function responseEnd(response: Response, size: number, start: number): number | Error {
  if (start && response.status === 416) {
    return new DownloadRangeError('The download server refused the requested byte range.')
  }
  if (!response.ok) {
    return Object.assign(new Error(`Download returned HTTP ${response.status}.`), {
      httpStatusCode: response.status
    })
  }
  const encoding = response.headers.get('content-encoding')?.trim().toLowerCase() || 'identity'
  if (response.status === 200) {
    return size
  }
  const range = response.headers.get('content-range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/)
  const end = Number(range?.[2])
  if (
    response.status !== 206 ||
    encoding !== 'identity' ||
    Number(range?.[1]) !== start ||
    Number(range?.[3]) !== size ||
    end < start ||
    end >= size
  ) {
    return new DownloadRangeError('The download server returned an unexpected byte range.')
  }
  return end + 1
}

async function writeChunk(output: FileHandle, bytes: Uint8Array, position: number): Promise<void> {
  let written = 0
  while (written < bytes.byteLength) {
    const { bytesWritten } = await output.write(
      bytes,
      written,
      bytes.byteLength - written,
      position + written
    )
    if (bytesWritten === 0) {
      throw new Error('Download write made no progress.')
    }
    written += bytesWritten
  }
}
