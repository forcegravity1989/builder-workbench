import { appStoreActions } from '@/store/actions'
import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { TeamDirectory } from '../../../shared/team-directory'
import { teamDirectorySwrCache, type WelinkOperation } from '../../../shared/team-settings-loading'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { useAppStore } from '@/store'
import { isPlaceholderTeamName, normalizeTeamName } from '../../../shared/team-name'
import { TeamBindingForm, TeamDirectoryReadFailure } from './TeamBindingForm'
import { TeamSettingsMembers } from './TeamSettingsMembers'
import { TeamSettingsIdentity } from './TeamSettingsIdentity'
import {
  mintTeamHostPairingLink,
  syncLoadedTeamHosts,
  TeamDirectoryFilePreviewDialog,
  TeamSettingsDialogHeader,
  TeamSettingsFooter,
  TeamSettingsProjectsSection
} from './TeamSettingsProjectsSection'
import {
  TeamSettingsSkeleton,
  WelinkSyncBanner,
  WelinkTopProgressBar
} from './TeamSettingsSkeleton'
import { useTimedNotice, useWelinkWaitPhase } from './use-welink-wait-phase'
import { logWorkbenchError, notifyWorkbenchError } from './error-feedback'
import {
  formatTeamCollaborationError,
  formatTeamDirectoryRefreshError,
  formatTeamDirectorySaveError,
  resolveTeamCollaborationError
} from '../../../shared/team-collaboration-error'
import {
  hasTeamBinding,
  notifyTeamDirectoryChanged,
  rememberAdditionalTeamBinding,
  rememberedTeamBinding,
  rememberedTeamBindingName,
  rememberedTeamBindings,
  rememberTeamBinding,
  rememberTeamBindingName,
  type TeamBinding
} from './team-hosts'
import { availableTeamProjects, writeTeamProjectRegistrations } from './team-project-registration'
import type { TeamBindingSelection } from './use-team-group-picker'
import './team-settings-loading.css'

type TeamSettingsDialogProps = {
  open: boolean
  binding: TeamBinding | null
  onOpenChange: (open: boolean) => void
}

