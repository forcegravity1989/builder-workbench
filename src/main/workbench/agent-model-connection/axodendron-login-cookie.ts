import type { CookiesSetDetails } from 'electron'
import {
  AXODENDRON_COOKIE_NAME,
  AXODENDRON_COOKIE_URL,
  AXODENDRON_HOST
} from './axodendron-constants'

export type RawAxodendronCookie = {
  name?: unknown
  value?: unknown
  domain?: unknown
  path?: unknown
  secure?: unknown
  httpOnly?: unknown
  hostOnly?: unknown
  session?: unknown
  expires?: unknown
  expirationDate?: unknown
  sameSite?: unknown
}

function mapSameSite(value: unknown): CookiesSetDetails['sameSite'] | undefined {
  if (typeof value !== 'string') {
    return undefined
  }
  switch (value.toLowerCase()) {
    case 'strict':
      return 'strict'
    case 'lax':
      return 'lax'
    case 'none':
    case 'no_restriction':
      return 'no_restriction'
    case 'unspecified':
      return 'unspecified'
    default:
      return undefined
  }
}

export function mapAxodendronSessionCookie(
  candidate: RawAxodendronCookie,
  now = Date.now()
): CookiesSetDetails | undefined {
  const expirationDate =
    typeof candidate.expirationDate === 'number' ? candidate.expirationDate : candidate.expires
  const sameSite = mapSameSite(candidate.sameSite)
  if (
    candidate.name !== AXODENDRON_COOKIE_NAME ||
    typeof candidate.value !== 'string' ||
    !candidate.value ||
    candidate.domain !== AXODENDRON_HOST ||
    candidate.hostOnly === false ||
    candidate.path !== '/axodendron' ||
    candidate.secure !== true ||
    candidate.httpOnly !== true ||
    candidate.session === true ||
    (candidate.sameSite !== undefined && sameSite === undefined) ||
    typeof expirationDate !== 'number' ||
    !Number.isFinite(expirationDate) ||
    expirationDate <= now / 1000
  ) {
    return undefined
  }
  return {
    url: AXODENDRON_COOKIE_URL,
    name: AXODENDRON_COOKIE_NAME,
    value: candidate.value,
    path: '/axodendron',
    secure: true,
    httpOnly: true,
    sameSite,
    expirationDate
  }
}
