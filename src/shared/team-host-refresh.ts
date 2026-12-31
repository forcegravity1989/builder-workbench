import { sameHostKeyB64 } from './remote-runtime/host-catalog/runtime-environment-host-key-match'
import type { TeamDirectoryMember } from './team-directory'
import { resolveTeamCollaborationError } from './team-collaboration-error'

export function formatTeamHostDirectoryFailure(error: unknown): string {
  const { kind, reason } = resolveTeamCollaborationError(error)
  return (
    reason ??
    (kind === 'network'
      ? '无法连接 WeLink，请检查内网连接后重试。'
      : '无法读取团队目录，请稍后重试。')
  )
}

export type TeamSavedHost = {
  id: string
  name: string
  /** Saved earlier by team sync, not typed in by hand. */
  managed: boolean
  canRefreshAddress?: boolean
  memberId: string | null
  endpoint?: string
  deviceToken?: string
  publicKeys: readonly string[]
  accessMode?: 'full' | 'team-read'
}

export type TeamPublishedLink = {
  endpoint: string
  deviceToken: string
  publicKeyB64: string
  teamBinding?: { teamGroupId: string; memberId: string }
  accessMode?: 'full' | 'team-read'
}

export type TeamHostRefreshPlan = {
  action: 'add' | 'update' | 'address' | 'skip' | 'conflict'
  environmentId: string | null
  /** Previous team copies of this member whose address must not stay beside the new one. */
  removeEnvironmentIds: string[]
  memberId: string
}

function sameMember(memberId: string | null | undefined, host: TeamDirectoryMember): boolean {
  return memberId?.toLowerCase() === host.member_id.toLowerCase()
}

function keyMatches(host: TeamSavedHost, offer: TeamPublishedLink): boolean {
  return host.publicKeys.some((key) => sameHostKeyB64(key, offer.publicKeyB64))
}

// Resolve ownership across all directories before matching saved credentials.
export function groupTeamHostOffers<
  T extends { host: TeamDirectoryMember; offer: TeamPublishedLink }
>(offers: readonly T[]) {
  const groups: T[][] = []
  for (const candidate of offers) {
    const group = groups.find(
      ([first]) => first && sameHostKeyB64(first.offer.publicKeyB64, candidate.offer.publicKeyB64)
    )
    if (group) {
      group.push(candidate)
    } else {
      groups.push([candidate])
    }
  }
  const conflicts: TeamDirectoryMember[] = []
  const unambiguous = groups.filter((group) => {
    const first = group[0]
    if (first && group.some(({ host }) => !sameMember(host.member_id, first.host))) {
      conflicts.push(first.host)
      return false
    }
    return true
  })
  return { groups: unambiguous, conflicts }
}

// Directory order changes when the primary group changes. A credential already
// in use breaks ties only within its own host, never by its permission level.
export function selectTeamHostOffer<T extends { offer: TeamPublishedLink }>(
  candidates: readonly T[],
  saved: readonly TeamSavedHost[],
  incomplete: boolean
): T | 'skip' | 'conflict' {
  const first = candidates[0]
  if (!first) {
    return 'skip'
  }
  const current = saved.find((row) => keyMatches(row, first.offer))
  if (current && incomplete) {
    return 'skip'
  }
  const team = candidates.filter(({ offer }) => offer.accessMode === 'team-read')
  if (!team.length && current?.accessMode === 'team-read') {
    return 'skip'
  }
  // Only a bound link can identify visitors for per-member grants.
  const bound = team.filter(({ offer }) => offer.teamBinding)
  const eligible = bound.length ? bound : team.length ? team : candidates
  const matching = eligible.filter(({ offer }) => offer.deviceToken === current?.deviceToken)
  const choices = matching.length ? matching : eligible
  const selected = choices.find(({ offer }) => offer.endpoint === current?.endpoint) ?? choices[0]
  if (
    !selected ||
    choices.some(
      ({ offer }) =>
        offer.deviceToken !== selected.offer.deviceToken ||
        (selected.offer.endpoint !== current?.endpoint &&
          offer.endpoint !== selected.offer.endpoint)
    )
  ) {
    return 'conflict'
  }
  return selected
}

function linkAlreadyCurrent(saved: TeamSavedHost, offer: TeamPublishedLink): boolean {
  const needsTeamAccess = saved.accessMode === undefined && offer.accessMode === 'team-read'
  return (
    keyMatches(saved, offer) &&
    saved.deviceToken === offer.deviceToken &&
    saved.endpoint === offer.endpoint &&
    !needsTeamAccess
  )
}

export function teamHostName(name: string, id: string, attempt: number): string {
  return attempt === 0 ? name : `${name} (${id}${attempt === 1 ? '' : `, ${attempt}`})`
}

function isPlaceholder(name: string, memberId: string): boolean {
  const id = memberId.toLowerCase()
  const attempt = Number(name.match(/, ([1-9]\d*)\)$/)?.[1] ?? 1)
  return name.toLowerCase() === id || name.toLowerCase() === teamHostName(id, id, attempt)
}

