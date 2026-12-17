// Verify/start in staging, then publish by rename; commit precedes cleanup so later failures cannot undo installation.

import { createHash } from 'node:crypto'
import { chmod, lstat, mkdir, readdir, rename, rm, statfs } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import {
  excerptAgentFailureOutput,
  sanitizeAgentFailureDetail,
  stripAnsiControlSequences
} from '../../shared/source-control/ai/generation/commit-message-agent-output'
import type { ManagedRuntimeOperation } from '../../shared/agent-launch/installation/managed-runtime-install'
import { getMainHttpClient, type MainHttpClient } from '../network/http-client'
import { DownloadChecksumError } from '../network/resumable-artifact-download'
import { redactString } from '../../shared/observability/redactor'
import { renameFileWithWindowsRetryAsync } from '../../shared/file-write/windows-retry-file-operations'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { formatFileSize } from '../../shared/text/format-bytes'
import {
  resolveInstalledRuntimeRelease,
  ManagedRuntimeStartError,
  RUNTIME_PENDING_INSTALL,
  RUNTIME_RELEASE_RECEIPT,
  runtimeReleaseId,
  runtimeReleaseMatchesPin,
  writeRuntimeReleaseReceipt,
  type ManagedRuntime,
  type ManagedRuntimeMember,
  type ManagedRuntimePin,
  type ManagedRuntimeStartFailure
} from './managed-runtime-release'
import { RuntimeFileMismatchError, verifyFileSha256 } from './pinned-runtime-materializer'
import { extractPinnedZipMembers } from './pinned-zip-members'
import {
  downloadManagedRuntimeArchive,
  prepareRuntimePartialArchive
} from './managed-runtime-archive'
import { downloadFailureMessage, extractRuntimeArchive } from './runtime-archive-download'

const FREE_SPACE_MARGIN_BYTES = 256 * 1024 * 1024
const PROGRESS_INTERVAL_MS = 250
// Unpacked files aren't listed up front; packages unpack to about three times their download.
const UNPACKED_RATIO = 3
const EXTRACT_TIMEOUT_MS = 10 * 60_000
const PUBLISH_RENAME_ATTEMPTS = 25

export type RuntimeReleaseInstall = {
  agent: string
  runtime: Pick<ManagedRuntime, 'label' | 'validate' | 'prepare'>
  root: string
  pin: ManagedRuntimePin
  fetcher?: MainHttpClient['fetch']
  /** An install nobody asked for: it keeps this much free instead of the usual margin, and doesn't
   *  start when free space can't be read. */
  automaticFreeSpaceMarginBytes?: number
  signal: AbortSignal
  publish: (patch: Partial<ManagedRuntimeOperation>) => void
  /** Mark committed immediately after publication, before fallible cleanup. */
  commit: () => void
}

