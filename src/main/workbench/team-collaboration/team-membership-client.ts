// Why: resolving *who is in the WeLink group* and *who the signed-in member is*
// is a separate job from reading and writing the team.json document, and it is
// the part that used to be re-queried on every single directory read. Keeping it
// here puts each cache next to the command that fills it.
//
// Commands used: `im query-group-member`, `contact detail`, `search person`, `auth status`.
import {
  parseFirstJsonObject,
  runWelinkCliWithRetry,
  type WelinkRoute
} from '../reporting/welink-onebox-client'
import type { TeamDirectoryMember } from '../../../shared/team-directory'
import { parseRecentConversationGroupNames } from '../../../shared/team-name'

export async function queryGroupMembers(
  route: WelinkRoute,
  groupId: string
): Promise<TeamDirectoryMember[]> {
  const { stdout } = await runWelinkCliWithRetry(
    route,
    ['im', 'query-group-member', '--group-id', groupId],
    30_000
  )
  const parsed = parseJsonPayload(stdout)
  if (!parsed) {
    throw new Error('query-group-member returned no JSON payload')
  }
  const rows = Array.isArray(parsed)
    ? parsed
    : parsed &&
        typeof parsed === 'object' &&
        Array.isArray((parsed as { members?: unknown }).members)
      ? (parsed as { members: unknown[] }).members
      : parsed &&
          typeof parsed === 'object' &&
          Array.isArray((parsed as { respData?: unknown }).respData)
        ? (parsed as { respData: unknown[] }).respData
        : null
  if (!rows) {
    throw new Error('query-group-member returned an invalid members payload')
  }
  return rows.flatMap((row) => {
    if (!row || typeof row !== 'object') {
      return []
    }
    const value = row as Record<string, unknown>
    const memberId = value.memberAccount ?? value.welinkId ?? value.member_id
    const memberType = value.memberType
    if (
      typeof memberId !== 'string' ||
      ['TYPE_AGENT_ASSISTANT', 'TYPE_ASSISTANT'].includes(String(memberType))
    ) {
      return []
    }
    return [
      {
        member_id: memberId,
        ...(typeof value.name === 'string' ? { name: value.name } : {}),
        ...(typeof value.avatar === 'string' ? { avatar: value.avatar } : {}),
        ...(typeof memberType === 'string' ? { member_type: memberType } : {}),
        identity_source: 'welink-cli' as const
      }
    ]
  })
}

const CONTACT_DETAIL_BATCH = 30

type MemberProfile = { name?: string; avatar?: string }

function parseContactUsers(users: unknown): Record<string, unknown>[] {
  return Array.isArray(users)
    ? users.filter((user): user is Record<string, unknown> =>
        Boolean(user && typeof user === 'object')
      )
    : []
}

// A group's W3 account can be absent from contact detail, which takes WeLink IDs.
// Search is fuzzy, so only use a unique exact W3 match for display.
async function searchMemberName(route: WelinkRoute, account: string): Promise<string | undefined> {
  try {
    const { stdout } = await runWelinkCliWithRetry(
      route,
      ['search', 'person', '--text', account],
      5000
    )
    const result = (
      parseJsonPayload(stdout) as { search_cli_person?: { code?: string; data?: unknown } } | null
    )?.search_cli_person
    if (result?.code !== '200' || !Array.isArray(result.data)) {
      return undefined
    }
    const matches = result.data.filter(
      (user) => typeof user?.w3account === 'string' && user.w3account.toLowerCase() === account
    )
    const name = matches.length === 1 ? matches[0].chineseName : undefined
    return typeof name === 'string' ? name.trim() || undefined : undefined
  } catch {
    return undefined
  }
}

function parseContactProfiles(stdout: string, accounts: string[]) {
  const profiles = new Map<string, MemberProfile>()
  const unmatched: string[] = []
  const result = parseJsonPayload(stdout) as { code?: string; users?: unknown } | null
  const users = parseContactUsers(result?.users)
  // Partial batches succeed, while a batch with no known IDs returns 47111.
  const canSearch =
    Array.isArray(result?.users) &&
    (result.code === '47111' || (result.code === '0' && users.length > 0))
  for (const account of accounts) {
    const key = account.toLowerCase()
    const matches = users.filter((user) =>
      [user.personAccount, user.w3Account].some(
        (alias) => typeof alias === 'string' && alias.toLowerCase() === key
      )
    )
    if (matches.length === 0 && canSearch && /^[a-z]+\d+$/.test(key)) {
      unmatched.push(key)
    }
    if (matches.length !== 1) {
      continue
    }
    const [value] = matches
    const avatar = (value.avatar as { custom?: unknown } | undefined)?.custom
    profiles.set(key, {
      ...(typeof value.chineseName === 'string' && value.chineseName
        ? { name: value.chineseName }
        : {}),
      ...(typeof avatar === 'string' && avatar ? { avatar: toDirectAvatarUrl(avatar) } : {})
    })
  }
  return { profiles, unmatched }
}

