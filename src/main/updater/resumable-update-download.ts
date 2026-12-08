import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  artifactCacheKey,
  downloadResumableArtifact,
  DownloadProtocolError
} from '../network/resumable-artifact-download'
import type { HttpStatusError } from '../network/transient-download-error'

export type UpdateArtifact = {
  url: string
  sha512: string
  size: number
  /** Manifest version used to find a same-bytes group-space copy. It is not part of the cache identity. */
  version?: string
}

export function resumableUpdateCachePath(cacheDir: string, artifact: UpdateArtifact): string {
  return join(cacheDir, `${artifactCacheKey(artifact.url, artifact.sha512, artifact.size)}.part`)
}
type DownloadOptions = {
  cacheDir: string
  fetch: (url: string, init: RequestInit) => Promise<Response>
  signal: AbortSignal
  onChunk: (chunk: Uint8Array) => Promise<void>
  retries?: number
  retryDelayMs?: number
}

async function pruneOldDownloads(cacheDir: string, current: string): Promise<void> {
  for (const entry of await readdir(cacheDir, { withFileTypes: true })) {
    if (!entry.isFile() || !/^[a-f\d]{64}\.part$/.test(entry.name)) {
      continue
    }
    const file = join(cacheDir, entry.name)
    if (file === current) {
      continue
    }
    const info = await stat(file)
    if (Date.now() - info.mtimeMs > 7 * 24 * 60 * 60 * 1000) {
      await rm(file, { force: true })
    }
  }
}

/** The cache lives outside electron-updater's pending directory, which it clears on failure. */
export async function downloadResumableUpdate(
  artifact: UpdateArtifact,
  options: DownloadOptions
): Promise<void> {
  const { url, size, sha512 } = artifact
  if (
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    !/^(?:[A-Za-z\d+/]{86}==|[a-f\d]{128})$/i.test(sha512)
  ) {
    throw new DownloadProtocolError('The update manifest has an invalid file size or SHA-512.')
  }
  await mkdir(options.cacheDir, { recursive: true })
  const file = resumableUpdateCachePath(options.cacheDir, artifact)
  await pruneOldDownloads(options.cacheDir, file)
  await downloadResumableArtifact(
    {
      url,
      size,
      digest: sha512,
      algorithm: 'sha512',
      encoding: /^[a-f\d]{128}$/i.test(sha512) ? 'hex' : 'base64'
    },
    {
      file,
      fetch: options.fetch,
      signal: options.signal,
      onChunk: options.onChunk,
      headerTimeoutMs: 30_000,
      stallTimeoutMs: 30_000,
      retryDelay: (error, failures) => {
        const status = (error as HttpStatusError | null)?.httpStatusCode
        if (
          failures >= (options.retries ?? 5) ||
          (status !== undefined && status < 500 && status !== 408 && status !== 429)
        ) {
          return undefined
        }
        return Math.min((options.retryDelayMs ?? 1_000) * 2 ** failures, 16_000)
      }
    }
  )
}