export async function installRuntimeRelease(input: RuntimeReleaseInstall): Promise<void> {
  const { agent, root, pin, signal, publish } = input
  const { label } = input.runtime
  const folder = join(root, pin.version)
  const key = createHash('sha256')
    .update(JSON.stringify([pin.version, pin.url, runtimeReleaseId(pin), pin.archiveBytes]))
    .digest('hex')
  const staging = join(root, `.pending-install-${key}`)
  const release = join(staging, 'release')
  const previous = join(staging, 'previous', pin.version)
  await mkdir(root, { recursive: true })
  await prunePendingInstalls(root, staging)
  if (await runtimePathExists(folder)) {
    const receiptCurrent = (): boolean =>
      resolveInstalledRuntimeRelease(root, pin).release?.current === true
    publish({ phase: 'verifying' })
    // Without member hashes, only a receipt for this exact archive proves a copy whole.
    const whole =
      'members' in pin
        ? await verifyMembers(folder, pin, label, signal).then(
            () => true,
            (error: unknown) => {
              signal.throwIfAborted()
              console.warn(`[managed-runtime] ${agent} copy is damaged; repairing:`, error)
              return false
            }
          )
        : receiptCurrent()
    if (whole) {
      await validate(input, folder)
      signal.throwIfAborted()
      if (!receiptCurrent()) {
        // Complete members without a valid receipt need repair to escape damaged status.
        await rm(join(folder, RUNTIME_RELEASE_RECEIPT), { force: true })
        await writeRuntimeReleaseReceipt(folder, pin)
      }
      input.commit()
      await cleanStaging(staging)
      return
    }
    publish({ phase: 'downloading' })
  }
  if (runtimeReleaseMatchesPin(release, pin)) {
    publish({ phase: 'verifying', downloadedBytes: pin.archiveBytes })
    const stillVerified = await verifyMembers(release, pin, label, signal).then(
      () => true,
      (error: unknown) => {
        signal.throwIfAborted()
        if (!(error instanceof RuntimeFileMismatchError)) {
          throw new Error(`Couldn't read the prepared ${label} download. Try again.`, {
            cause: error
          })
        }
        console.warn(`[managed-runtime] ${agent} prepared release is damaged:`, error)
        return false
      }
    )
    if (stillVerified) {
      await publishRuntimeRelease(input, release, folder, previous)
      await cleanStaging(staging)
      return
    }
  }
  await restorePreviousIfNeeded(previous, folder)
  // Preserve the only backup if an earlier rollback could not put it back.
  if (await runtimePathExists(previous)) {
    throw new Error(`Couldn't recover the previous ${label} installation. Try again.`)
  }
  await rm(staging, { recursive: true, force: true, maxRetries: 3 })
  const partial = await prepareRuntimePartialArchive(root, pin)
  const space = await statfs(root).catch((error: unknown) => {
    console.warn(`[managed-runtime] ${agent} free space unknown; not checked:`, error)
  })
  // A single-file release is renamed into place, so it never needs room for two copies.
  const needed =
    pin.format === 'file'
      ? pin.archiveBytes
      : !('members' in pin)
        ? pin.archiveBytes * (1 + UNPACKED_RATIO)
        : pin.members.reduce((sum, m) => sum + m.bytes, pin.archiveBytes)
  assertFreeSpace(
    label,
    space ? space.bavail * space.bsize : null,
    needed - partial.savedBytes,
    input
  )
  let prepared = false
  try {
    await mkdir(release, { recursive: true })
    const archive = join(staging, basename(new URL(pin.url).pathname))
    let shownAt = 0
    await downloadManagedRuntimeArchive(
      pin,
      partial.path,
      archive,
      label,
      input.fetcher ?? getMainHttpClient().fetch,
      signal,
      (bytes) => {
        if (bytes === 0 || Date.now() - shownAt >= PROGRESS_INTERVAL_MS) {
          shownAt = Date.now()
          publish({ downloadedBytes: bytes })
        }
      }
    ).catch((error: unknown) => {
      if (signal.aborted) {
        throw error
      }
      console.warn(`[managed-runtime] ${agent} download failed:`, error)
      if (error instanceof DownloadChecksumError) {
        if (!error.resumed) {
          throw new ArchiveHashMismatchError(
            `The ${label} download didn't match its pinned checksum, so nothing was installed.`,
            {
              cause: error
            }
          )
        }
        throw new Error(
          `The ${label} download failed its checksum. Retry to download a fresh copy.`,
          {
            cause: error
          }
        )
      }
      throw new Error(downloadFailureMessage(label, error), { cause: error })
    })
    publish({ phase: 'extracting', downloadedBytes: pin.archiveBytes })
    await (pin.format === 'file'
      ? placeOnlyFile(archive, release, 'members' in pin ? pin.members : pin.executables)
      : !('members' in pin)
        ? extractWholeArchive(archive, release, label, signal)
        : extractPinnedZipMembers(archive, release, pin.members, label, signal))
    publish({ phase: 'verifying' })
    // Before the check, so a command prepare unpacks is checked like a downloaded one.
    await input.runtime.prepare?.(release, pin)
    await verifyMembers(release, pin, label, signal)
    await validate(input, release)
    await writeRuntimeReleaseReceipt(release, pin)
    prepared = true
    await publishRuntimeRelease(input, release, folder, previous)
    await cleanStaging(staging)
  } finally {
    if (!prepared) {
      await cleanStaging(staging)
    }
  }
}