export async function resolveCurrentTeamMemberId(
  route: WelinkRoute,
  members: readonly TeamDirectoryMember[],
  memberId: string | null
): Promise<string | null> {
  if (!memberId) {
    return null
  }
  const account = memberId.toLowerCase()
  const direct = members.find((member) => member.member_id.toLowerCase() === account)
  if (direct) {
    return direct.member_id
  }

  try {
    // The roster can expose the W3 account while auth status reports the WeLink account.
    // Confirm that the contact record belongs to this signed-in account before using its alias.
    const { stdout } = await runWelinkCliWithRetry(route, ['contact', 'detail', memberId], 30_000)
    const result = parseJsonPayload(stdout) as { users?: unknown } | null
    const contacts = parseContactUsers(result?.users).filter(
      (user) =>
        typeof user.personAccount === 'string' && user.personAccount.toLowerCase() === account
    )
    const alias = contacts.length === 1 ? contacts[0].w3Account : null
    if (typeof alias === 'string' && alias) {
      const groupAccount = alias.toLowerCase()
      const matches = members.filter((member) => member.member_id.toLowerCase() === groupAccount)
      if (matches.length === 1) {
        return matches[0].member_id
      }
    }
  } catch {
    // A failed contact lookup must still allow the caller to read the directory.
  }
  return memberId
}

// The wecontact avatar URL only redirects to the w3 face service, and the renderer's image loader
// does not follow that redirect, so point at the final service directly.
function toDirectAvatarUrl(url: string): string {
  const match = /\/avatar\/(\d+)\/(\d+)/.exec(url)
  return match
    ? `http://w3.huawei.com/w3lab/rest/yellowpage/face/${match[1]}/${match[2]}?from=WE&method=getStream`
    : url
}

const PROFILE_CACHE_TTL_MS = 10 * 60_000
const profileCache = new Map<string, { profile: MemberProfile; expiresAt: number }>()

export async function withMemberProfiles(
  route: WelinkRoute,
  members: TeamDirectoryMember[]
): Promise<TeamDirectoryMember[]> {
  const now = Date.now()
  const pending = new Set<string>()
  const missing = members
    .map((member) => member.member_id)
    .filter((account) => (profileCache.get(account.toLowerCase())?.expiresAt ?? 0) <= now)
  for (let index = 0; index < missing.length; index += CONTACT_DETAIL_BATCH) {
    const accounts = missing.slice(index, index + CONTACT_DETAIL_BATCH)
    try {
      const { stdout } = await runWelinkCliWithRetry(
        route,
        ['contact', 'detail', ...accounts],
        30_000
      )
      const { profiles, unmatched } = parseContactProfiles(stdout, accounts)
      for (const account of unmatched) {
        pending.add(account)
      }
      for (const [account, profile] of profiles) {
        profileCache.set(account, { profile, expiresAt: now + PROFILE_CACHE_TTL_MS })
      }
    } catch {
      // Names and avatars are display-only; membership must still load without them.
    }
  }
  // Limit additional lookups when many members are missing. Resolved names
  // stay cached so a subsequent read can make progress on the remaining IDs.
  const deadline = Date.now() + 10_000
  for (const account of pending) {
    if (Date.now() >= deadline) {
      break
    }
    const name = await searchMemberName(route, account)
    if (name) {
      profileCache.set(account, { profile: { name }, expiresAt: now + PROFILE_CACHE_TTL_MS })
    }
  }
  return members.map((member) => {
    const cached = profileCache.get(member.member_id.toLowerCase())
    return cached && cached.expiresAt > now ? { ...member, ...cached.profile } : member
  })
}

/** The signed-in WeLink user's account, display name and avatar; null when welink-cli is unusable. */
export async function resolveCurrentWelinkProfile(
  route: WelinkRoute
): Promise<{ memberId: string; name: string; avatar?: string } | null> {
  const memberId = await queryCurrentMemberId(route)
  if (!memberId) {
    return null
  }
  const [member] = await withMemberProfiles(route, [
    { member_id: memberId, identity_source: 'welink-cli' }
  ])
  return {
    memberId,
    name: member?.name ?? memberId,
    ...(member?.avatar ? { avatar: member.avatar } : {})
  }
}

