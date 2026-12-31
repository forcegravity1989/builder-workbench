import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  TeamDirectory,
  TeamDirectoryProject,
  TeamDirectoryWriteResult
} from '../../../shared/team-directory'
import {
  createFolder,
  listFolder,
  uploadOneboxFile,
  WelinkReportError,
  withTransientRetry,
  type WelinkRoute
} from '../reporting/welink-onebox-client'
import {
  cacheWrittenDirectory,
  invalidateCachedTeamSpace,
  readCachedTeamEntry
} from './team-directory-cache'
import { mergeTeamDirectory, TEAM_DIRECTORY_WRITE_CONFLICT } from './team-directory-merge'
import {
  downloadTeamDirectoryFile,
  mergeTeamMembers,
  parseTeamDirectoryText
} from './team-directory-parse'
import { checkedRoster, currentAccount } from './team-member-session'

export type DirectoryWrite = {
  route: WelinkRoute
  userDataPath?: string
  directory: TeamDirectory
  baseDirectory: TeamDirectory
  baseFileId: string | null
  memberId: string
  requiredProjects?: readonly TeamDirectoryProject[]
}

async function authorize(args: DirectoryWrite) {
  const { team_space_id: space, team_group_id: group } = args.directory
  const account = await currentAccount(args.route)
  const entry = await readCachedTeamEntry(args.userDataPath, group, space)
  const roster = checkedRoster(entry, account)
  if (roster.currentMemberId !== args.memberId) {
    throw new Error('当前 WeLink 登录身份已变化，请重新打开团队设置。')
  }
  return { roster, entry }
}

async function listTeamFile(route: WelinkRoute, space: string, folder: string) {
  const listing = await listFolder(route, space, folder)
  const files = listing.files.filter((file) => file.name === 'team.json')
  if (files.length > 1) {
    throw new Error(TEAM_DIRECTORY_WRITE_CONFLICT)
  }
  return files[0]
}

const unconfirmed = '未能确认团队目录是否已保存。'

function confirmationError(error: unknown): Error {
  if (
    error instanceof WelinkReportError &&
    error.category === 'network' &&
    /timed? ?out|ETIMEDOUT|超时/i.test(error.detail)
  ) {
    return new Error(`${unconfirmed}WeLink 响应超时，请稍后核对。`)
  }
  const category = error instanceof WelinkReportError ? error.category : null
  const reason =
    category === 'rate-limit'
      ? 'WeLink 请求过于频繁，请稍后核对。'
      : category === 'network'
        ? '请检查内网连接后核对。'
        : category === 'auth'
          ? '请登录 welink-cli 后核对。'
          : '请核对群空间中的最新内容。'
  // Keep the cause actionable without propagating CLI diagnostics or a retryable upload error.
  return new Error(`${unconfirmed}${reason}`)
}

async function saveAttempt(
  args: DirectoryWrite,
  path: string,
  beginUpload: () => { at: number; error: unknown } | undefined
) {
  const { route, directory, baseDirectory, memberId, baseFileId } = args
  const { team_space_id: space, team_group_id: group } = directory
  const { entry } = await authorize(args)
  const root = await listFolder(route, space, '0')
  const folders = root.folders.filter((entry) => entry.name === 'BW')
  if (folders.length > 1 || (!folders.length && baseFileId !== null)) {
    throw new Error(TEAM_DIRECTORY_WRITE_CONFLICT)
  }
  const folder = folders[0]?.id ?? (await createFolder(route, space, '0', 'BW'))
  // Reuse only a verified locator. Always download the bytes for the merge,
  // then check the unique path, file ID and digest again before uploading.
  const before =
    baseFileId &&
    /^\d+$/.test(baseFileId) &&
    entry?.fileId === baseFileId &&
    entry.bwFolderId === folder
      ? { id: baseFileId }
      : await listTeamFile(route, space, folder)
  if (baseFileId !== null && before?.id !== baseFileId) {
    throw new Error(TEAM_DIRECTORY_WRITE_CONFLICT)
  }
  const saved =
    before &&
    (await downloadTeamDirectoryFile(route, group, space, before.id).catch((error: unknown) => {
      if (
        error instanceof WelinkReportError &&
        error.detail.includes('This file does not exist.')
      ) {
        throw new Error(TEAM_DIRECTORY_WRITE_CONFLICT)
      }
      throw error
    }))
  const latest: unknown = saved ? JSON.parse(saved.raw) : { ...directory, hosts: [], projects: [] }
  const merged = mergeTeamDirectory(
    baseDirectory,
    directory,
    latest,
    memberId,
    args.requiredProjects
  )
  const text = `${JSON.stringify(merged, null, 2)}\n`
  await writeFile(path, text, 'utf8')
  // A download can race the listing. Compare the downloaded bytes to the last
  // observation before uploading. OneBox CLI has no atomic compare-and-swap.
  const current = await listTeamFile(route, space, folder)
  if (current?.id !== saved?.fileId) {
    throw new Error(TEAM_DIRECTORY_WRITE_CONFLICT)
  }
  if (saved && current) {
    const digest =
      current.md5 ?? (await downloadTeamDirectoryFile(route, group, space, current.id)).fileMd5
    if (digest !== saved.fileMd5) {
      throw new Error(TEAM_DIRECTORY_WRITE_CONFLICT)
    }
    if (merged === latest) {
      const { roster } = await authorize(args)
      return {
        roster,
        directory: saved.directory,
        fileId: saved.fileId,
        fileMd5: saved.fileMd5,
        bwFolderId: folder
      }
    }
  }

  const { roster } = await authorize(args)
  let uploaded: string | undefined
  try {
    uploaded = await uploadOneboxFile(route, space, folder, path, {
      retry: false,
      deadline: beginUpload()
    })
  } catch (error) {
    // A lost acknowledgement may hide a committed write. Only an explicit
    // rejection can restart the read/merge/upload sequence.
    if (!(error instanceof WelinkReportError && ['network', 'unknown'].includes(error.category))) {
      throw error
    }
  }
  const fileMd5 = createHash('md5').update(text, 'utf8').digest('hex')
  try {
    const remote = await listTeamFile(route, space, folder)
    if (!remote || (uploaded && remote.id !== uploaded)) {
      throw new Error(unconfirmed)
    }
    const digest =
      remote.md5 ?? (await downloadTeamDirectoryFile(route, group, space, remote.id)).fileMd5
    if (digest !== fileMd5) {
      throw new Error(unconfirmed)
    }
    return {
      roster,
      directory: parseTeamDirectoryText(text, group, space),
      fileId: remote.id,
      fileMd5,
      bwFolderId: folder
    }
  } catch (error) {
    throw confirmationError(error)
  }
}

export async function saveDirectory(
  args: DirectoryWrite,
  invalidate: () => void
): Promise<TeamDirectoryWriteResult> {
  const space = args.directory.team_space_id
  const root = await mkdtemp(join(tmpdir(), 'bw-team-directory-write-'))
  try {
    const { roster, ...result } = await withTransientRetry(
      (begin) => saveAttempt(args, join(root, 'team.json'), () => begin('per-upload')),
      true
    )
    const remoteHosts = result.directory.hosts
    const directory = { ...result.directory, hosts: mergeTeamMembers(roster.members, remoteHosts) }
    invalidate()
    await cacheWrittenDirectory(args.userDataPath, args.route, {
      ...result,
      ...roster,
      directory,
      remoteHosts,
      syncedAt: Date.now()
    })
    return { fileId: result.fileId, directory }
  } catch (error) {
    invalidate()
    await invalidateCachedTeamSpace(args.userDataPath, space)
    throw error
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