export function TeamSettingsDialog({
  open,
  binding,
  onOpenChange
}: TeamSettingsDialogProps): React.JSX.Element {
  const storage = typeof window !== 'undefined' ? window.localStorage : null
  const initialCachedRef = useRef(
    binding ? teamDirectorySwrCache.read(binding.groupId, binding.spaceId, { storage }) : null
  )
  // The group the binding form is offering to switch to; both IDs come from the
  // picker rather than from two hand-typed fields.
  const [pendingSelections, setPendingSelections] = useState<TeamBindingSelection[]>([])
  const [savedBinding, setSavedBinding] = useState(binding)
  const [multiple] = useState(() => !hasTeamBinding())
  const [bindingTeams, setBindingTeams] = useState(false)
  const [directory, setDirectory] = useState<TeamDirectory | null>(
    () => initialCachedRef.current?.directory ?? null
  )
  const [directoryBase, setDirectoryBase] = useState<string | null>(() =>
    initialCachedRef.current ? JSON.stringify(initialCachedRef.current.directory) : null
  )
  const [currentMemberId, setCurrentMemberId] = useState<string | null>(
    () => initialCachedRef.current?.currentMemberId ?? null
  )
  const [loading, setLoading] = useState(false)
  const [loadOperation, setLoadOperation] = useState<WelinkOperation>(() =>
    initialCachedRef.current ? 'revalidate' : 'initial-load'
  )
  const [saving, setSaving] = useState(false)
  const justSavedNotice = useTimedNotice(false)
  const syncedNotice = useTimedNotice<string | null>(null)
  const [syncErrorNotice, setSyncErrorNotice] = useState<string | null>(null)
  const [saveErrorNotice, setSaveErrorNotice] = useState<string | null>(null)
  const [fadeDirectoryIn, setFadeDirectoryIn] = useState(false)
  const [generatingHostId, setGeneratingHostId] = useState<string | null>(null)
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([])
  const [projectRegisterOpen, setProjectRegisterOpen] = useState(false)
  const [filePreviewOpen, setFilePreviewOpen] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [loadFailureReason, setLoadFailureReason] = useState<string | null>(null)
  const [switchingTeam, setSwitchingTeam] = useState(false)
  const [switchFailed, setSwitchFailed] = useState(false)
  const reading = useRef(false)
  const mountedRef = useRef(true)
  const openGenerationRef = useRef(0)
  const switchButton = useRef<HTMLButtonElement>(null)
  const restoreSwitchFocus = useRef(false)
  const repos = useAppStore((state) => state.repos)
  const directoryFileIdRef = useRef<string | null | undefined>(
    initialCachedRef.current ? initialCachedRef.current.fileId : undefined
  )
  const directoryRef = useRef<TeamDirectory | null>(directory)
  directoryRef.current = directory
  const editedLocally = Boolean(directory && JSON.stringify(directory) !== directoryBase)
  const editedLocallyRef = useRef(editedLocally)
  editedLocallyRef.current = editedLocally
  const primary = rememberedTeamBinding()
  const mutating = saving || bindingTeams || generatingHostId !== null
  const busy = loading || mutating
  const readWaitState = useWelinkWaitPhase(loading, loadOperation)
  const saveWaitState = useWelinkWaitPhase(saving, 'save')

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!switchingTeam && restoreSwitchFocus.current) {
      restoreSwitchFocus.current = false
      switchButton.current?.focus()
    }
  }, [switchingTeam])

  const enterTeam = async (): Promise<void> => {
    if (!pendingSelections.length || busy) {
      return
    }
    setBindingTeams(true)
    const remaining: TeamBindingSelection[] = []
    try {
      for (const selection of pendingSelections) {
        const { groupId, spaceId, name } = selection
        const loaded = await loadDirectory(
          groupId,
          spaceId,
          switchingTeam ? 'switch' : 'bind',
          name
        )
        if (!loaded) {
          remaining.push(selection)
        }
      }
      setPendingSelections(remaining)
      setSwitchFailed(remaining.length > 0)
      if (remaining.length < pendingSelections.length) {
        void syncLoadedTeamHosts(true)
      }
      if (!binding && !remaining.length) {
        onOpenChange(false)
      }
    } finally {
      setBindingTeams(false)
    }
  }

  const cancelSwitch = (): void => {
    restoreSwitchFocus.current = true
    setSwitchingTeam(false)
  }

  const beginSwitch = (): void => {
    setPendingSelections([])
    setSwitchFailed(false)
    setLoadFailureReason(null)
    setSwitchingTeam(true)
  }

  const closeDialog = (): void => {
    if (switchingTeam) {
      cancelSwitch()
    } else {
      onOpenChange(false)
    }
  }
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
  const refreshDirectory = (): void => {
    if (busy || !directory) {
      return
    }
    if (editedLocally) {
      notifyWorkbenchError('团队目录未刷新', null, '先保存当前目录修改，再刷新。')
      return
    }
    void loadDirectory(directory.team_group_id, directory.team_space_id, 'refresh')
  }

  async function loadDirectory(
    requestedGroupId: string,
    requestedSpaceId: string,
    operation: 'read' | 'bind' | 'switch' | 'refresh' = 'read',
    name?: string
  ): Promise<boolean> {
    if (reading.current) {
      return false
    }
    const nextGroupId = requestedGroupId.trim()
    const nextSpaceId = requestedSpaceId.trim()
    if (!nextGroupId || !nextSpaceId) {
      notifyWorkbenchError('团队信息不完整', null, '重新选择 WeLink 群后重试。')
      return false
    }
    reading.current = true
    const generationAtStart = openGenerationRef.current
    const hadVisibleDirectory = Boolean(directoryRef.current)
    const nextOp: WelinkOperation =
      operation === 'refresh'
        ? 'refresh'
        : operation === 'switch'
          ? 'switch'
          : operation === 'bind'
            ? 'bind'
            : hadVisibleDirectory
              ? 'revalidate'
              : 'initial-load'
    setLoadOperation(nextOp)
    setLoading(true)
    setLoadFailed(false)
    setLoadFailureReason(null)
    setSwitchFailed(false)
    setSyncErrorNotice(null)
    syncedNotice.clear()
    try {
      const existingPrimary = rememberedTeamBinding()
      const isolated = savedBinding
        ? savedBinding.groupId !== existingPrimary.groupId
        : Boolean(existingPrimary.groupId)
      const isBindingChange = operation === 'bind' || operation === 'switch'
      if (
        isBindingChange &&
        rememberedTeamBindings().some(
          (team) =>
            team.groupId !== savedBinding?.groupId &&
            (team.groupId === nextGroupId || team.spaceId === nextSpaceId)
        )
      ) {
        throw new Error('此 WeLink 群已绑定。')
      }
      const existingName =
        name ?? (rememberedTeamBindingName(nextGroupId, nextSpaceId) || savedBinding?.name || '')
      const result = await window.api.teamCollaboration.readDirectory({
        groupId: nextGroupId,
        spaceId: nextSpaceId,
        ...(isolated ? { preview: true } : {}),
        ...(operation === 'refresh' ? { refresh: true } : { switching: operation !== 'read' }),
        resolveName: isPlaceholderTeamName(existingName, nextGroupId)
      })
      const resolvedName =
        normalizeTeamName(name, nextGroupId) ||
        normalizeTeamName(result.groupName, nextGroupId) ||
        normalizeTeamName(existingName, nextGroupId)
      writeDirectoryCache(
        result.directory,
        result.fileId,
        result.currentMemberId,
        nextGroupId,
        nextSpaceId
      )
      if (isBindingChange) {
        const next = { groupId: nextGroupId, spaceId: nextSpaceId, name: resolvedName }
        if (isolated) {
          rememberAdditionalTeamBinding(next, savedBinding ?? undefined)
        } else {
          rememberTeamBinding(nextGroupId, nextSpaceId, resolvedName)
        }
        if (operation === 'bind') {
          return true
        }
        if (mountedRef.current) {
          setSavedBinding(next)
        }
      } else if (resolvedName && rememberTeamBindingName(nextGroupId, nextSpaceId, resolvedName)) {
        if (mountedRef.current) {
          setSavedBinding((current) =>
            current?.groupId === nextGroupId && current.spaceId === nextSpaceId
              ? { ...current, name: resolvedName }
              : current
          )
        }
      }
      if (!mountedRef.current || openGenerationRef.current !== generationAtStart) {
        return true
      }
      // Preserve an active local draft if background SWR revalidation finishes while user is typing.
      if (!(operation === 'read' && hadVisibleDirectory && editedLocallyRef.current)) {
        if (!hadVisibleDirectory) {
          setFadeDirectoryIn(true)
        }
        setDirectory(result.directory)
        setDirectoryBase(JSON.stringify(result.directory))
        directoryFileIdRef.current = result.fileId
        setCurrentMemberId(result.currentMemberId)
      }
      if (operation === 'switch') {
        setSelectedProjectIds([])
        setProjectRegisterOpen(false)
        cancelSwitch()
      }
      if (hadVisibleDirectory || operation === 'refresh') {
        syncedNotice.flash('已与 WeLink 同步', 2_400)
      }
      return true
    } catch (cause) {
      if (!mountedRef.current || openGenerationRef.current !== generationAtStart) {
        return false
      }
      if (operation === 'switch') {
        logWorkbenchError('团队切换读取失败', cause)
        setLoadFailureReason(resolveTeamCollaborationError(cause).reason)
        setLoadFailed(true)
        setSwitchFailed(true)
        return false
      }
      if (hadVisibleDirectory && directoryRef.current) {
        logWorkbenchError('团队目录后台同步失败', cause)
        const copy = formatTeamDirectoryRefreshError(cause)
        setSyncErrorNotice(copy.banner)
        if (operation === 'refresh') {
          notifyWorkbenchError('WeLink 刷新失败', cause, copy.toast)
        }
        return false
      }
      const primaryReason = formatTeamCollaborationError(
        cause,
        hasTeamBinding() ? '检查 WeLink 连接后重试。' : '检查 WeLink 连接，再重新选择 WeLink 群。'
      )
      setLoadFailureReason(primaryReason)
      setLoadFailed(true)
      notifyWorkbenchError('团队目录读取失败', cause, primaryReason)
      return false
    } finally {
      reading.current = false
      if (mountedRef.current) {
        setLoading(false)
      }
    }
  }

  useEffect(() => {
    openGenerationRef.current += 1
    if (!open) {
      return
    }
    if (binding) {
      // Opening settings only loads the selected team (0ms from Disk SWR when fresh);
      // full multi-team host sync runs on startup, save, bind/switch, or manual host refresh.
      void loadDirectory(binding.groupId, binding.spaceId)
    }
    // The loader is intentionally stable for this open-session bootstrap; rerunning
    // it for every renderer callback would issue duplicate OneBox reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const saveDirectory = async (): Promise<void> => {
    if (!directory?.team_group_id || !directory.team_space_id) {
      notifyWorkbenchError('团队信息不完整', null, '重新绑定团队后再保存。')
      return
    }
    setSaving(true)
    setSaveErrorNotice(null)
    justSavedNotice.clear()
    try {
      const written = await window.api.teamCollaboration.writeDirectory(
        directory,
        directoryFileIdRef.current
      )
      directoryFileIdRef.current = written.fileId
      writeDirectoryCache(directory, written.fileId, currentMemberId)
      if (mountedRef.current) {
        setDirectoryBase(JSON.stringify(directory))
        justSavedNotice.flash(true, 2_600)
        syncedNotice.flash('已保存到 WeLink 群空间', 2_600)
      }
      notifyTeamDirectoryChanged()
      void syncLoadedTeamHosts(true)
    } catch (cause) {
      const copy = formatTeamDirectorySaveError(cause)
      if (mountedRef.current) {
        setSaveErrorNotice(copy.banner)
      }
      notifyWorkbenchError('WeLink 群空间写入失败', cause, copy.toast)
    } finally {
      if (mountedRef.current) {
        setSaving(false)
      }
    }
  }

  const patchHost = (memberId: string, patch: Partial<TeamDirectory['hosts'][number]>): void =>
    setDirectory((current) =>
      current
        ? {
            ...current,
            hosts: current.hosts.map((host) =>
              host.member_id === memberId ? { ...host, ...patch } : host
            )
          }
        : current
    )
  const generateHostAddress = async (memberId: string): Promise<void> => {
    const host = directory?.hosts.find((candidate) => candidate.member_id === memberId)
    if (!directory?.team_group_id || currentMemberId !== memberId || !host) {
      return
    }
    setGeneratingHostId(memberId)
    try {
      const result = await mintTeamHostPairingLink(directory, host, memberId)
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

  const availableProjects =
    directory && currentMemberId && !loadFailed
      ? availableTeamProjects(directory, currentMemberId, repos)
      : []

  const registerProjects = async (): Promise<void> => {
    if (busy || !directory || !currentMemberId || editedLocally) {
      return
    }
    const selected = availableProjects.filter((repo) => selectedProjectIds.includes(repo.id))
    if (!selected.length) {
      return
    }
    setSaving(true)
    try {
      const confirmed = await writeTeamProjectRegistrations(directory, currentMemberId, selected)
      directoryFileIdRef.current = confirmed.fileId
      writeDirectoryCache(confirmed.directory, confirmed.fileId, currentMemberId)
      setDirectory(confirmed.directory)
      setDirectoryBase(JSON.stringify(confirmed.directory))
      notifyTeamDirectoryChanged()
      for (const repo of selected) {
        if (repo.projectVisibility !== 'team') {
          const updated = await appStoreActions.updateRepo(
            repo.id,
            { projectVisibility: 'team' },
            { hostId: 'local' }
          )
          if (!updated) {
            throw new Error('群目录已保存，但本机项目类型未更新。')
          }
        }
      }
      setSelectedProjectIds([])
      setProjectRegisterOpen(false)
    } catch (cause) {
      notifyWorkbenchError(
        '登记项目未完成',
        cause,
        formatTeamCollaborationError(cause, '保留了可重试的项目，请重试。')
      )
    } finally {
      setSaving(false)
    }
  }

  const hasSavedBinding = Boolean(savedBinding)
  const checkingBinding = !directory && !loadFailed && hasSavedBinding
  const savedDirectoryFailed = !directory && loadFailed && hasSavedBinding && !switchingTeam
  const showSkeleton = !directory && Boolean(savedBinding) && (loading || checkingBinding)
  const showDirectoryChrome =
    !switchingTeam && (Boolean(directory) || checkingBinding || savedDirectoryFailed)
  const activeBannerWaitState = saving ? saveWaitState : readWaitState
  const activeErrorNotice = saveErrorNotice ?? syncErrorNotice
  const handleBannerRetry = saveErrorNotice
    ? () => void saveDirectory()
    : syncErrorNotice && directory
      ? () => void loadDirectory(directory.team_group_id, directory.team_space_id, 'refresh')
      : undefined
  return (
    <Dialog open={open} onOpenChange={(next) => !next && closeDialog()}>
      <DialogContent
        showCloseButton={false}
        className={
          showDirectoryChrome
            ? 'gap-3 overflow-hidden sm:max-w-[920px]'
            : 'overflow-hidden sm:max-w-[520px]'
        }
        aria-busy={loading || saving || bindingTeams}
      >
        <WelinkTopProgressBar active={loading || saving || bindingTeams} />
        <TeamSettingsDialogHeader
          showDirectoryChrome={showDirectoryChrome}
          switchingTeam={switchingTeam}
        />
        {showSkeleton ? (
          <TeamSettingsSkeleton binding={savedBinding} waitState={readWaitState} />
        ) : savedDirectoryFailed && savedBinding ? (
          <TeamDirectoryReadFailure
            switchButtonRef={switchButton}
            reason={loadFailureReason}
            onSwitch={beginSwitch}
            onRetry={() =>
              void loadDirectory(savedBinding.groupId, savedBinding.spaceId).then(
                syncLoadedTeamHosts
              )
            }
          />
        ) : !directory || switchingTeam ? (
          <TeamBindingForm
            selections={pendingSelections}
            onSelectionChange={setPendingSelections}
            excludedSpaceIds={rememberedTeamBindings().map((team) => team.spaceId)}
            multiple={multiple}
            switching={switchingTeam}
            editedLocally={editedLocally}
            loading={loading || bindingTeams}
            failed={switchFailed}
            failureReason={loadFailureReason}
            onCancel={cancelSwitch}
            onSubmit={() => void enterTeam()}
          />
        ) : (
          <div className={fadeDirectoryIn ? 'wb-team-fade-in space-y-3' : 'space-y-3'}>
            <TeamSettingsIdentity
              binding={savedBinding ?? primary}
              directory={directory}
              editButtonRef={switchButton}
              busy={mutating}
              onEdit={beginSwitch}
            />
            <WelinkSyncBanner
              waitState={activeBannerWaitState}
              syncedNotice={syncedNotice.value}
              errorNotice={activeErrorNotice}
              onRetry={handleBannerRetry}
            />
            <div className="max-h-[58vh] space-y-3 overflow-y-auto scrollbar-sleek px-0.5">
              <TeamSettingsMembers
                hosts={directory.hosts}
                currentMemberId={currentMemberId}
                loading={loading}
                disabled={mutating}
                refreshDisabled={busy}
                refreshTooltip={
                  loading
                    ? (readWaitState?.message ?? '正在从 WeLink 同步团队目录…')
                    : '从 WeLink 刷新团队目录'
                }
                generatingHostId={generatingHostId}
                onRefresh={refreshDirectory}
                onEndpointChange={(memberId, endpoint) => {
                  setSaveErrorNotice(null)
                  justSavedNotice.clear()
                  patchHost(memberId, { orca_endpoint: endpoint || undefined })
                }}
                onGenerateHostAddress={(memberId) => void generateHostAddress(memberId)}
              />
              <TeamSettingsProjectsSection
                projects={directory.projects}
                availableProjects={availableProjects}
                selectedProjectIds={selectedProjectIds}
                projectRegisterOpen={projectRegisterOpen}
                busy={busy}
                saving={saving}
                editedLocally={editedLocally}
                canRegister={!busy && Boolean(currentMemberId) && !loadFailed && !editedLocally}
                onOpenRegister={() => setProjectRegisterOpen(true)}
                onCancelRegister={() => {
                  setSelectedProjectIds([])
                  setProjectRegisterOpen(false)
                }}
                onToggleProject={(repoId, checked) =>
                  setSelectedProjectIds((current) =>
                    checked ? [...current, repoId] : current.filter((id) => id !== repoId)
                  )
                }
                onRegisterProjects={() => void registerProjects()}
              />
            </div>
            <TeamSettingsFooter
              saving={saving}
              justSaved={justSavedNotice.value}
              disabled={busy || loadFailed || !currentMemberId}
              onPreviewFile={() => setFilePreviewOpen(true)}
              onSave={() => void saveDirectory()}
            />
            <TeamDirectoryFilePreviewDialog
              open={filePreviewOpen}
              directory={directory}
              onOpenChange={setFilePreviewOpen}
            />
          </div>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="absolute top-4 right-4"
          onClick={closeDialog}
          aria-label={switchingTeam ? '取消修改团队' : '关闭团队设置'}
        >
          <X className="size-4" />
        </Button>
      </DialogContent>
    </Dialog>
  )
}
