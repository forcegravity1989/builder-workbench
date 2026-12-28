import { readdir } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'
import type { AppliedConnection, RetiredCredential } from './connection-journal'
import {
  publishDshCredentialRef,
  readDshCredentialRef,
  recoverDshCredentialRef
} from './dsh-credential-file'
import { dshProfileLocations, readDshNativeInput } from './dsh-model-route'
import { dshProfileRowIds, parseDshProfileConfig, readDshProfileField } from './dsh-profile-config'
import { credentialDigest, isAbsent } from './native-config'

async function childNames(path: string): Promise<string[]> {
  return readdir(path).catch((error: unknown) => {
    if (isAbsent(error)) {
      return []
    }
    throw error
  })
}

function mentionsRef(value: unknown, ref: string): boolean {
  if (typeof value === 'string') {
    return value.includes(ref)
  }
  return value !== null && typeof value === 'object'
    ? Object.entries(value).some(([key, child]) => key.includes(ref) || mentionsRef(child, ref))
    : false
}

async function patchMentionsRef(path: string, ref: string): Promise<boolean> {
  const patch = parseDshProfileConfig(await readDshNativeInput(path))
  return dshProfileRowIds(patch).some((id) => mentionsRef(readDshProfileField(patch, [id]), ref))
}

async function keptPatchMentionsRef(path: string, ref: string): Promise<boolean> {
  const directory = dirname(path)
  const prefix = `${basename(path)}.orca-kept-`
  for (const name of await childNames(directory)) {
    if (
      name.startsWith(prefix) &&
      /^[0-9a-f]{16}(?:-\d+)?$/u.test(name.slice(prefix.length)) &&
      (await patchMentionsRef(join(directory, name), ref))
    ) {
      return true
    }
  }
  return false
}

export async function retireDshCredential(
  { configPath, path, digest }: RetiredCredential,
  ref: string,
  connections: AppliedConnection[]
): Promise<boolean> {
  const locations = dshProfileLocations(configPath)
  if (relative(path, locations.credentials) !== '') {
    throw new Error('Unresolved Harness credential path')
  }
  if (
    connections.some(
      ({ credential }) =>
        credential.kind === 'dsh-ref' &&
        credential.ref === ref &&
        relative(credential.path, path) === ''
    )
  ) {
    return true
  }
  await recoverDshCredentialRef(path, ref)
  const current = await readDshCredentialRef(path, ref)
  if (current === null || credentialDigest(current) !== digest) {
    return true
  }
  const profiles = join(locations.dshHome, 'profiles')
  const otherPatches = (await readdir(profiles, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
    .filter((entry) => entry.name !== 'node_modules')
    .map((entry) => join(profiles, entry.name, 'cordis.patch.yml'))
  const patches = new Set([configPath, locations.homePatch, ...otherPatches])
  // Read preserved copies before their live paths in case the user restores a copy concurrently.
  for (const patch of patches) {
    if (await keptPatchMentionsRef(patch, ref)) {
      return false
    }
  }
  for (const patch of patches) {
    if (await patchMentionsRef(patch, ref)) {
      return true
    }
  }
  return publishDshCredentialRef(path, ref, current, null)
}
