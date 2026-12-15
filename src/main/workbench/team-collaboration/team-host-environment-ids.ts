import type { TeamDirectoryMember } from '../../../shared/team-directory'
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
