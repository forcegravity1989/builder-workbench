import type { AppliedConnection } from './connection-journal'
import { readDshCredentialRef } from './dsh-credential-file'
import { credentialDigest } from './native-config'
import { readManagedCredential } from './native-credential'

export async function managedCredentialMatches(
  credential: AppliedConnection['credential']
): Promise<boolean> {
  if (credential.kind === 'environment') {
    return true
  }
  const raw =
    credential.kind === 'dsh-ref'
      ? await readDshCredentialRef(credential.path, credential.ref)
      : await readManagedCredential(credential.path)
  return raw !== null && credentialDigest(raw) === credential.digest
}