function parseJsonPayload(stdout: string): unknown {
  try {
    return JSON.parse(stdout) as unknown
  } catch {
    const object = parseFirstJsonObject(stdout)
    if (object) {
      return object
    }
    const start = stdout.indexOf('[')
    const end = stdout.lastIndexOf(']')
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(stdout.slice(start, end + 1)) as unknown
      } catch {
        return null
      }
    }
    return null
  }
}

function findCurrentMemberId(value: unknown): string | null {
  if (!value || typeof value !== 'object') {
    return null
  }
  for (const [key, candidate] of Object.entries(value as Record<string, unknown>)) {
    if (
      ['uid', 'userId', 'user_id', 'memberAccount', 'account'].includes(key) &&
      typeof candidate === 'string' &&
      candidate.trim()
    ) {
      return candidate.trim()
    }
    const nested = findCurrentMemberId(candidate)
    if (nested) {
      return nested
    }
  }
  return null
}

// The signed-in WeLink identity is one value per machine and changes only when
// the user re-authenticates, yet it was re-queried on every directory read —
// one more command in the burst that OneBox throttles.
const AUTH_STATUS_TTL_MS = 10 * 60_000
let authStatusCache: { memberId: string; expiresAt: number; wslDistro?: string } | null = null
let authStatusEpoch = 0

export async function queryCurrentMemberId(route: WelinkRoute): Promise<string | null> {
  if (
    authStatusCache &&
    authStatusCache.wslDistro === route.wslDistro &&
    authStatusCache.expiresAt > Date.now()
  ) {
    return authStatusCache.memberId
  }
  const epochAtStart = authStatusEpoch
  try {
    const { stdout, stderr } = await runWelinkCliWithRetry(route, ['auth', 'status'], 30_000)
    const parsed = findCurrentMemberId(parseJsonPayload(stdout))
    let memberId = parsed
    if (!memberId) {
      const output = `${stdout}\n${stderr}`
      const match = output.match(/(?:UID|User\s*ID|账号|用户\s*ID)\s*[:：]\s*([A-Za-z0-9._-]+)/i)
      memberId = match?.[1] ?? null
    }
    // Only a resolved identity is cached: caching a failure would pin "current
    // member unknown" for ten minutes and break the switching membership check.
    if (memberId && epochAtStart === authStatusEpoch) {
      authStatusCache = {
        memberId,
        expiresAt: Date.now() + AUTH_STATUS_TTL_MS,
        wslDistro: route.wslDistro
      }
    }
    return memberId
  } catch {
    return null
  }
}

/** Drop the cached signed-in identity so an explicit bind/switch re-reads it. */
export function invalidateCurrentMemberCache(): void {
  authStatusEpoch += 1
  authStatusCache = null
}

const RECENT_GROUP_NAMES_TTL_MS = 5 * 60_000
const RECENT_CONVERSATION_QUERY_COUNT = '50'
let recentGroupNamesCache: {
  names: Map<string, string>
  expiresAt: number
  wslDistro?: string
} | null = null
let recentGroupNamesInFlight: {
  wslDistro?: string
  promise: Promise<Map<string, string>>
} | null = null

export async function queryRecentGroupNames(route: WelinkRoute): Promise<Map<string, string>> {
  const now = Date.now()
  if (
    recentGroupNamesCache &&
    recentGroupNamesCache.wslDistro === route.wslDistro &&
    recentGroupNamesCache.expiresAt > now
  ) {
    return recentGroupNamesCache.names
  }
  if (recentGroupNamesInFlight && recentGroupNamesInFlight.wslDistro === route.wslDistro) {
    return recentGroupNamesInFlight.promise
  }
  const promise = runWelinkCliWithRetry(
    route,
    ['im', 'query-recent-conversation', '--count', RECENT_CONVERSATION_QUERY_COUNT],
    30_000
  )
    .then(({ stdout }) => {
      const names = parseRecentConversationGroupNames(stdout)
      if (names.size > 0) {
        recentGroupNamesCache = {
          names,
          expiresAt: Date.now() + RECENT_GROUP_NAMES_TTL_MS,
          wslDistro: route.wslDistro
        }
      }
      return names
    })
    .catch(() => new Map<string, string>())
    .finally(() => {
      if (recentGroupNamesInFlight?.promise === promise) {
        recentGroupNamesInFlight = null
      }
    })
  recentGroupNamesInFlight = { wslDistro: route.wslDistro, promise }
  return promise
}
