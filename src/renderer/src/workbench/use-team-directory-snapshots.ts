import { useEffect, useRef, useState } from 'react'
import {
  TEAM_DIRECTORY_MEMBER_NOT_MATCHED,
  type TeamDirectory
} from '../../../shared/team-directory'
import { rememberedTeamBindings, useTeamDirectoryRevision, type TeamBinding } from './team-hosts'

export type TeamDirectorySnapshot = {
  binding: TeamBinding
  directory?: TeamDirectory
  currentMemberId?: string | null
  environmentIdsByMember?: Record<string, string[]>
  failed: boolean
}

export function useTeamDirectorySnapshots(
  settingsOpen: boolean,
  refreshRevision = 0
): TeamDirectorySnapshot[] {
  const [snapshots, setSnapshots] = useState<TeamDirectorySnapshot[]>([])
  const directoryRevision = useTeamDirectoryRevision()
  const readRevision = useRef(0)
  useEffect(() => {
    if (settingsOpen) {
      return
    }
    let cancelled = false
    const refresh = refreshRevision !== readRevision.current
    readRevision.current = refreshRevision
    const bindings = rememberedTeamBindings()
    void Promise.all(
      bindings.map(async (binding) => {
        try {
          const { directory, currentMemberId, environmentIdsByMember } =
            await window.api.teamCollaboration.readDirectory({
              groupId: binding.groupId,
              spaceId: binding.spaceId,
              preview: true,
              refresh
            })
          return { binding, directory, currentMemberId, environmentIdsByMember, failed: false }
        } catch (error) {
          return {
            binding,
            failed: true,
            retainSnapshot: !(
              error instanceof Error && error.message.includes(TEAM_DIRECTORY_MEMBER_NOT_MATCHED)
            )
          }
        }
      })
    ).then((results) => {
      if (cancelled) {
        return
      }
      setSnapshots((previous) =>
        results.map((result) => {
          const cached = previous.find(
            ({ binding }) =>
              binding.groupId === result.binding.groupId &&
              binding.spaceId === result.binding.spaceId
          )
          return result.retainSnapshot && cached ? { ...cached, ...result } : result
        })
      )
    })
    return () => {
      cancelled = true
    }
  }, [settingsOpen, refreshRevision, directoryRevision])
  return snapshots
}