async function publishRuntimeRelease(
  input: RuntimeReleaseInstall,
  release: string,
  folder: string,
  previous: string
): Promise<void> {
  const { signal } = input
  const isCurrent = () => !signal.aborted
  const options = { attempts: PUBLISH_RENAME_ATTEMPTS, signal }
  try {
    signal.throwIfAborted()
    if (await runtimePathExists(folder)) {
      if (await runtimePathExists(previous)) {
        throw new Error('The prior runtime backup is already present.')
      }
      await mkdir(dirname(previous), { recursive: true })
      if (!(await renameFileWithWindowsRetryAsync(folder, previous, isCurrent, options))) {
        signal.throwIfAborted()
      }
    }
    if (!(await renameFileWithWindowsRetryAsync(release, folder, isCurrent, options))) {
      signal.throwIfAborted()
    }
    input.commit()
  } catch (error) {
    await restorePreviousIfNeeded(previous, folder).catch((restoreError: unknown) => {
      console.warn(`[managed-runtime] ${input.agent} previous release not restored:`, restoreError)
    })
    signal.throwIfAborted()
    console.warn(`[managed-runtime] ${input.agent} prepared release not published:`, error)
    throw new Error(
      `Couldn't finish installing ${input.runtime.label}. The download is ready. Try again to finish installation.`,
      { cause: error }
    )
  }
}

async function restorePreviousIfNeeded(previous: string, folder: string): Promise<void> {
  if ((await runtimePathExists(previous)) && !(await runtimePathExists(folder))) {
    await renameFileWithWindowsRetryAsync(previous, folder, undefined, {
      attempts: PUBLISH_RENAME_ATTEMPTS
    })
  }
}

async function runtimePathExists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    (error: unknown) => {
      if (isDefinitiveAbsence(error)) {
        return false
      }
      throw error
    }
  )
}

export async function recoverPendingRuntimeBackups(root: string): Promise<void> {
  for (const pending of await readRuntimeDirectories(root)) {
    if (!RUNTIME_PENDING_INSTALL.test(pending)) {
      continue
    }
    const backups = join(root, pending, 'previous')
    for (const version of await readRuntimeDirectories(backups)) {
      if (version.startsWith('.')) {
        continue
      }
      await restorePreviousIfNeeded(join(backups, version), join(root, version)).catch(
        (error: unknown) => console.warn('[managed-runtime] previous release not restored:', error)
      )
    }
  }
}

async function readRuntimeDirectories(path: string): Promise<string[]> {
  const entries = await readdir(path, { withFileTypes: true }).catch((error: unknown) => {
    if (isDefinitiveAbsence(error)) {
      return []
    }
    throw error
  })
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
}

async function prunePendingInstalls(root: string, current: string): Promise<void> {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name)
    if (
      entry.isDirectory() &&
      RUNTIME_PENDING_INSTALL.test(entry.name) &&
      path !== current &&
      (await readRuntimeDirectories(join(path, 'previous')).catch(() => null))?.length === 0
    ) {
      await cleanStaging(path)
    }
  }
}

async function cleanStaging(staging: string): Promise<void> {
  await rm(staging, { recursive: true, force: true, maxRetries: 3 }).catch((error: unknown) => {
    console.warn('[managed-runtime] install staging not removed:', error)
  })
}

async function placeOnlyFile(
  archive: string,
  release: string,
  files: readonly (ManagedRuntimeMember | string)[]
): Promise<void> {
  const [file, ...rest] = files
  const segments = (typeof file === 'string' ? file : file?.path)?.split('/') ?? []
  if (!file || rest.length > 0 || segments.some((s) => !s || s === '.' || s === '..')) {
    throw new Error(`A single-file release needs exactly one member, not ${files.length}.`)
  }
  const path = join(release, ...segments)
  await mkdir(dirname(path), { recursive: true })
  await rename(archive, path)
}

async function extractWholeArchive(
  archive: string,
  release: string,
  label: string,
  signal: AbortSignal
): Promise<void> {
  const result = await extractRuntimeArchive(
    { label },
    archive,
    release,
    signal,
    EXTRACT_TIMEOUT_MS
  )
  signal.throwIfAborted()
  if (result.code !== 0 || result.timedOut) {
    const detail = (result.stderr || result.stdout).trim()
    throw new Error(`Couldn't unpack the ${label} download.${detail ? ` ${detail}` : ''}`)
  }
  // The archive is no longer needed once unpacked; free its space before checking.
  await rm(archive, { force: true })
}

