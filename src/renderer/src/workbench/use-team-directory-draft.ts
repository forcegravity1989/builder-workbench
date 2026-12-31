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
  const request = useRef(0)
  const selection = useRef<{ memberId: string; deviceId: string; pairingUrl: string } | null>(null)
  const linkKey = (id: string) => `monica.teamLink.${id.toLowerCase()}`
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
    source: 'read' | 'host' | 'register' = 'register'
  ) {
    const chosen = selection.current
    if (
      source === 'host' &&
      chosen &&
      chosen.memberId === memberId &&
      next.team_group_id === directoryRef.current?.team_group_id &&
      next.team_space_id === directoryRef.current.team_space_id &&
      next.hosts.some(
        (host) =>
          host.member_id === memberId &&
          host.host_id === chosen.deviceId &&
          host.orca_endpoint === chosen.pairingUrl
      )
    ) {
      storage?.setItem(linkKey(memberId), chosen.deviceId)
    }
    selection.current = null
    directoryRef.current = next
    cancelGeneration()
    setFileId(fileId)
    if (source !== 'read') {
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

  function cancelGeneration() {
    request.current++
    setGeneratingHostId(null)
    setTeamLinks(undefined)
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
    const id = ++request.current
    setGeneratingHostId(memberId)
    try {
      const key = linkKey(memberId)
      const remembered = storage?.getItem(key)
      const result = await mintTeamHostPairingLink(
        directory,
        host,
        memberId,
        teamLinkDeviceId ?? selection.current?.deviceId ?? remembered ?? undefined
      )
      if (id !== request.current || directoryRef.current !== directory) {
        return
      }
      setTeamLinks(result.available ? undefined : result.teamLinks)
      if (!result.available) {
        selection.current = null
        if (
          remembered &&
          storage?.getItem(key) === remembered &&
          !result.teamLinks?.some((link) => link.deviceId === remembered)
        ) {
          storage.removeItem(key)
        }
        if (!result.teamLinks?.length) {
          setTeamLinks(undefined)
          throw new Error('原团队链接已失效，请重新填入。')
        }
        return
      }
      if (teamLinkDeviceId || selection.current) {
        selection.current = { memberId, deviceId: result.deviceId, pairingUrl: result.pairingUrl }
      }
      patchHost(memberId, { host_id: result.deviceId, orca_endpoint: result.pairingUrl })
    } catch (cause) {
      if (id !== request.current) {
        return
      }
      notifyWorkbenchError(
        'Orca 共享地址生成失败',
        cause,
        '检查网络和共享主机配置后重试。仍无法生成时，可以问 Monica。'
      )
    } finally {
      if (id === request.current) {
        setGeneratingHostId(null)
      }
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
            onClose: cancelGeneration,
            onChoose: (id: string) => void generateHostAddress(currentMemberId, id)
          }
        : null,
    changeEndpoint: (memberId: string, endpoint: string) => {
      onEdit()
      selection.current = null
      cancelGeneration()
      patchHost(memberId, { orca_endpoint: endpoint || undefined })
    }
  }
}
