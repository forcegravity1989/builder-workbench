import type { AppliedConnection } from './connection-journal'
import { readDshCredentialRef } from './dsh-credential-file'
import {
  credentialDigest,
  parseNativeConfig,
  readField,
  readPrivateRegularFile
} from './native-config'
import { copilotRegistryKey } from './copilot-registry'
import { parseGrokConfig, readGrokField } from './grok-config'
import { readManagedCredential } from './native-credential'

export async function managedCredentialMatches(
  credential: AppliedConnection['credential']
): Promise<boolean> {
  if (credential.kind === 'unmanaged' || credential.kind === 'environment') {
    return true
  }
  if (credential.kind === 'inline-byok') {
    const raw = await readPrivateRegularFile(credential.path)
    const grok = credential.format === 'grok' ? parseGrokConfig(raw) : null
    return credential.names.every((name) => {
      const key = grok
        ? readGrokField(grok, ['model', name, 'api_key'])
        : copilotRegistryKey(raw, name)
      return typeof key === 'string' && credentialDigest(key) === credential.digest
    })
  }
  if (credential.kind === 'settings') {
    const raw = await readPrivateRegularFile(credential.path)
    const config = parseNativeConfig(raw)
    const fields = credential.fields ?? [credential.field ?? 'ANTHROPIC_AUTH_TOKEN']
    return fields.every((field) => {
      const key = readField(config, ['env', field])
      return typeof key === 'string' && credentialDigest(key) === credential.digest
    })
  }
  const raw =
    credential.kind === 'dsh-ref'
      ? await readDshCredentialRef(credential.path, credential.ref)
      : await readManagedCredential(credential.path)
  return raw !== null && credentialDigest(raw) === credential.digest
}
