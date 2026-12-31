import type { TeamLinkChoice } from '../../../preload/api/mobile/mobile-api'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import type { TeamDirectory } from '../../../shared/team-directory'
import { teamDirectorySwrCache } from '../../../shared/team-settings-loading'
import { patchTeamDirectoryHost } from '../../../shared/team-save-plan'
import { mintTeamHostPairingLink, syncLoadedTeamHosts } from './TeamSettingsProjectsSection'
import { notifyWorkbenchError } from './error-feedback'
import type { TeamBinding } from './team-hosts'

export function useTeamDirectoryDraft(
  binding: TeamBinding | null,
  onAdopt: () => void,
  onEdit: () => void
) {
  const storage = typeof window !== 'undefined' ? window.localStorage : null
  const [cached] = useState(() =>
    binding ? teamDirectorySwrCache.read(binding.groupId, binding.spaceId, { storage }) : null
  )
  const [directory, setDirectory] = useState<TeamDirectory | null>(cached?.directory ?? null)
  const [directoryBase, setDirectoryBase] = useState<TeamDirectory | null>(
    cached?.directory ?? null
  )
  const [currentMemberId, setCurrentMemberId] = useState<string | null>(null)
  const [teamLinks, setTeamLinks] = useState<TeamLinkChoice[]>()
  const [generatingHostId, setGeneratingHostId] = useState<string | null>(null)
  const [fileId, setFileId] = useState<string | null>(cached?.fileId ?? null)
  const directoryRef = useRef<TeamDirectory | null>(directory)
  directoryRef.current = directory
  const editedLocally = Boolean(
    directory && JSON.stringify(directory) !== JSON.stringify(directoryBase)
  )
  const editedLocallyRef = useRef(editedLocally)
  editedLocallyRef.current = editedLocally

  const writeDirectoryCache = (
    nextDirectory: TeamDirectory,
    fileId: string | null,
    memberId: string | null,
    groupId = nextDirectory.team_group_id,
    spaceId = nextDirectory.team_space_id
  ): void => {
    teamDirectorySwrCache.write(
      groupId,
      spaceId,
      { directory: nextDirectory, fileId, currentMemberId: memberId },
      { storage }
    )
  }
  // Keep consecutive failures independently expandable until this dialog recovers.
  const notices = useRef<string[]>([])
  function notifyError(title: string, cause: unknown, description?: string) {
    const id = crypto.randomUUID()
    notices.current.push(id)
    notifyWorkbenchError(title, cause, description, id)
  }

  function adoptDirectory(
    next: TeamDirectory,
    fileId: string | null,
    memberId: string | null,
    fromRead = false
  ) {
    setTeamLinks(undefined)
    setFileId(fileId)
    if (!fromRead) {
      writeDirectoryCache(next, fileId, memberId)
    }
    setDirectory(next)
    setCurrentMemberId(memberId)
    setDirectoryBase(next)
    for (const id of notices.current) {
      toast.dismiss(id)
    }
    notices.current = []
    onAdopt()
  }

  const patchHost = (memberId: string, patch: Partial<TeamDirectory['hosts'][number]>): void =>
    setDirectory((cur) => patchTeamDirectoryHost(cur, memberId, patch))
  const generateHostAddress = async (
    memberId: string,
    teamLinkDeviceId?: string
  ): Promise<void> => {
    const host = directory?.hosts.find((candidate) => candidate.member_id === memberId)
    if (generatingHostId || !directory?.team_group_id || currentMemberId !== memberId || !host) {
      return
    }
    onEdit()
    setGeneratingHostId(memberId)
    try {
      const result = await mintTeamHostPairingLink(directory, host, memberId, teamLinkDeviceId)
      if (directoryRef.current !== directory) {
        return
      }
      setTeamLinks(result.available ? undefined : result.teamLinks)
      if (!result.available) {
        return
      }
      patchHost(memberId, { host_id: result.deviceId, orca_endpoint: result.pairingUrl })
    } catch (cause) {
      notifyWorkbenchError(
        'Orca 共享地址生成失败',
        cause,
        '检查网络和共享主机配置后重试。仍无法生成时，可以问 Monica。'
      )
    } finally {
      setGeneratingHostId(null)
    }
  }

  function syncHosts(latest: TeamDirectory, memberId: string | null = currentMemberId) {
    void syncLoadedTeamHosts(
      true,
      [
        {
          groupId: latest.team_group_id,
          spaceId: latest.team_space_id,
          directory: latest,
          currentMemberId: memberId
        }
      ],
      true
    )
  }

  return {
    directory,
    directoryBase,
    currentMemberId,
    fileId,
    directoryRef,
    editedLocally,
    editedLocallyRef,
    generatingHostId,
    writeDirectoryCache,
    notifyError,
    adoptDirectory,
    syncHosts,
    generateHostAddress,
    teamLinkPicker:
      teamLinks && currentMemberId
        ? {
            links: teamLinks,
            busy: !!generatingHostId,
            onClose: () => setTeamLinks(undefined),
            onChoose: (id: string) => void generateHostAddress(currentMemberId, id)
          }
        : null,
    changeEndpoint: (memberId: string, endpoint: string) => {
      onEdit()
      patchHost(memberId, { orca_endpoint: endpoint || undefined })
    }
  }
}
