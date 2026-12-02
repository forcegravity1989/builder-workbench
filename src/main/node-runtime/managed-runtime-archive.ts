import { lstat, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import type { MainHttpClient } from '../network/http-client'
import { artifactCacheKey, downloadResumableArtifact } from '../network/resumable-artifact-download'
import { isRetryableDownloadError, type HttpStatusError } from '../network/transient-download-error'
import type { ManagedRuntimePin } from './managed-runtime-release'
import { ReleaseMismatchError, RUNTIME_ARCHIVE_RETRY_DELAYS_MS } from './runtime-archive-download'

export const RUNTIME_PARTIAL_ARCHIVE = /^\.partial-[a-f\d]{64}\.part$/

export async function prepareRuntimePartialArchive(
  root: string,
  pin: ManagedRuntimePin
): Promise<{ path: string; savedBytes: number }> {
  const digest = 'archiveSha512' in pin ? pin.archiveSha512 : pin.archiveSha256
  const key = artifactCacheKey(pin.url, digest, pin.archiveBytes)
  const name = `.partial-${key}.part`
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.name !== name && RUNTIME_PARTIAL_ARCHIVE.test(entry.name) && entry.isFile()) {
      await rm(join(root, entry.name), { force: true })
    }
  }
  const path = join(root, name)
  const savedBytes = await partialBytes(path)
  return { path, savedBytes: savedBytes <= pin.archiveBytes ? savedBytes : 0 }
}

export async function downloadManagedRuntimeArchive(
  pin: ManagedRuntimePin,
  partialPath: string,
  stagingPath: string,
  label: string,
  fetch: MainHttpClient['fetch'],
  signal: AbortSignal,
  onProgress: (bytes: number) => void
): Promise<void> {
  const sha512 = 'archiveSha512' in pin
  const size = pin.archiveBytes
  if (!Number.isSafeInteger(size) || size <= 0) {
    throw new ReleaseMismatchError(`${label} release has an invalid archive size.`)
  }
  try {
    await downloadResumableArtifact(
      {
        url: pin.url,
        size,
        digest: sha512 ? pin.archiveSha512 : pin.archiveSha256,
        algorithm: sha512 ? 'sha512' : 'sha256',
        encoding: 'hex'
      },
      {
        file: partialPath,
        fetch: (url, init) => fetch(url, { ...init, redirect: 'follow', cache: 'no-store' }),
        signal,
        onProgress,
        stallTimeoutMs: 120_000,
        requireLengthForShortBody: true,
        restartOnRangeError: true,
        retryDelay: (error, failures) =>
          isRetryableDownloadError(error) ? RUNTIME_ARCHIVE_RETRY_DELAYS_MS[failures] : undefined
      }
    )
    signal.throwIfAborted()
    await rename(partialPath, stagingPath)
  } catch (error) {
    const status = (error as HttpStatusError | null)?.httpStatusCode
    if (status === 404 || status === 410) {
      throw new ReleaseMismatchError(`${label} release archive is no longer available.`, {
        cause: error
      })
    }
    throw error
  } finally {
    if ((await partialBytes(partialPath)) === 0) {
      await rm(partialPath, { force: true })
    }
  }
}

function partialBytes(path: string): Promise<number> {
  return lstat(path).then(
    (file) => {
      if (!file.isFile()) {
        throw new Error('Runtime download cache entry is not a regular file.')
      }
      return file.size
    },
    (error: unknown) => {
      if (!isDefinitiveAbsence(error)) {
        throw error
      }
      return 0
    }
  )
}
