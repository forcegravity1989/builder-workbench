import type { AppliedConnection } from './connection-journal'
import { readDshCredentialRef } from './dsh-credential-file'
import {
  credentialDigest,
  parseNativeConfig,
  readField,
  readPrivateRegularFile
} from './native-config'
import { readManagedCredential } from './native-credential'

export async function managedCredentialMatches(
  credential: AppliedConnection['credential']
): Promise<boolean> {
  if (credential.kind === 'unmanaged' || credential.kind === 'environment') {
    return true
  }
  if (credential.kind === 'settings') {
    const raw = await readPrivateRegularFile(credential.path)
    const key = readField(parseNativeConfig(raw), [
      'env',
      credential.field ?? 'ANTHROPIC_AUTH_TOKEN'
    ])
    return typeof key === 'string' && credentialDigest(key) === credential.digest
  }
  const raw =
    credential.kind === 'dsh-ref'
      ? await readDshCredentialRef(credential.path, credential.ref)
      : await readManagedCredential(credential.path)
  return raw !== null && credentialDigest(raw) === credential.digest
}
