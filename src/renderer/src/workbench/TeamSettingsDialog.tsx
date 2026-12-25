import { useTeamProjectRegistration } from './use-team-project-registration'
import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { TeamDirectory } from '../../../shared/team-directory'
import { teamDirectorySwrCache, type WelinkOperation } from '../../../shared/team-settings-loading'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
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
  computeTeamSavePlan,
  patchTeamDirectoryHost,
  resolveTeamLoadOperation
} from '../../../shared/team-save-plan'
import {
  formatTeamCollaborationError,
  formatTeamDirectoryRefreshError,
  formatTeamDirectorySaveError,
  resolveTeamCollaborationError
} from '../../../shared/team-collaboration-error'
import {
  hasTeamBinding,
  isTeamBound,
  notifyTeamDirectoryChanged,
  rememberAdditionalTeamBinding,
  rememberedTeamBinding,
  rememberedTeamBindingName,
  rememberedTeamBindings,
  rememberTeamBinding,
  rememberTeamBindingName,
  type TeamBinding
} from './team-hosts'
import type { TeamBindingSelection } from './use-team-group-picker'
import './team-settings-loading.css'

export function TeamSettingsDialog({
  open,
  binding,
  onOpenChange
}: {
  open: boolean
  binding: TeamBinding | null
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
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
  const cached = initialCachedRef.current
  const [directory, setDirectory] = useState<TeamDirectory | null>(cached?.directory ?? null)
  const [directoryBase, setDirectoryBase] = useState<string | null>(() =>
    cached ? JSON.stringify(cached.directory) : null
  )
  const [currentMemberId, setCurrentMemberId] = useState<string | null>(
    cached?.currentMemberId ?? null
  )
  const [loading, setLoading] = useState(false)
  const [loadOperation, setLoadOperation] = useState<WelinkOperation>(
    cached ? 'revalidate' : 'initial-load'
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
  const [loadError, setLoadError] = useState<unknown>(null)
  const [switchingTeam, setSwitchingTeam] = useState(false)
  const [switchFailed, setSwitchFailed] = useState(false)
  const reading = useRef(false)
  const mountedRef = useRef(true)
  const openGenerationRef = useRef(0)
  const switchButton = useRef<HTMLButtonElement>(null)
  const restoreSwitchFocus = useRef(false)
  const directoryFileIdRef = useRef<string | null | undefined>(cached?.fileId)
  const directoryRef = useRef<TeamDirectory | null>(directory)
  directoryRef.current = directory
  const editedLocally = Boolean(directory && JSON.stringify(directory) !== directoryBase)
  const editedLocallyRef = useRef(editedLocally)
  editedLocallyRef.current = editedLocally
  const primary = rememberedTeamBinding()
  const openBoundTeam = pendingSelections.length === 1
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
      if (!savedBinding && !openBoundTeam && !remaining.length) {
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
    setLoadError(null)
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
    setLoadOperation(resolveTeamLoadOperation(operation, hadVisibleDirectory))
    setLoading(true)
    setLoadFailed(false)
    setLoadFailureReason(null)
    setLoadError(null)
    setSwitchFailed(false)
    setSyncErrorNotice(null)
    syncedNotice.clear()
    try {
      const existingPrimary = rememberedTeamBinding()
      const isolated = savedBinding
        ? savedBinding.groupId !== existingPrimary.groupId
        : Boolean(existingPrimary.groupId)
      const isBindingChange = operation === 'bind' || operation === 'switch'
      if (isBindingChange && isTeamBound(nextGroupId, nextSpaceId, savedBinding?.groupId)) {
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
        if (operation === 'bind' && !openBoundTeam) {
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
      if (operation === 'bind') {
        syncedNotice.flash('已绑定团队并同步目录', 2_600)
      } else if (hadVisibleDirectory || operation === 'refresh') {
        syncedNotice.flash('已与 WeLink 同步', 2_400)
      }
      return true
    } catch (cause) {
      if (!mountedRef.current || openGenerationRef.current !== generationAtStart) {
        return false
      }
      if (operation === 'switch') {
        logWorkbenchError('团队切换读取失败', cause)
        setLoadError(cause)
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
        hasTeamBinding()
          ? '请检查本机 welink-cli 登录状态与内网连接后重试。'
          : '请检查本机 welink-cli 登录状态与内网连接，再重新选择 WeLink 群。'
      )
      setLoadError(cause)
      setLoadFailureReason(primaryReason)
      setLoadFailed(true)
      if (operation === 'bind') {
        logWorkbenchError('团队绑定读取失败', cause)
      } else {
        notifyWorkbenchError('团队目录读取失败', cause, primaryReason)
      }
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

  const { registeredProjects, manifests, availableProjects, unregisterProject, registerProjects } =
    useTeamProjectRegistration(
      loadFailed ? null : directory,
      currentMemberId,
      busy || loadFailed || editedLocally,
      selectedProjectIds,
      setSaving,
      (confirmed, ids) => {
        directoryFileIdRef.current = confirmed.fileId
        writeDirectoryCache(confirmed.directory, confirmed.fileId, confirmed.currentMemberId)
        setDirectory(confirmed.directory)
        setDirectoryBase(JSON.stringify(confirmed.directory))
        setSelectedProjectIds((previous) => previous.filter((id) => !ids.includes(id)))
        syncedNotice.flash(
          ids.length > 0 ? '已登记团队项目并同步到群空间' : '已更新团队项目目录',
          2_600
        )
        notifyTeamDirectoryChanged()
      },
      () => setProjectRegisterOpen(false)
    )

  const savePlan = computeTeamSavePlan({
    editedLocally,
    selectedProjectIds,
    availableProjectIds: new Set(availableProjects.map((repo) => repo.id)),
    sharedProjectIds: new Set(manifests.keys())
  })

  const saveDirectory = async (): Promise<void> => {
    if (busy) {
      return
    }
    if (!directory?.team_group_id || !directory.team_space_id) {
      notifyWorkbenchError('团队信息不完整', null, '重新绑定团队后再保存。')
      return
    }
    setSaving(true)
    setSaveErrorNotice(null)
    justSavedNotice.clear()
    try {
      if (savePlan.writeDirectoryChanges) {
        const written = await window.api.teamCollaboration.writeDirectory(
          directory,
          directoryFileIdRef.current
        )
        directoryFileIdRef.current = written.fileId
        writeDirectoryCache(directory, written.fileId, currentMemberId)
        if (mountedRef.current) {
          setDirectoryBase(JSON.stringify(directory))
        }
      }
      if (
        savePlan.registerSelectedProjects &&
        !(await registerProjects({ bypassEditedCheck: true }))
      ) {
        return
      }
      if (mountedRef.current) {
        justSavedNotice.flash(true, 2_600)
        syncedNotice.flash(
          savePlan.registerSelectedProjects
            ? '已登记团队项目并保存到 WeLink 群空间'
            : '已保存到 WeLink 群空间',
          2_600
        )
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
    setDirectory((cur) => patchTeamDirectoryHost(cur, memberId, patch))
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
            error={loadError}
            onSwitch={beginSwitch}
            onCloseDialog={() => onOpenChange(false)}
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
            multiple={multiple && !switchingTeam}
            switching={switchingTeam}
            editedLocally={editedLocally}
            loading={loading || bindingTeams}
            failed={switchFailed}
            failureReason={loadFailureReason}
            failureError={loadError}
            onCancel={cancelSwitch}
            onSubmit={() => void enterTeam()}
            onCloseDialog={() => onOpenChange(false)}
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
                projects={registeredProjects}
                availableProjects={availableProjects}
                manifests={manifests}
                currentMemberId={currentMemberId}
                onUnregister={(entry) => void unregisterProject(entry)}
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
              pendingNotice={savePlan.pendingNotice}
              saveLabel={savePlan.saveButtonLabel}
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
