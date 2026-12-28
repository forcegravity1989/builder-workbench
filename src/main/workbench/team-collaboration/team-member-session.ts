import { withSpan } from '../../observability/tracer'
import { TEAM_DIRECTORY_MEMBER_NOT_MATCHED } from '../../../shared/team-directory'
import type { WelinkRoute } from '../reporting/welink-onebox-client'
import type { PersistedTeamEntry } from './team-directory-cache'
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
const REOPEN_WINDOW_MS = 60_000
type Selection = {
  session?: string
  account: string
  distro: WelinkRoute['wslDistro']
  reusableUntil: number
  result: Promise<Roster>
}
const selections = new Map<string, Selection>()

export function resetMemberSessionsForTests(): void {
  selections.clear()
}

export async function currentAccount(route: WelinkRoute): Promise<string> {
  invalidateCurrentMemberCache()
  const account = await withSpan('workbench.team.lookupIdentity', () => queryCurrentMemberId(route))
  // A switch detected during a save must also invalidate the previous account's selections.
  for (const [key, selection] of selections) {
    if (selection.distro === route.wslDistro && selection.account !== account) {
      selections.delete(key)
    }
  }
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

async function loadRoster(
  args: Request,
  accountId: string,
  signal: AbortSignal,
  cachedProfilesOnly = false
): Promise<Roster> {
  const rows = await queryGroupMembers(args.route, args.groupId, { signal })
  const currentMemberId = await withSpan('workbench.team.matchIdentity', () =>
    resolveCurrentTeamMemberId(args.route, rows, accountId, { signal })
  )
  if (!currentMemberId || !rows.some((row) => row.member_id === currentMemberId)) {
    throw new Error(TEAM_DIRECTORY_MEMBER_NOT_MATCHED)
  }
  const members = await withMemberProfiles(args.route, rows, {
    userDataPath: args.userDataPath,
    cachedOnly: cachedProfilesOnly,
    signal
  })
  return { members, currentMemberId, accountId, membersSyncedAt: Date.now() }
}

function selectionKey(args: Request): string {
  return JSON.stringify([args.userDataPath, args.route.wslDistro, args.groupId])
}

export function refreshHostRoster(
  args: Request,
  account: string,
  signal: AbortSignal
): Promise<Roster> {
  // An explicit refresh supersedes the settings session's roster, not just its OneBox snapshot.
  selections.delete(selectionKey(args))
  return loadRoster(args, account, signal, true)
}

export function selectRoster(args: Request, account: string, signal: AbortSignal): Promise<Roster> {
  const key = selectionKey(args)
  const previous = selections.get(key)
  if (
    args.memberSessionId &&
    previous?.session &&
    previous.account === account &&
    (previous.session === args.memberSessionId ||
      (!args.fresh && Date.now() < previous.reusableUntil))
  ) {
    previous.session = args.memberSessionId
    return previous.result
  }
  const result = loadRoster(args, account, signal)
  const selection: Selection = {
    session: args.memberSessionId,
    account,
    distro: args.route.wslDistro,
    reusableUntil: 0,
    result
  }
  selections.set(key, selection)
  void result.then(
    (roster) => {
      selection.reusableUntil = roster.membersSyncedAt + REOPEN_WINDOW_MS
    },
    () => {
      if (selections.get(key) === selection) {
        selections.delete(key)
      }
    }
  )
  return result
}
