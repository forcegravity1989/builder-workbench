// Why: resolving *who is in the WeLink group* and *who the signed-in member is*
// is a separate job from reading and writing the team.json document, and it is
// the part that used to be re-queried on every single directory read. Keeping it
// here puts each cache next to the command that fills it.
//
// Commands used: `im query-group-member`, `contact detail`, `search person`, `auth status`.
import {
  runWelinkCli,
  runWelinkCliWithRetry,
  type WelinkRoute
} from '../reporting/welink-onebox-client'
import type { TeamDirectoryMember } from '../../../shared/team-directory'
import { parseRecentConversationGroupNames } from '../../../shared/team-name'
import { hasResolvedMemberName } from './team-directory-parse'
import {
  _resetTeamMemberProfilesForTests,
  parseWelinkContacts,
  parseWelinkJsonPayload,
  rememberProfileLookupContext,
  resolveMemberName,
  withMemberProfiles
} from './team-member-profiles'
import { withSpan } from '../../observability/tracer'
import { readLocalWelinkCredentials } from './welink-credentials-reader'

export { resolveMemberName, withMemberProfiles }

export function startTeamMembershipRead(
  route: WelinkRoute,
  groupId: string,
  options: {
    cachedRoster?: TeamDirectoryMember[]
    userDataPath?: string
    forceProfiles?: boolean
    cachedProfilesOnly?: boolean
    signal?: AbortSignal
  }
) {
  const { signal } = options
  rememberProfileLookupContext(route, options.userDataPath)
  const identity = withSpan('workbench.team.lookupIdentity', () => queryCurrentMemberId(route))
  const roster = options.cachedRoster
    ? Promise.resolve(options.cachedRoster)
    : queryGroupMembers(route, groupId, { signal })
  const needsProfiles =
    !options.cachedRoster ||
    (!options.cachedProfilesOnly &&
      options.cachedRoster.some((member) => !hasResolvedMemberName(member)))
  const members = needsProfiles
    ? roster.then((rows) =>
        withMemberProfiles(route, rows, {
          userDataPath: options.userDataPath,
          signal,
          forceRefresh: options.forceProfiles,
          cachedOnly: options.cachedProfilesOnly
        })
      )
    : roster
  const currentMemberId = Promise.all([roster, identity]).then(([rows, memberId]) =>
    withSpan('workbench.team.matchIdentity', () =>
      resolveCurrentTeamMemberId(route, rows, memberId, { signal })
    )
  )
  return { members, currentMemberId }
}

export async function queryGroupMembers(
  route: WelinkRoute,
  groupId: string,
  options?: { signal?: AbortSignal }
): Promise<TeamDirectoryMember[]> {
  const { stdout } = await runWelinkCliWithRetry(
    route,
    ['im', 'query-group-member', '--group-id', groupId],
    30_000,
    { signal: options?.signal }
  )
  const parsed = parseWelinkJsonPayload(stdout)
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

export async function resolveCurrentTeamMemberId(
  route: WelinkRoute,
  members: readonly TeamDirectoryMember[],
  memberId: string | null,
  options?: { signal?: AbortSignal }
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
    const { stdout } = await runWelinkCliWithRetry(route, ['contact', 'detail', memberId], 30_000, {
      signal: options?.signal
    })
    const contacts = parseWelinkContacts(stdout).users.filter(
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
  if (!route.wslDistro) {
    const localCreds = await readLocalWelinkCredentials()
    if (localCreds?.memberId) {
      if (epochAtStart === authStatusEpoch) {
        authStatusCache = {
          memberId: localCreds.memberId,
          expiresAt: Date.now() + AUTH_STATUS_TTL_MS,
          wslDistro: route.wslDistro
        }
      }
      return localCreds.memberId
    }
  }
  try {
    // Fallback `auth status` reads local credentials without touching the WeLink gateway,
    // so run it unpaced to avoid consuming a gateway rate-limit slot.
    const { stdout, stderr } = await runWelinkCli(route, ['auth', 'status'], 15_000)
    const parsed = findCurrentMemberId(parseWelinkJsonPayload(stdout))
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

export function _resetTeamMembershipClientForTests(): void {
  invalidateCurrentMemberCache()
  _resetTeamMemberProfilesForTests()
  recentGroupNamesCache = null
  recentGroupNamesInFlight = null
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
