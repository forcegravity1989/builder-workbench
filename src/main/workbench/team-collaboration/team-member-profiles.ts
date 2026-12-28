import {
  parseFirstJsonObject,
  runWelinkCliWithRetry,
  type WelinkRoute
} from '../reporting/welink-onebox-client'
import type { TeamDirectoryMember } from '../../../shared/team-directory'
import {
  MEMBERS_CACHE_TTL_MS,
  readCachedMemberProfiles,
  writeCachedMemberProfiles
} from './team-directory-cache'

const CONTACT_DETAIL_BATCH = 30
const PROFILE_CACHE_TTL_MS = MEMBERS_CACHE_TTL_MS
// Person search can throttle before the shared CLI budget is exhausted.
const SEARCH_GAP_MS = 3000

type MemberProfile = { name?: string; avatar?: string }

type CachedProfile = {
  profile: MemberProfile
  expiresAt: number
  searchRoute?: WelinkRoute
  lookup?: Promise<string | undefined>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function parseWelinkJsonPayload(stdout: string): unknown {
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

export function parseWelinkContacts(stdout: string): {
  users: Record<string, unknown>[]
  code: unknown
} {
  const result = parseWelinkJsonPayload(stdout)
  if (!isRecord(result) || !Array.isArray(result.users)) {
    return { users: [], code: undefined }
  }
  return { users: result.users.filter(isRecord), code: result.code }
}

// The wecontact avatar URL only redirects to the w3 face service, and the renderer's image loader
// does not follow that redirect, so point at the final service directly.
function toDirectAvatarUrl(url: string): string {
  const match = /\/avatar\/(\d+)\/(\d+)/.exec(url)
  return match
    ? `http://w3.huawei.com/w3lab/rest/yellowpage/face/${match[1]}/${match[2]}?from=WE&method=getStream`
    : url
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
    const payload = parseWelinkJsonPayload(stdout)
    const result = isRecord(payload) && payload.search_cli_person
    if (!isRecord(result) || result.code !== '200' || !Array.isArray(result.data)) {
      return undefined
    }
    const matches = result.data
      .filter(isRecord)
      .filter(
        (user) => typeof user.w3account === 'string' && user.w3account.toLowerCase() === account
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
  const { users, code } = parseWelinkContacts(stdout)
  // Partial batches succeed, while a batch with no known IDs returns 47111.
  const canSearch = code === '47111' || (code === '0' && users.length > 0)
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

const profileCache = new Map<string, CachedProfile>()
const inFlightNameLookups = new Map<string, Promise<string | undefined>>()
let lastProfileLookupContext: { route: WelinkRoute; userDataPath?: string } | null = null
let nextSearchAt = 0
let searchQueue = Promise.resolve()

export function rememberProfileLookupContext(route: WelinkRoute, userDataPath?: string): void {
  lastProfileLookupContext = {
    route,
    userDataPath: userDataPath ?? lastProfileLookupContext?.userDataPath
  }
}

async function hydrateMemoryProfilesFromDisk(
  userDataPath: string | undefined,
  now: number
): Promise<void> {
  if (!userDataPath) {
    return
  }
  const persisted = await readCachedMemberProfiles(userDataPath)
  for (const [account, entry] of Object.entries(persisted)) {
    const expiresAt = entry.syncedAt + PROFILE_CACHE_TTL_MS
    if (expiresAt > now && (profileCache.get(account)?.expiresAt ?? 0) <= now) {
      profileCache.set(account, {
        profile: {
          ...(entry.name ? { name: entry.name } : {}),
          ...(entry.avatar ? { avatar: entry.avatar } : {})
        },
        expiresAt
      })
    }
  }
}

type ContactLookupOutcome = { profile?: MemberProfile; canSearch: boolean; failed?: boolean }
const pendingContactBatches = new Map<
  string,
  {
    route: WelinkRoute
    userDataPath?: string
    items: Map<string, ((outcome: ContactLookupOutcome) => void)[]>
  }
>()

function enqueueContactDetailLookup(
  route: WelinkRoute,
  userDataPath: string | undefined,
  account: string
): Promise<ContactLookupOutcome> {
  const key = route.wslDistro ?? ''
  let batch = pendingContactBatches.get(key)
  if (!batch) {
    batch = { route, userDataPath, items: new Map() }
    pendingContactBatches.set(key, batch)
    queueMicrotask(() => {
      const current = pendingContactBatches.get(key)
      if (!current) {
        return
      }
      pendingContactBatches.delete(key)
      void flushContactDetailBatch(current)
    })
  } else if (!batch.userDataPath && userDataPath) {
    batch.userDataPath = userDataPath
  }
  return new Promise((resolve) => {
    const list = batch.items.get(account)
    if (list) {
      list.push(resolve)
    } else {
      batch.items.set(account, [resolve])
    }
  })
}

async function flushContactDetailBatch(batch: {
  route: WelinkRoute
  userDataPath?: string
  items: Map<string, ((outcome: ContactLookupOutcome) => void)[]>
}): Promise<void> {
  const allAccounts = [...batch.items.keys()]
  for (let index = 0; index < allAccounts.length; index += CONTACT_DETAIL_BATCH) {
    const accounts = allAccounts.slice(index, index + CONTACT_DETAIL_BATCH)
    try {
      const { stdout } = await runWelinkCliWithRetry(
        batch.route,
        ['contact', 'detail', ...accounts],
        30_000
      )
      const now = Date.now()
      const { profiles, unmatched } = parseContactProfiles(stdout, accounts)
      for (const [account, profile] of profiles) {
        profileCache.set(account, { profile, expiresAt: now + PROFILE_CACHE_TTL_MS })
      }
      if (batch.userDataPath && profiles.size > 0) {
        void writeCachedMemberProfiles(batch.userDataPath, profiles, now)
      }
      for (const account of accounts) {
        const outcome: ContactLookupOutcome = {
          profile: profiles.get(account),
          canSearch: unmatched.includes(account)
        }
        for (const resolve of batch.items.get(account) ?? []) {
          resolve(outcome)
        }
      }
    } catch {
      for (const account of accounts) {
        for (const resolve of batch.items.get(account) ?? []) {
          resolve({ canSearch: false, failed: true })
        }
      }
    }
  }
}

function enqueuePersonSearch(
  route: WelinkRoute,
  userDataPath: string | undefined,
  account: string,
  expectedEntry?: CachedProfile
): Promise<string | undefined> {
  const lookup = searchQueue.then(async () => {
    const wait = nextSearchAt - Date.now()
    if (wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
    if (
      expectedEntry &&
      (profileCache.get(account) !== expectedEntry || expectedEntry.expiresAt <= Date.now())
    ) {
      return undefined
    }
    const name = await searchMemberName(route, account)
    const finishedAt = Date.now()
    nextSearchAt = finishedAt + SEARCH_GAP_MS
    if (!expectedEntry || profileCache.get(account) === expectedEntry) {
      profileCache.set(account, {
        profile: name ? { name } : {},
        expiresAt: finishedAt + (name ? PROFILE_CACHE_TTL_MS : 60_000)
      })
      if (name && userDataPath) {
        void writeCachedMemberProfiles(userDataPath, new Map([[account, { name }]]), finishedAt)
      }
    }
    return name
  })
  searchQueue = lookup.then(() => undefined)
  return lookup
}

export async function resolveMemberName(
  memberId: string,
  options?: {
    route?: WelinkRoute
    resolveRoute?: () => Promise<WelinkRoute>
    userDataPath?: string
  }
): Promise<string | undefined> {
  const account = memberId.toLowerCase()
  const running = inFlightNameLookups.get(account)
  if (running) {
    return running
  }
  const userDataPath = options?.userDataPath ?? lastProfileLookupContext?.userDataPath
  const entry = profileCache.get(account)
  if (entry && entry.expiresAt > Date.now()) {
    if (!entry.searchRoute || entry.lookup) {
      return entry.lookup ?? entry.profile.name
    }
    entry.lookup = enqueuePersonSearch(entry.searchRoute, userDataPath, account, entry)
    return entry.lookup
  }
  const lookup = (async (): Promise<string | undefined> => {
    await hydrateMemoryProfilesFromDisk(userDataPath, Date.now())
    const hydrated = profileCache.get(account)
    if (hydrated && hydrated.expiresAt > Date.now() && hydrated.profile.name) {
      return hydrated.profile.name
    }
    const route =
      options?.route ??
      (options?.resolveRoute
        ? await options.resolveRoute().catch(() => undefined)
        : lastProfileLookupContext?.route)
    if (!route) {
      return undefined
    }
    const outcome = await enqueueContactDetailLookup(route, userDataPath, account)
    if (outcome.failed) {
      return undefined
    }
    if (outcome.profile?.name) {
      return outcome.profile.name
    }
    if (outcome.canSearch) {
      return enqueuePersonSearch(route, userDataPath, account)
    }
    profileCache.set(account, {
      profile: outcome.profile ?? {},
      expiresAt: Date.now() + 60_000
    })
    return undefined
  })()
  inFlightNameLookups.set(account, lookup)
  const clear = (): void => {
    if (inFlightNameLookups.get(account) === lookup) {
      inFlightNameLookups.delete(account)
    }
  }
  void lookup.then(clear, clear)
  return lookup
}

export async function withMemberProfiles(
  route: WelinkRoute,
  members: TeamDirectoryMember[],
  options?: {
    userDataPath?: string
    signal?: AbortSignal
    forceRefresh?: boolean
    cachedOnly?: boolean
  }
): Promise<TeamDirectoryMember[]> {
  rememberProfileLookupContext(route, options?.userDataPath)
  if (!options?.cachedOnly && !options?.forceRefresh) {
    const pending = members
      .map((member) => inFlightNameLookups.get(member.member_id.toLowerCase()))
      .filter((item): item is Promise<string | undefined> => Boolean(item))
    if (pending.length > 0) {
      await Promise.all(pending)
    }
  }
  const now = Date.now()
  if (!options?.forceRefresh) {
    await hydrateMemoryProfilesFromDisk(options?.userDataPath, now)
  }
  const missing = options?.cachedOnly
    ? []
    : members
        .map((member) => member.member_id)
        .filter(
          (account) =>
            options?.forceRefresh ||
            (profileCache.get(account.toLowerCase())?.expiresAt ?? 0) <= now
        )
  const newlyResolved = new Map<string, MemberProfile>()
  for (let index = 0; index < missing.length; index += CONTACT_DETAIL_BATCH) {
    if (options?.signal?.aborted) {
      break
    }
    const accounts = missing.slice(index, index + CONTACT_DETAIL_BATCH)
    try {
      const { stdout } = await runWelinkCliWithRetry(
        route,
        ['contact', 'detail', ...accounts],
        30_000,
        { signal: options?.signal }
      )
      const { profiles, unmatched } = parseContactProfiles(stdout, accounts)
      for (const account of unmatched) {
        if ((profileCache.get(account)?.expiresAt ?? 0) > Date.now()) {
          continue
        }
        profileCache.set(account, {
          profile: {},
          searchRoute: route,
          expiresAt: now + PROFILE_CACHE_TTL_MS
        })
      }
      for (const [account, profile] of profiles) {
        profileCache.set(account, { profile, expiresAt: now + PROFILE_CACHE_TTL_MS })
        newlyResolved.set(account, profile)
      }
    } catch {
      // Names and avatars are display-only; membership must still load without them.
    }
  }
  if (options?.userDataPath && newlyResolved.size > 0) {
    void writeCachedMemberProfiles(options.userDataPath, newlyResolved, now)
  }
  return members.map((member) => {
    const cached = profileCache.get(member.member_id.toLowerCase())
    return cached && cached.expiresAt > now ? { ...member, ...cached.profile } : member
  })
}

export function _resetTeamMemberProfilesForTests(): void {
  profileCache.clear()
  inFlightNameLookups.clear()
  pendingContactBatches.clear()
  lastProfileLookupContext = null
  nextSearchAt = 0
  searchQueue = Promise.resolve()
}
