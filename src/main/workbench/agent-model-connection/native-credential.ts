import { link, lstat, mkdir, open, unlink } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  createWindowsCredentialStage,
  readPrivateWindowsCredentialFile
} from '../../../shared/secure-storage/windows-credential-file-io'
import { bestEffortFsyncDirectory } from '../../../shared/secure-storage/secure-file-async-write'
import { fileIdentityKey } from '../../filesystem/file-identity-key'
import type { AppliedConnection } from './connection-journal'
import {
  canonicalNativePath,
  credentialDigest,
  isAbsent,
  readPrivateRegularFile
} from './native-config'

export type ManagedCredential = Extract<AppliedConnection['credential'], { kind: 'managed' }>

export async function hasCanonicalPath(path: string): Promise<boolean> {
  return fileIdentityKey(await canonicalNativePath(path)) === fileIdentityKey(path)
}

export async function readManagedCredential(path: string): Promise<string | null> {
  if (!(await hasCanonicalPath(path))) {
    throw new Error('Unresolved credential path')
  }
  if (process.platform === 'win32') {
    return (await readPrivateWindowsCredentialFile(path, 8192))?.toString('utf8') ?? null
  }
  const info = await lstat(path).catch((error: unknown) => {
    if (isAbsent(error)) {
      return null
    }
    throw error
  })
  if (info && (!info.isFile() || (info.mode & 0o077) !== 0)) {
    throw new Error('Non-private credential path')
  }
  return readPrivateRegularFile(path)
}

export async function managedCredentialMatches(
  credential: AppliedConnection['credential']
): Promise<boolean> {
  if (credential.kind === 'environment') {
    return true
  }
  const raw = await readManagedCredential(credential.path)
  return raw !== null && credentialDigest(raw) === credential.digest
}

function stagedPath(path: string): string {
  return `${path}.staged`
}

export async function assertUnusedCredentialPath(path: string): Promise<void> {
  for (const candidate of [path, stagedPath(path)]) {
    if (
      !(await hasCanonicalPath(candidate)) ||
      (await readPrivateRegularFile(candidate)) !== null
    ) {
      throw new Error('Native credential slot is already occupied')
    }
  }
}

export async function removePrivateStage(stage: string): Promise<void> {
  // The pending journal reserves this name before we create it. It is never a CLI credential.
  if (!(await hasCanonicalPath(stage))) {
    throw new Error('Unresolved staging path')
  }
  await unlink(stage).catch((error: unknown) => {
    if (!isAbsent(error)) {
      throw error
    }
  })
  await bestEffortFsyncDirectory(dirname(stage)).catch((error: unknown) => {
    if (!isAbsent(error)) {
      throw error
    }
  })
}

export function removeCredentialStage(path: string): Promise<void> {
  return removePrivateStage(stagedPath(path))
}

export async function writePrivateStage(stage: string, value: string): Promise<boolean> {
  if (!(await hasCanonicalPath(stage))) {
    return false
  }
  if (process.platform === 'win32') {
    return createWindowsCredentialStage(stage, value, true)
  }
  const handle = await open(stage, 'wx', 0o600)
  try {
    await handle.writeFile(value)
    await handle.sync()
    return true
  } finally {
    await handle.close()
  }
}

export async function publishManagedCredential(
  credential: ManagedCredential,
  key: string
): Promise<boolean> {
  const { path } = credential
  const directory = dirname(path)
  const stage = stagedPath(path)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  await assertUnusedCredentialPath(path)
  if (!(await writePrivateStage(stage, key)) || !(await hasCanonicalPath(path))) {
    return false
  }
  // CREATE_NEW staging plus a no-replace publish: neither step can replace a user's file.
  await link(stage, path)
  await removeCredentialStage(path)
  return managedCredentialMatches(credential)
}