export function teamHostLabels(
  environments: readonly { id: string; name: string }[],
  members: readonly { environmentId: string; memberId: string }[],
  names: ReadonlyMap<string, string>
): Map<string, string> {
  const saved = new Map(environments.map((env) => [env.id, env.name]))
  const taken = new Set(environments.map((env) => env.name.toLowerCase()))
  const result = new Map<string, string>()
  for (const { environmentId, memberId } of members) {
    const name = names.get(memberId.toLowerCase())
    if (!name || !isPlaceholder(saved.get(environmentId) ?? '', memberId)) {
      continue
    }
    let candidate = name
    for (let attempt = 1; taken.has(candidate.toLowerCase()); attempt++) {
      candidate = teamHostName(name, memberId, attempt)
    }
    result.set(environmentId, candidate)
    taken.add(candidate.toLowerCase())
  }
  return result
}

/** Display names follow ownership even when a full-access pairing is left untouched. */
export function teamHostLabelTarget(
  host: TeamDirectoryMember,
  offer: TeamPublishedLink,
  saved: readonly TeamSavedHost[],
  uniqueOwner: boolean,
  environmentId: string | null,
  action: TeamHostRefreshPlan['action']
): string | null {
  if (!uniqueOwner || action === 'conflict') {
    return null
  }
  if (action === 'add') {
    return sameMember(host.name ?? host.member_id, host) ? environmentId : null
  }
  const target = saved.find((entry) =>
    environmentId ? entry.id === environmentId : keyMatches(entry, offer)
  )
  return target?.managed &&
    sameMember(target.memberId, host) &&
    isPlaceholder(target.name, host.member_id)
    ? target.id
    : null
}

export function planTeamHostRefresh(
  host: TeamDirectoryMember,
  offer: TeamPublishedLink,
  environments: readonly TeamSavedHost[],
  hostKeyUniqueInDirectory = false,
  preserveOtherHosts = false
): TeamHostRefreshPlan {
  const keyOwners = environments.filter((environment) => keyMatches(environment, offer))
  const byPairing = keyOwners.find(
    (environment) =>
      environment.deviceToken === offer.deviceToken &&
      (environment.memberId === null
        ? environment.managed || environment.accessMode === 'team-read'
        : sameMember(environment.memberId, host))
  )
  const memberMatches = environments.filter(
    (environment) =>
      environment.managed &&
      environment.accessMode !== 'full' &&
      sameMember(environment.memberId, host)
  )
  const legacyName = `${host.name ?? host.member_id}（${host.member_id}）`
  const legacy = environments.filter(
    (environment) =>
      environment.managed &&
      environment.accessMode !== 'full' &&
      environment.memberId === null &&
      environment.name === legacyName
  )
  const legacyKey = hostKeyUniqueInDirectory
    ? environments.filter(
        (environment) =>
          environment.managed &&
          environment.memberId === null &&
          environment.name === (host.name ?? host.member_id) &&
          keyMatches(environment, offer)
      )
    : []
  const memberId = host.member_id
  const keyOwner = keyOwners[0]
  // Personal pairings can share an address without sharing credentials or ownership.
  if (
    keyOwners.length === 1 &&
    keyOwner?.canRefreshAddress &&
    !keyOwner.managed &&
    keyOwner.memberId === null &&
    keyOwner.accessMode === undefined &&
    keyOwner.publicKeys.length === 1 &&
    keyOwner.endpoint &&
    !(keyOwner.endpoint.startsWith('wss:') && !offer.endpoint.startsWith('wss:')) &&
    (preserveOtherHosts || (memberMatches.length === 0 && legacy.length === 0)) &&
    hostKeyUniqueInDirectory &&
    offer.accessMode === 'team-read' &&
    keyOwner.name === (host.name ?? host.member_id)
  ) {
    return keyOwner.endpoint === offer.endpoint
      ? { action: 'skip', environmentId: null, removeEnvironmentIds: [], memberId }
      : { action: 'address', environmentId: keyOwner.id, removeEnvironmentIds: [], memberId }
  }
  if (
    keyOwners.length === 1 &&
    keyOwner?.accessMode === 'full' &&
    (preserveOtherHosts || keyOwner.managed)
  ) {
    return { action: 'skip', environmentId: null, removeEnvironmentIds: [], memberId }
  }
  if (
    keyOwners.length > 1 ||
    (keyOwner &&
      keyOwner !== byPairing &&
      !memberMatches.includes(keyOwner) &&
      !legacy.includes(keyOwner) &&
      !(legacyKey.length === 1 && legacyKey[0] === keyOwner))
  ) {
    return { action: 'conflict', environmentId: null, removeEnvironmentIds: [], memberId }
  }
  const target = keyOwner ?? (preserveOtherHosts ? undefined : (memberMatches[0] ?? legacy[0]))
  const removeEnvironmentIds = preserveOtherHosts
    ? []
    : [
        ...memberMatches.filter((environment) => environment.id !== target?.id),
        ...legacy.filter((environment) => environment.id !== target?.id)
      ].map((environment) => environment.id)
  if (!target) {
    return { action: 'add', environmentId: null, removeEnvironmentIds, memberId }
  }
  if (linkAlreadyCurrent(target, offer)) {
    return { action: 'skip', environmentId: target.id, removeEnvironmentIds, memberId }
  }
  return { action: 'update', environmentId: target.id, removeEnvironmentIds, memberId }
}
