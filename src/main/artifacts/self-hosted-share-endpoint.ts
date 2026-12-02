import { readFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { writeSecureJsonFileAsync } from '../../shared/secure-file-async'
import { SHARE_ENROLL_KEY, SHARE_SERVER_URL } from './self-hosted-share-config'

/**
 * The endpoint a Workbench install publishes artifacts to: the team's self-hosted
 * `services/bw-share`. The compiled constants stay the default so an upgrade or a fresh install
 * keeps working with no configuration; a settings entry may override them per machine for a team
 * that runs its own server (issue #834). No Orca account is involved at any point.
 */
export type ShareEndpoint = {
  serverUrl: string
  enrollKey: string
}

export const DEFAULT_SHARE_ENDPOINT: ShareEndpoint = {
  serverUrl: SHARE_SERVER_URL,
  enrollKey: SHARE_ENROLL_KEY
}

export type EndpointValidation =
  | { ok: true; endpoint: ShareEndpoint }
  | { ok: false; message: string }

function normalizeServerUrl(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

/**
 * Reject anything the host client cannot actually call. The address must be a plain http(s) URL —
 * the service speaks that, and refusing other schemes here keeps an operator typo from turning into
 * a confusing transport failure on every share.
 */
export function normalizeShareEndpoint(input: {
  serverUrl: string
  enrollKey: string
}): EndpointValidation {
  const serverUrl = normalizeServerUrl(input.serverUrl)
  if (serverUrl === '') {
    return { ok: false, message: '请填写分享服务地址' }
  }
  let parsed: URL
  try {
    parsed = new URL(serverUrl)
  } catch {
    return { ok: false, message: '分享服务地址不是合法的 URL' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, message: '分享服务地址必须以 http:// 或 https:// 开头' }
  }
  return { ok: true, endpoint: { serverUrl, enrollKey: input.enrollKey.trim() } }
}

export function isDefaultShareEndpoint(endpoint: ShareEndpoint): boolean {
  return (
    endpoint.serverUrl === DEFAULT_SHARE_ENDPOINT.serverUrl &&
    endpoint.enrollKey === DEFAULT_SHARE_ENDPOINT.enrollKey
  )
}

type StoredShareEndpoint = { version: 1; serverUrl: string; enrollKey: string }

/**
 * Keeps the per-machine endpoint override in a Workbench-owned file, beside the device token
 * record. A missing file, or one whose address is blank, falls back to the compiled default so a
 * hand-edited or truncated file can never leave sharing with nowhere to publish.
 */
export function createShareEndpointStore(options: { dataDir: () => string }): {
  read: () => Promise<ShareEndpoint>
  save: (endpoint: ShareEndpoint) => Promise<void>
} {
  const endpointPath = (): string => join(options.dataDir(), 'endpoint.json')

  async function read(): Promise<ShareEndpoint> {
    let raw: string
    try {
      raw = await readFile(endpointPath(), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { ...DEFAULT_SHARE_ENDPOINT }
      }
      throw error
    }
    try {
      const parsed = JSON.parse(raw) as Partial<StoredShareEndpoint> | null
      if (!parsed || typeof parsed !== 'object') {
        return { ...DEFAULT_SHARE_ENDPOINT }
      }
      const serverUrl = typeof parsed.serverUrl === 'string' ? parsed.serverUrl.trim() : ''
      if (serverUrl === '') {
        return { ...DEFAULT_SHARE_ENDPOINT }
      }
      return {
        serverUrl,
        enrollKey: typeof parsed.enrollKey === 'string' ? parsed.enrollKey : ''
      }
    } catch (error) {
      if (error instanceof SyntaxError) {
        // A corrupt override must not lock sharing; keep the bad copy for diagnosis and fall back.
        await quarantine(endpointPath())
        return { ...DEFAULT_SHARE_ENDPOINT }
      }
      throw error
    }
  }

  function save(endpoint: ShareEndpoint): Promise<void> {
    const next: StoredShareEndpoint = {
      version: 1,
      serverUrl: endpoint.serverUrl.trim(),
      enrollKey: endpoint.enrollKey.trim()
    }
    return writeSecureJsonFileAsync(endpointPath(), next, undefined, { durable: true }).then(
      (restricted) => {
        if (restricted === false) {
          console.error(
            'Workbench share endpoint was saved but its permissions could not be restricted'
          )
        }
      }
    )
  }

  return { read, save }
}

async function quarantine(path: string): Promise<void> {
  try {
    await rename(path, `${path}.corrupt-${Date.now()}`)
  } catch (error) {
    console.error('Failed to quarantine corrupt share endpoint file:', error)
  }
}
