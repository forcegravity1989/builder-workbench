import { TEAM_DIRECTORY_MEMBER_NOT_MATCHED } from '../../../shared/team-directory'
import type {
  TeamDirectoryMember,
  TeamDirectory,
  TeamHostGroup
} from '../../../shared/team-directory'
import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'
import { sameHostKeyB64 } from '../../../shared/remote-runtime/host-catalog/runtime-environment-host-key-match'

export function readTeamHostEnvironmentIds(
  members: readonly TeamDirectoryMember[],
  environments: readonly { id: string; endpoints: readonly { publicKeyB64: string }[] }[]
): Record<string, string[]> {
  const ids = new Map<string, string[]>()
  for (const member of members) {
    const offer = member.orca_endpoint && parsePairingCode(member.orca_endpoint)
    if (!offer) {
      continue
    }
    const matches = environments.filter(({ endpoints }) =>
      endpoints.some(({ publicKeyB64 }) => sameHostKeyB64(publicKeyB64, offer.publicKeyB64))
    )
    if (matches.length === 1) {
      ids.set(member.member_id, [...new Set([...(ids.get(member.member_id) ?? []), matches[0].id])])
    }
  }
  return Object.fromEntries(ids)
}

type DirectoryRead = { directory: TeamDirectory; currentMemberId: string | null }

export function requireTeamMembership({ directory, currentMemberId }: DirectoryRead): void {
  if (!currentMemberId) {
    throw new Error('暂时无法确认 WeLink 登录身份，请重试。')
  }
  if (!directory.hosts.some((host) => host.member_id === currentMemberId)) {
    throw new Error(TEAM_DIRECTORY_MEMBER_NOT_MATCHED)
  }
}

/** Map every publishing group to saved devices without sending pairing links to the menu. */
export function teamHostGroup(
  team: Pick<TeamHostGroup, 'spaceId' | 'groupId'>,
  result: PromiseSettledResult<DirectoryRead>,
  environments: Parameters<typeof readTeamHostEnvironmentIds>[1]
): TeamHostGroup {
  if (result.status === 'rejected') {
    const revoked =
      result.reason instanceof Error &&
      result.reason.message.includes(TEAM_DIRECTORY_MEMBER_NOT_MATCHED)
    return { ...team, failed: true, revoked, members: [] }
  }
  const { directory, currentMemberId } = result.value
  const others = directory.hosts.filter(
    (host) => host.member_id.toLowerCase() !== currentMemberId?.toLowerCase()
  )
  const ids = readTeamHostEnvironmentIds(others, environments)
  return {
    ...team,
    members: others.map((host) => ({
      memberId: host.member_id,
      name: host.name,
      registered: Boolean(host.orca_endpoint),
      environmentIds: Object.hasOwn(ids, host.member_id) ? ids[host.member_id] : []
    }))
  }
}
