import { useEffect, useRef, useState } from 'react'
import {
  TEAM_DIRECTORY_MEMBER_NOT_MATCHED,
  type TeamDirectory
} from '../../../shared/team-directory'
import { useTeamBindings, type TeamBinding } from './team-hosts'

export type TeamDirectorySnapshot = {
  binding: TeamBinding
  directory?: TeamDirectory
  currentMemberId?: string | null
  environmentIdsByMember?: Record<string, string[]>
  failed: boolean
}

const NO_TEAMS: TeamDirectorySnapshot[] = []

export function useTeamDirectorySnapshots(
  settingsOpen: boolean,
  refreshRevision = 0
): TeamDirectorySnapshot[] | undefined {
  const [snapshots, setSnapshots] = useState<TeamDirectorySnapshot[]>()
  const bindings = useTeamBindings()
  const readRevision = useRef(0)
  useEffect(() => {
    if (settingsOpen || !bindings.length) {
      return
    }
    let cancelled = false
    const refresh = refreshRevision !== readRevision.current
    readRevision.current = refreshRevision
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
          const cached = previous?.find(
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
  }, [settingsOpen, refreshRevision, bindings])
  return bindings.length ? snapshots : NO_TEAMS
}
