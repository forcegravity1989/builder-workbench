import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { readPrivateWindowsCredentialFile } from '../../../shared/secure-storage/windows-credential-file-io'
import { stageCredentialFile } from '../../credentials/credential-file-io'

// Bound both publication and readback so we never commit an unreadable journal.
const MAX_FILE_BYTES = 16 * 1024 * 1024

export async function readModelConnectionFile(path: string): Promise<Buffer | null> {
  try {
    if (process.platform === 'win32') {
      const info = await lstat(path)
      if (!info.isFile() || info.nlink !== 1) {
        throw new Error('Unsupported model connection file')
      }
      return await readPrivateWindowsCredentialFile(path, MAX_FILE_BYTES)
    }

    const handle = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    )
    try {
      const info = await handle.stat()
      if (
        !info.isFile() ||
        info.nlink !== 1 ||
        info.uid !== process.getuid?.() ||
        (info.mode & 0o077) !== 0 ||
        info.size > MAX_FILE_BYTES
      ) {
        throw new Error('Unsupported or non-private model connection file')
      }
      const bytes = await handle.readFile()
      if (bytes.length > MAX_FILE_BYTES) {
        throw new Error('Model connection file is too large')
      }
      return bytes
    } finally {
      await handle.close()
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null
    }
    throw error
  }
}

export function writeModelConnectionFile(
  path: string,
  value: unknown,
  shouldPublish?: () => Promise<boolean>
): Promise<boolean> {
  const bytes = Buffer.from(`${JSON.stringify(value)}\n`)
  if (bytes.length > MAX_FILE_BYTES) {
    throw new Error('Model connection file is too large')
  }
  return stageCredentialFile(path, bytes, {
    createDirectory: true,
    durable: true,
    requirePrivateWindowsFile: true,
    shouldPublish
  })
}
