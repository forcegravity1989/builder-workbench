import {
  normalizeOneboxId,
  parseFirstJsonObject,
  runWelinkCliWithRetry,
  WelinkReportError,
  type WelinkRoute
} from './welink-onebox-client'

const WELINK_METADATA_TIMEOUT_MS = 30_000

export type OneboxFileInfo = {
  id: string
  name: string
  md5: string | null
  modifiedAt: number | null
  parent: string | null
  versions: number | null
}

export type OneboxSearchedFile = {
  id: string
  name: string
  md5: string | null
  folderId: string | null
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseOneboxFileInfo(json: Record<string, unknown> | null): OneboxFileInfo | null {
  if (!json) {
    return null
  }
  const id = normalizeOneboxId(json.id ?? json.fileId ?? json.nodeId)
  const name = json.name ?? json.fileName
  if (!id || typeof name !== 'string') {
    return null
  }
  const md5 = typeof json.md5 === 'string' && json.md5.trim() ? json.md5.trim() : null
  const modifiedAt =
    typeof json.modifiedAt === 'number' && Number.isFinite(json.modifiedAt) ? json.modifiedAt : null
  const parent = normalizeOneboxId(json.parent ?? json.parentId)
  const versions =
    typeof json.versions === 'number' && Number.isSafeInteger(json.versions) ? json.versions : null
  return { id, name, md5, modifiedAt, parent, versions }
}

export async function getOneboxFileInfo(
  route: WelinkRoute,
  spaceId: string,
  fileId: string,
  options?: { signal?: AbortSignal }
): Promise<OneboxFileInfo> {
  const { stdout } = await runWelinkCliWithRetry(
    route,
    ['onebox', 'file-info', '--space-id', spaceId, '--file-id', fileId],
    WELINK_METADATA_TIMEOUT_MS,
    { signal: options?.signal }
  )
  const info = parseOneboxFileInfo(parseFirstJsonObject(stdout))
  if (!info) {
    throw new WelinkReportError('cli-incompatible', 'file-info returned an invalid payload')
  }
  return info
}

export function parseTeamDirectorySearchResult(
  json: Record<string, unknown> | null,
  fileName: string,
  folderName: string
): OneboxSearchedFile | null {
  const candidates = Array.isArray(json?.files)
    ? json.files
    : Array.isArray(json?.nodes)
      ? json.nodes
      : []
  for (const entry of candidates) {
    if (!isObjectRecord(entry)) {
      continue
    }
    if ((entry.name ?? entry.fileName) !== fileName) {
      continue
    }
    const pathEntries = Array.isArray(entry.path) ? entry.path : null
    if (!pathEntries || pathEntries.length !== 1) {
      continue
    }
    const parentEntry = pathEntries[0]
    if (
      !isObjectRecord(parentEntry) ||
      (parentEntry.name ?? parentEntry.folderName) !== folderName
    ) {
      continue
    }
    const parentOfFolder = normalizeOneboxId(parentEntry.parent ?? parentEntry.parentId)
    if (parentOfFolder !== null && parentOfFolder !== '0') {
      continue
    }
    const id = normalizeOneboxId(entry.id ?? entry.fileId ?? entry.nodeId)
    const folderId = normalizeOneboxId(entry.parent ?? parentEntry.id ?? parentEntry.folderId)
    if (!id) {
      continue
    }
    const md5 = typeof entry.md5 === 'string' && entry.md5.trim() ? entry.md5.trim() : null
    return { id, name: fileName, md5, folderId }
  }
  return null
}

export async function findTeamDirectoryFileViaSearch(
  route: WelinkRoute,
  spaceId: string,
  options?: { signal?: AbortSignal }
): Promise<OneboxSearchedFile | null> {
  const { stdout } = await runWelinkCliWithRetry(
    route,
    [
      'onebox',
      'node-search',
      '--space-id',
      spaceId,
      '--name',
      'team.json',
      '--exact-search',
      '--file-type',
      'file',
      '--with-path'
    ],
    WELINK_METADATA_TIMEOUT_MS,
    { signal: options?.signal }
  )
  const parsed = parseFirstJsonObject(stdout)
  if (!parsed) {
    throw new WelinkReportError('cli-incompatible', 'node-search returned no JSON payload')
  }
  return parseTeamDirectorySearchResult(parsed, 'team.json', 'BW')
}