function assertFreeSpace(
  label: string,
  available: number | null,
  needed: number,
  { automaticFreeSpaceMarginBytes: automaticMargin }: RuntimeReleaseInstall
): void {
  const manual = needed + FREE_SPACE_MARGIN_BYTES
  if (automaticMargin === undefined) {
    if (available !== null && available < manual) {
      throw new Error(
        `${label} needs ${formatFileSize(manual, 'up')} of free disk space to install.`
      )
    }
    return
  }
  if (available === null) {
    throw new Error(
      `Orca couldn't read this host's free disk space, so it didn't update ${label} by itself. Update installs it.`
    )
  }
  const automatic = needed + automaticMargin
  if (available < automatic) {
    throw new Error(
      `Orca updates ${label} by itself only with ${formatFileSize(automatic, 'up')} free, and this host has ${formatFileSize(available, 'down')}. Update needs ${formatFileSize(manual, 'up')}.`
    )
  }
}

/** The whole archive downloaded and its hash isn't the pinned one: the release itself differs. */
class ArchiveHashMismatchError extends Error {}

/** The downloaded release ran in its check and refused to start, or answered as another version. */
class RuntimeStartRefusedError extends Error {
  constructor(
    message: string,
    options: ErrorOptions,
    readonly ranAndRefused: boolean
  ) {
    super(message, options)
  }
}

/** A failure that recurs on every attempt: the whole archive isn't the pinned one, or the release
 *  ran and refused to start on this host. Timeouts, disk, network, HTTP and odd-sized bodies may pass. */
export function isFinalInstallFailure(error: unknown): boolean {
  return (
    error instanceof ArchiveHashMismatchError ||
    (error instanceof RuntimeStartRefusedError && error.ranAndRefused)
  )
}

async function validate(input: RuntimeReleaseInstall, folder: string): Promise<void> {
  const { runtime, pin, signal } = input
  await runtime.validate?.(folder, pin, signal).catch((error: unknown) => {
    signal.throwIfAborted()
    console.warn(`[managed-runtime] ${input.agent} did not start from ${folder}:`, error)
    const observed = error instanceof ManagedRuntimeStartError ? error.failure : null
    throw new RuntimeStartRefusedError(
      `${runtime.label} couldn't start on this host, so it wasn't installed. This host may not support it.${observed ? ` ${startFailureText(observed)}` : ''}`,
      { cause: error },
      // It ran: it answered as another version, or a process started and exited on its own.
      observed?.kind === 'version' ||
        (observed?.kind === 'exit' && !observed.exit.processless && !observed.exit.outcomeLost)
    )
  })
}

function startFailureText(failure: ManagedRuntimeStartFailure): string {
  switch (failure.kind) {
    case 'timeout':
      return `It timed out after ${Math.round(failure.timeoutMs / 1000)} seconds.`
    case 'version': {
      const answered = sanitizeAgentFailureDetail(
        redactString(stripAnsiControlSequences(failure.answered))
      )
      return `It answered as version ${answered ?? 'unknown'}, expected ${failure.expected}.`
    }
    case 'exit': {
      const { code, signal } = failure.exit
      const status = code !== null ? `code ${code}` : `signal ${signal ?? 'unknown'}`
      const stderr = redactString(stripAnsiControlSequences(failure.stderr))
      const detail = sanitizeAgentFailureDetail(excerptAgentFailureOutput('', stderr))
      return detail ? `It exited with ${status}: ${detail}` : `It exited with ${status}.`
    }
  }
}

async function verifyMembers(
  root: string,
  pin: ManagedRuntimePin,
  label: string,
  signal: AbortSignal
): Promise<void> {
  if (!('members' in pin)) {
    for (const executable of pin.executables) {
      const path = join(root, ...executable.split('/'))
      const file = await lstat(path).catch((error: unknown) => {
        if (isDefinitiveAbsence(error)) {
          return null
        }
        throw error
      })
      if (!file?.isFile()) {
        throw new RuntimeFileMismatchError(`The ${label} download is missing ${executable}.`)
      }
      if (process.platform !== 'win32') {
        await chmod(path, 0o755)
      }
    }
    return
  }
  for (const member of pin.members) {
    const path = join(root, ...member.path.split('/'))
    await verifyFileSha256(path, member.sha256, `${label} ${member.path}`, signal)
    if (process.platform !== 'win32') {
      await chmod(path, 0o755)
    }
  }
}
