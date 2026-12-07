import { toLinuxPath } from '../../shared/file-access/wsl-paths'
import { resolveWelinkRoute } from '../workbench/reporting/report-submission'
import { runPacedWelinkTask } from '../workbench/reporting/welink-cli-pacing'
import {
  parseFirstJsonObject,
  parseFolderListing,
  runWelinkCli,
  WelinkReportError,
  type WelinkRoute
} from '../workbench/reporting/welink-onebox-client'
import {
  groupSpaceVersionFolderName,
  isGroupSpaceFileName,
  type GroupSpaceFile,
  type GroupSpaceFolder
} from './group-space-installer-match'
import { stageMatchedInstaller } from './group-space-update-mirror'
import type { UpdateArtifact } from './resumable-update-download'

/** OneBox space id for the Monica user group. The chat group id is not this value. */
export const MONICA_UPDATE_MIRROR_SPACE_ID = '24558240'

const LIST_TIMEOUT_MS = 6_000
const DOWNLOAD_TIMEOUT_MS = 30_000
const ROUTE_TIMEOUT_MS = 8_000
/**
 * electron-updater closes an idle download socket after 60s. The mirror must
 * finish or give up inside this budget so a slow group space cannot fail the update.
 */
const MIRROR_BUDGET_MS = 45_000
const PAGE_LIMIT = 20
const MAX_PAGES = 20
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/

function readId(value: unknown): string | null {
  const id =
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
      ? String(value)
      : typeof value === 'string'
        ? value
        : null
  return id !== null && SAFE_ID.test(id) ? id : null
}

function readFiles(json: Record<string, unknown>): GroupSpaceFile[] {
  if (!Array.isArray(json.files)) {
    throw new Error('folder-list returned no files array')
  }
  const files: GroupSpaceFile[] = []
  for (const entry of json.files) {
    if (!entry || typeof entry !== 'object') {
      continue
    }
    const record = entry as Record<string, unknown>
    const id = readId(record.id ?? record.fileId ?? record.nodeId)
    const name = record.name ?? record.fileName
    const size = record.size
    if (
      !id ||
      typeof name !== 'string' ||
      !isGroupSpaceFileName(name) ||
      typeof size !== 'number' ||
      !Number.isSafeInteger(size) ||
      size <= 0
    ) {
      continue
    }
    files.push({ id, name, size })
  }
  return files
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Group space lookup timed out.')), ms)
  })
  // A late CLI rejection must not surface after the update has already moved on.
  void promise.catch(() => undefined)
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

function pacedCli(
  route: WelinkRoute,
  args: string[],
  timeoutMs: number,
  deadlineAt: number
): Promise<{ stdout: string; stderr: string }> {
  const timeoutError = new Error('Group space lookup timed out.')
  return runPacedWelinkTask(
    () => runWelinkCli(route, args, Math.min(timeoutMs, Math.max(1, deadlineAt - Date.now()))),
    { at: deadlineAt, error: timeoutError }
  )
}

async function listSpace(
  route: WelinkRoute,
  folderId: string,
  signal: AbortSignal,
  deadlineAt: number,
  stopWhen?: (found: { folders: GroupSpaceFolder[]; files: GroupSpaceFile[] }) => boolean
): Promise<{ folders: GroupSpaceFolder[]; files: GroupSpaceFile[] }> {
  const folders: GroupSpaceFolder[] = []
  const files: GroupSpaceFile[] = []
  let offset = 0
  for (let page = 0; page < MAX_PAGES; page += 1) {
    if (signal.aborted) {
      throw new DOMException('The group space lookup was aborted.', 'AbortError')
    }
    const { stdout } = await pacedCli(
      route,
      [
        'onebox',
        'folder-list',
        '--space-id',
        MONICA_UPDATE_MIRROR_SPACE_ID,
        '--folder-id',
        folderId,
        '--limit',
        String(PAGE_LIMIT),
        '--offset',
        String(offset)
      ],
      LIST_TIMEOUT_MS,
      deadlineAt
    )
    const parsed = parseFirstJsonObject(stdout)
    const limit = parsed?.limit
    const totalCount = parsed?.totalCount
    if (
      !parsed ||
      parsed.offset !== offset ||
      typeof limit !== 'number' ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > PAGE_LIMIT ||
      typeof totalCount !== 'number' ||
      !Number.isSafeInteger(totalCount) ||
      totalCount < 0 ||
      !Array.isArray(parsed.folders) ||
      !Array.isArray(parsed.files)
    ) {
      throw new Error('folder-list returned invalid pagination')
    }
    folders.push(...parseFolderListing(parsed).folders)
    files.push(...readFiles(parsed))
    offset += limit
    if (offset >= totalCount || stopWhen?.({ folders, files })) {
      return { folders, files }
    }
    if (parsed.folders.length + parsed.files.length === 0) {
      throw new Error('folder-list returned an empty intermediate page')
    }
  }
  return { folders, files }
}

function failureText(error: unknown): string {
  if (error instanceof WelinkReportError) {
    return error.category
  }
  return error instanceof Error ? error.message : String(error)
}

/**
 * Put the group-space installer on the GitHub cache path when it is the same file.
 * Any miss or failure leaves the cache untouched so the GitHub download still runs.
 */
export async function stageGroupSpaceInstaller(
  artifact: UpdateArtifact,
  destination: string,
  signal: AbortSignal
): Promise<void> {
  const version = artifact.version
  if (!version || signal.aborted) {
    return
  }
  const deadlineAt = Date.now() + MIRROR_BUDGET_MS
  try {
    const route = await withTimeout(
      resolveWelinkRoute(),
      Math.min(ROUTE_TIMEOUT_MS, MIRROR_BUDGET_MS)
    )
    const staged = await stageMatchedInstaller(artifact, destination, signal, {
      listFolders: async (parentId, stopWhen) =>
        (await listSpace(route, parentId, signal, deadlineAt, (found) => stopWhen(found.folders)))
          .folders,
      listFiles: async (folderId) => (await listSpace(route, folderId, signal, deadlineAt)).files,
      download: async (file, directory) => {
        if (deadlineAt - Date.now() < 5_000) {
          throw new Error('Group space lookup timed out.')
        }
        const output = route.wslDistro ? toLinuxPath(directory) : directory
        await pacedCli(
          route,
          [
            'onebox',
            'file-download',
            '--space-id',
            MONICA_UPDATE_MIRROR_SPACE_ID,
            '--file-id',
            file.id,
            '--output',
            output
          ],
          DOWNLOAD_TIMEOUT_MS,
          deadlineAt
        )
      }
    })
    if (signal.aborted || (!staged.ok && staged.reason === 'aborted')) {
      return
    }
    if (staged.ok) {
      console.info(`[updater] Using the group space installer for ${version}.`)
      return
    }
    if (staged.reason === 'mismatch') {
      console.warn(
        `[updater] Group space installer for ${version} did not match the GitHub manifest; downloading from GitHub.`
      )
      return
    }
    console.info(
      `[updater] Group space has no ${groupSpaceVersionFolderName(version)} installer that matches the GitHub manifest; downloading from GitHub.`
    )
  } catch (error) {
    if (signal.aborted) {
      return
    }
    console.warn(
      `[updater] Group space installer unavailable; downloading from GitHub. ${failureText(error)}`
    )
  }
}
