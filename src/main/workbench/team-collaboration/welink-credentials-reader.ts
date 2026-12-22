import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export type LocalWelinkCredentials = {
  memberId: string
  authenticated: boolean
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseTimestampMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1e12 ? value : value * 1000
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value.trim())
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function isTokenUnexpired(fetchedAt: unknown, expiresIn: unknown, now: number): boolean {
  const fetchedMs = parseTimestampMs(fetchedAt)
  if (fetchedMs === null) {
    return false
  }
  if (typeof expiresIn !== 'number' || !Number.isFinite(expiresIn) || expiresIn <= 0) {
    return false
  }
  return fetchedMs + expiresIn * 1000 > now
}

export function defaultWelinkCredentialsPath(): string {
  return join(homedir(), '.welink-cli', 'credentials.json')
}

/**
 * Reads `~/.welink-cli/credentials.json` directly (<1ms, 0 child processes, 0 gateway quota).
 * Returns `null` when the file is missing, unreadable, or lacks a usable member identity so the
 * caller can gracefully fall back to `welink-cli auth status`.
 */
export async function readLocalWelinkCredentials(options?: {
  filePath?: string
  now?: number
}): Promise<LocalWelinkCredentials | null> {
  const filePath = options?.filePath ?? defaultWelinkCredentialsPath()
  const now = options?.now ?? Date.now()
  try {
    const raw = await readFile(filePath, 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (!isObjectRecord(parsed)) {
      return null
    }
    const uid = typeof parsed.uid === 'string' ? parsed.uid.trim() : ''
    const w3Account = typeof parsed.w3Account === 'string' ? parsed.w3Account.trim() : ''
    const memberId = uid || w3Account
    if (!memberId) {
      return null
    }
    const hasUserToken = typeof parsed.userToken === 'string' && parsed.userToken.trim().length > 0
    const hasRefreshToken =
      typeof parsed.refreshToken === 'string' && parsed.refreshToken.trim().length > 0
    const userTokenLive =
      hasUserToken && isTokenUnexpired(parsed.tokenFetchedAt, parsed.expiresIn, now)
    const refreshTokenLive =
      hasRefreshToken &&
      isTokenUnexpired(parsed.refreshTokenFetchedAt, parsed.refreshExpiresIn, now)
    if (!hasUserToken && !hasRefreshToken) {
      return null
    }
    return {
      memberId,
      authenticated: userTokenLive || refreshTokenLive
    }
  } catch {
    return null
  }
}
