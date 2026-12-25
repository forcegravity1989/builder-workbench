import {
  TEAM_DIRECTORY_MEMBER_NOT_MATCHED,
  type TeamDirectory
} from '../../../shared/team-directory'
import type { WelinkRoute } from '../reporting/welink-onebox-client'
import { readCachedTeamEntry, type PersistedTeamEntry } from './team-directory-cache'
import {
  invalidateCurrentMemberCache,
  queryCurrentMemberId,
  queryGroupMembers,
  resolveCurrentTeamMemberId,
  withMemberProfiles
} from './team-membership-client'

type Roster = Pick<PersistedTeamEntry, 'members' | 'membersSyncedAt'> & {
  currentMemberId: string
  accountId: string
}
type Request = {
  route: WelinkRoute
  userDataPath?: string
  groupId: string
  memberSessionId?: string
  fresh?: boolean
}

// One promise per selected group. A failed OneBox read must not discard a successful roster.
const selections = new Map<string, { session?: string; account: string; result: Promise<Roster> }>()

export function resetMemberSessionsForTests(): void {
  selections.clear()
}

export async function currentAccount(route: WelinkRoute): Promise<string> {
  invalidateCurrentMemberCache()
  const account = await queryCurrentMemberId(route)
  if (!account) {
    throw new Error('暂时无法确认 WeLink 登录身份，请重试。')
  }
  return account
}

export function checkedRoster(entry: PersistedTeamEntry | null, account: string): Roster {
  if (
    !entry?.currentMemberId ||
    (entry.accountId ?? entry.currentMemberId) !== account ||
    !entry.members.some((member) => member.member_id === entry.currentMemberId)
  ) {
    throw new Error('请重新打开团队设置，选择对应的群确认成员身份。')
  }
  return {
    members: entry.members,
    membersSyncedAt: entry.membersSyncedAt,
    currentMemberId: entry.currentMemberId,
    accountId: account
  }
}

async function loadRoster(args: Request, accountId: string, signal: AbortSignal): Promise<Roster> {
  const rows = await queryGroupMembers(args.route, args.groupId, { signal })
  const currentMemberId = await resolveCurrentTeamMemberId(args.route, rows, accountId, { signal })
  if (!currentMemberId || !rows.some((row) => row.member_id === currentMemberId)) {
    throw new Error(TEAM_DIRECTORY_MEMBER_NOT_MATCHED)
  }
  const members = await withMemberProfiles(args.route, rows, {
    userDataPath: args.userDataPath,
    signal
  })
  return { members, currentMemberId, accountId, membersSyncedAt: Date.now() }
}

export function selectRoster(args: Request, account: string, signal: AbortSignal): Promise<Roster> {
  const key = JSON.stringify([args.userDataPath, args.route.wslDistro, args.groupId])
  const previous = selections.get(key)
  if (
    args.memberSessionId &&
    previous?.session === args.memberSessionId &&
    previous.account === account
  ) {
    return previous.result
  }
  const result = loadRoster(args, account, signal)
  selections.set(key, { session: args.memberSessionId, account, result })
  void result.catch(() => {
    if (selections.get(key)?.result === result) {
      selections.delete(key)
    }
  })
  return result
}

// Preserve hosts added remotely since the dialog opened, even when they aren't visible yet.
export async function prepareRosterWrite(args: {
  route: WelinkRoute
  directory: TeamDirectory
  userDataPath?: string
  baseFileId?: string | null
}) {
  const existing = await readCachedTeamEntry(
    args.userDataPath,
    args.directory.team_group_id,
    args.directory.team_space_id
  )
  const roster = checkedRoster(existing, await currentAccount(args.route))
  if (
    !existing ||
    !Array.isArray(existing.remoteHosts) ||
    (args.baseFileId !== undefined && args.baseFileId !== existing.fileId)
  ) {
    throw new Error('请重新打开团队设置，核对最新目录后再保存。')
  }
  const ids = new Set(roster.members.map((member) => member.member_id))
  const remoteHosts = [
    ...args.directory.hosts.filter((host) => ids.has(host.member_id)),
    ...existing.remoteHosts.filter((host) => !ids.has(host.member_id))
  ]
  return { existing, remoteHosts }
}
