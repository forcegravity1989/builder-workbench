// A bot's WeLink assistant AK/SK, sealed whole with the host's keyring and bound to its bot id, so
// the file can't be re-pointed at another bot. BW-owned envelope: the native tool-credential entry
// schema is shaped for HTTP tools and stays untouched; only its unsealed-refusal rule is shared.
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { getSecretStore, hasSecretStore } from '../../../shared/secure-storage/secret-store'
import { writeSecureJsonFile } from '../../../shared/secure-storage/secure-file'
import { refuseUnsealedSecrets } from '../bot-tool-credential-envelope'
import { welinkGatewayFolder } from './welink-gateway-paths'

export type WelinkAssistantCredentials = {
  ak: string
  sk: string
}

const FILE_VERSION = 1
const ENVELOPE = /^(?:sealed|plain):[A-Za-z0-9+/=]*$/

type StoredCredentials = { version: number; envelope: string }

function credentialsFile(botId: string, folder: string): string {
  return join(folder, `${botId}.welink-credentials.json`)
}

function canSeal(): boolean {
  return hasSecretStore() && getSecretStore().isEncryptionAvailable()
}

function seal(botId: string, credentials: WelinkAssistantCredentials): string {
  const payload = JSON.stringify({ botId, ...credentials })
  if (canSeal()) {
    return `sealed:${getSecretStore().encryptString(payload).toString('base64')}`
  }
  return `plain:${Buffer.from(payload, 'utf8').toString('base64')}`
}

function unseal(botId: string, envelope: string): WelinkAssistantCredentials | null {
  const [kind, payload = ''] = envelope.split(':', 2)
  if (kind !== 'plain' && kind !== 'sealed') {
    return null
  }
  if (kind === 'plain' && canSeal()) {
    // A plaintext envelope on a host that seals is not this bot's to read.
    return null
  }
  const bytes = Buffer.from(payload, 'base64')
  const parsed: unknown = JSON.parse(
    kind === 'plain' ? bytes.toString('utf8') : getSecretStore().decryptString(bytes)
  )
  if (typeof parsed !== 'object' || parsed === null) {
    return null
  }
  const { botId: sealedBotId, ak, sk } = parsed as Record<string, unknown>
  if (sealedBotId !== botId || typeof ak !== 'string' || typeof sk !== 'string') {
    return null
  }
  return { ak, sk }
}

/** Throws when the host has no keyring: an unsealed AK/SK would sit where the agent can read it. */
export function saveWelinkCredentials(
  botId: string,
  credentials: WelinkAssistantCredentials,
  folder: string = welinkGatewayFolder()
): void {
  refuseUnsealedSecrets(true)
  const body: StoredCredentials = {
    version: FILE_VERSION,
    envelope: seal(botId, credentials)
  }
  writeSecureJsonFile(credentialsFile(botId, folder), body)
}

export function readWelinkCredentials(
  botId: string,
  folder: string = welinkGatewayFolder()
): WelinkAssistantCredentials | null {
  let stored: unknown
  try {
    stored = JSON.parse(readFileSync(credentialsFile(botId, folder), 'utf8'))
  } catch {
    return null
  }
  if (
    typeof stored !== 'object' ||
    stored === null ||
    (stored as StoredCredentials).version !== FILE_VERSION ||
    !ENVELOPE.test((stored as StoredCredentials).envelope ?? '')
  ) {
    return null
  }
  try {
    return unseal(botId, (stored as StoredCredentials).envelope)
  } catch {
    return null
  }
}

export function deleteWelinkCredentials(
  botId: string,
  folder: string = welinkGatewayFolder()
): void {
  rmSync(credentialsFile(botId, folder), { force: true })
}
