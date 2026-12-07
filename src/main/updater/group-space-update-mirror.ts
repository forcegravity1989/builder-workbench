import { createHash } from 'node:crypto'
import { createReadStream, linkSync } from 'node:fs'
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  groupSpaceVersionFolderName,
  installerAssetName,
  selectGroupSpaceInstaller,
  selectGroupSpaceVersionFolder,
  type GroupSpaceFile,
  type GroupSpaceFolder
} from './group-space-installer-match'
import type { UpdateArtifact } from './resumable-update-download'

export type GroupSpaceMirrorIo = {
  listFolders: (
    parentId: string,
    stopWhen: (folders: readonly GroupSpaceFolder[]) => boolean
  ) => Promise<readonly GroupSpaceFolder[]>
  listFiles: (folderId: string) => Promise<readonly GroupSpaceFile[]>
  download: (file: GroupSpaceFile, directory: string) => Promise<void>
}

export type GroupSpaceStageResult =
  | { ok: true }
  | { ok: false; reason: 'aborted' | 'missing' | 'mismatch' }

async function sha512Matches(file: string, sha512: string, signal: AbortSignal): Promise<boolean> {
  const encoding = /^[a-f\d]{128}$/i.test(sha512) ? 'hex' : 'base64'
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(file, { signal })) {
    hash.update(chunk)
  }
  return hash.digest(encoding) === sha512
}

/** Copy a group-space installer onto the GitHub cache path only when the bytes match the manifest. */
export async function stageMatchedInstaller(
  artifact: UpdateArtifact,
  destination: string,
  signal: AbortSignal,
  io: GroupSpaceMirrorIo
): Promise<GroupSpaceStageResult> {
  if (signal.aborted) {
    return { ok: false, reason: 'aborted' }
  }
  const version = artifact.version
  const assetName = version ? installerAssetName(artifact.url) : null
  if (!version || !assetName) {
    return { ok: false, reason: 'missing' }
  }
  const folderName = groupSpaceVersionFolderName(version)
  const folders = await io.listFolders('0', (found) =>
    found.some((folder) => folder.name === folderName)
  )
  const folder = selectGroupSpaceVersionFolder(folders, version)
  if (!folder || signal.aborted) {
    return { ok: false, reason: signal.aborted ? 'aborted' : 'missing' }
  }
  const file = selectGroupSpaceInstaller(
    await io.listFiles(folder.id),
    assetName,
    version,
    artifact.size
  )
  if (!file || signal.aborted) {
    return { ok: false, reason: signal.aborted ? 'aborted' : 'missing' }
  }
  await mkdir(dirname(destination), { recursive: true })
  const tempDir = await mkdtemp(join(dirname(destination), 'monica-group-installer-'))
  try {
    await io.download(file, tempDir)
    if (signal.aborted) {
      return { ok: false, reason: 'aborted' }
    }
    const downloaded = join(tempDir, file.name)
    const info = await stat(downloaded)
    if (
      info.size !== artifact.size ||
      !(await sha512Matches(downloaded, artifact.sha512, signal))
    ) {
      return { ok: false, reason: 'mismatch' }
    }
    signal.throwIfAborted()
    // Publish in one step without overwriting a concurrent GitHub transfer.
    linkSync(downloaded, destination)
    return { ok: true }
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
}
