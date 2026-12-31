import { useTeamSaveRecovery } from './use-team-save-recovery'
import {
  confirmedRegistration,
  type RegistrationContinuation,
  useTeamProjectRegistration
} from './use-team-project-registration'
import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { PreloadedTeamDirectory } from '../../../preload/api/team-collaboration-api'
import { useTeamDirectoryDraft } from './use-team-directory-draft'
import type { WelinkOperation } from '../../../shared/team-settings-loading'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { TeamBindingForm, TeamDirectoryReadFailure } from './TeamBindingForm'
import { TeamSettingsDirectoryBody } from './TeamSettingsDirectoryBody'
import {
  syncLoadedTeamHosts,
  TeamDirectoryFilePreviewDialog,
  TeamLinkDialog,
  TeamSettingsDialogHeader
} from './TeamSettingsProjectsSection'
import { TeamSettingsSkeleton, WelinkTopProgressBar } from './TeamSettingsSkeleton'
import { useTimedNotice, useWelinkWaitPhase } from './use-welink-wait-phase'
import { logWorkbenchError, notifyWorkbenchError } from './error-feedback'
import { computeTeamSavePlan, resolveTeamLoadOperation } from '../../../shared/team-save-plan'
import {
  formatTeamCollaborationError,
  formatTeamDirectoryRefreshError,
  resolveTeamCollaborationError
} from '../../../shared/team-collaboration-error'
import { executeTeamSettingsSave, fetchAndPersistTeamDirectory } from './team-settings-save-flow'
import {
  hasTeamBinding,
  notifyTeamDirectoryChanged,
  rememberedTeamBinding,
  rememberedTeamBindings,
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
  const [memberSessionId] = useState(() => crypto.randomUUID())
  // The group the binding form is offering to switch to; both IDs come from the
  // picker rather than from two hand-typed fields.
  const [pendingSelections, setPendingSelections] = useState<TeamBindingSelection[]>([])
  const [savedBinding, setSavedBinding] = useState(binding)
  const [multiple] = useState(() => !hasTeamBinding())
  const [bindingTeams, setBindingTeams] = useState(false)
  const [saving, setSaving] = useState(false)
  const justSavedNotice = useTimedNotice(false)
  const syncedNotice = useTimedNotice<string | null>(null)
  const [syncErrorNotice, setSyncErrorNotice] = useState<string | null>(null)
  const [saveErrorNotice, setSaveErrorNotice] = useState<string | null>(null)
  const [fadeDirectoryIn, setFadeDirectoryIn] = useState(false)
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
  const primary = rememberedTeamBinding()
  const openBoundTeam = pendingSelections.length === 1
  const [continuation, setContinuation] = useState<RegistrationContinuation | null>(null)
  const draft = useTeamDirectoryDraft(binding, clearErrors, () => {
    setSaveErrorNotice(null)
    justSavedNotice.clear()
  })
  const {
    directory,
    directoryBase,
    currentMemberId,
    editedLocally,
    generatingHostId,
    adoptDirectory,
    syncHosts
  } = draft
  const [loading, setLoading] = useState(false)
  const [loadOperation, setLoadOperation] = useState<WelinkOperation>(
    directory ? 'revalidate' : 'initial-load'
  )
  const recovery = useTeamSaveRecovery(directory, currentMemberId, (latest, goal) => {
    if (!mountedRef.current) {
      return
    }
    adoptDirectory(
      latest.directory,
      latest.fileId,
      latest.currentMemberId,
      goal?.type === 'host' ? 'host' : 'register'
    )
    if (!goal || goal.type === 'register') {
      const remaining = goal?.remainingIds ?? []
      setSelectedProjectIds(remaining)
      setProjectRegisterOpen(remaining.length > 0)
      setContinuation(
        remaining.length && goal ? confirmedRegistration(latest, goal.projects) : null
      )
      if (remaining.length) {
        syncedNotice.flash('已核对群目录，请继续完成项目登记', 3_200)
        return
      }
    }
    syncedNotice.flash(
      !goal
        ? '已载入群空间最新目录'
        : goal.type === 'host' && selectedProjectIds.length
          ? '主机配置已保存，勾选的项目仍待登记'
          : '已核对，群目录与本次修改一致',
      3_200
    )
    notifyTeamDirectoryChanged()
    if (goal) {
      syncHosts(latest.directory, latest.currentMemberId)
    }
  })
  const busy = loading || saving || bindingTeams || generatingHostId !== null || recovery.checking
  const locked = busy || Boolean(recovery.pending)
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
    const preloaded: PreloadedTeamDirectory[] = []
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
        } else {
          preloaded.push(loaded)
        }
      }
      setPendingSelections(remaining)
      setSwitchFailed(remaining.length > 0)
      if (preloaded.length > 0) {
        void syncLoadedTeamHosts(true, preloaded)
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
  function clearErrors() {
    setSaveErrorNotice(null)
    setSyncErrorNotice(null)
  }

  const refreshDirectory = (): void => {
    if (locked || !directory) {
      return
    }
    if (editedLocally) {
      draft.notifyError('团队目录未刷新', null, '先保存当前目录修改，再刷新。')
      return
    }
    void loadDirectory(
      directory.team_group_id,
      directory.team_space_id,
      currentMemberId ? 'refresh' : 'read'
    )
  }

  async function loadDirectory(
    requestedGroupId: string,
    requestedSpaceId: string,
    operation: 'read' | 'bind' | 'switch' | 'refresh' = 'read',
    name?: string
  ): Promise<PreloadedTeamDirectory | null> {
    if (reading.current) {
      return null
    }
    const nextGroupId = requestedGroupId.trim()
    const nextSpaceId = requestedSpaceId.trim()
    if (!nextGroupId || !nextSpaceId) {
      notifyWorkbenchError('团队信息不完整', null, '重新选择 WeLink 群后重试。')
      return null
    }
    reading.current = true
    const generationAtStart = openGenerationRef.current
    const hadVisibleDirectory = Boolean(draft.directoryRef.current)
    setLoadOperation(resolveTeamLoadOperation(operation, hadVisibleDirectory))
    setLoading(true)
    setLoadFailed(false)
    setLoadFailureReason(null)
    setLoadError(null)
    setSwitchFailed(false)
    setSyncErrorNotice(null)
    syncedNotice.clear()
    try {
      const { result, nextBinding, backfilledName, earlyReturn } =
        await fetchAndPersistTeamDirectory({
          memberSessionId,
          groupId: nextGroupId,
          spaceId: nextSpaceId,
          operation,
          name,
          savedBinding,
          openBoundTeam,
          writeCache: draft.writeDirectoryCache
        })
      const loadedEntry: PreloadedTeamDirectory = {
        groupId: nextGroupId,
        spaceId: nextSpaceId,
        directory: result.directory,
        currentMemberId: result.currentMemberId
      }
      if (earlyReturn) {
        return loadedEntry
      }
      if (nextBinding && mountedRef.current) {
        setSavedBinding(nextBinding)
      } else if (backfilledName && mountedRef.current) {
        setSavedBinding((current) =>
          current?.groupId === nextGroupId && current.spaceId === nextSpaceId
            ? { ...current, name: backfilledName }
            : current
        )
      }
      if (!mountedRef.current || openGenerationRef.current !== generationAtStart) {
        return loadedEntry
      }
      if ((operation === 'read' || operation === 'refresh') && draft.editedLocallyRef.current) {
        return loadedEntry
      }
      if (!hadVisibleDirectory) {
        setFadeDirectoryIn(true)
      }
      adoptDirectory(result.directory, result.fileId, result.currentMemberId, 'read')
      if (operation === 'switch') {
        setContinuation(null)
        setSelectedProjectIds([])
        setProjectRegisterOpen(false)
        cancelSwitch()
      }
      if (operation === 'bind') {
        syncedNotice.flash('已绑定团队并同步目录', 2_600)
      } else if (hadVisibleDirectory || operation === 'refresh') {
        syncedNotice.flash('已与 WeLink 同步', 2_400)
      }
      return loadedEntry
    } catch (cause) {
      if (!mountedRef.current || openGenerationRef.current !== generationAtStart) {
        return null
      }
      if (operation === 'switch') {
        logWorkbenchError('团队切换读取失败', cause)
        setLoadError(cause)
        setLoadFailureReason(resolveTeamCollaborationError(cause).reason)
        setLoadFailed(true)
        setSwitchFailed(true)
        return null
      }
      if (hadVisibleDirectory && draft.directoryRef.current) {
        logWorkbenchError('团队目录后台同步失败', cause)
        const copy = formatTeamDirectoryRefreshError(cause)
        setSyncErrorNotice(copy.banner)
        if (operation === 'refresh') {
          draft.notifyError('WeLink 刷新失败', cause, copy.toast)
        }
        return null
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
        draft.notifyError('团队目录读取失败', cause, primaryReason)
      }
      return null
    } finally {
      reading.current = false
      if (mountedRef.current) {
        setLoading(false)
      }
    }
  }

  useEffect(() => {
    if (!open) {
      openGenerationRef.current += 1
      return
    }
    if (binding) {
      // Opening settings only loads the selected team;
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
      locked || loadFailed || editedLocally,
      selectedProjectIds,
      setSaving,
      (confirmed, ids, options) => {
        adoptDirectory(confirmed.directory, confirmed.fileId, confirmed.currentMemberId)
        justSavedNotice.clear()
        if (!options?.unregistered) {
          setContinuation(options?.continuation ?? null)
        }
        setSelectedProjectIds((previous) => previous.filter((id) => !ids.includes(id)))
        if (!options?.fromSave && !options?.continuation) {
          syncedNotice.flash(
            ids.length > 0 ? '已登记团队项目并同步到群空间' : '已更新团队项目目录',
            2_600
          )
        }
        if (!options?.fromSave) {
          notifyTeamDirectoryChanged()
        }
      },
      () => setProjectRegisterOpen(false),
      recovery.failed,
      continuation,
      draft.notifyError
    )

  const savePlan = computeTeamSavePlan({
    directoryExists: draft.fileId !== null,
    editedLocally,
    selectedProjectIds,
    availableProjectIds: new Set(availableProjects.map((repo) => repo.id)),
    sharedProjectIds: new Set(manifests.keys())
  })

  const canSave = savePlan.writeDirectoryChanges || savePlan.registerSelectedProjects
  const saveDirectory = async (): Promise<void> => {
    if (locked || !canSave || !directoryBase || !currentMemberId) {
      return
    }
    if (!directory?.team_group_id || !directory.team_space_id) {
      notifyWorkbenchError('团队信息不完整', null, '重新绑定团队后再保存。')
      return
    }
    setSaving(true)
    clearErrors()
    justSavedNotice.clear()
    syncedNotice.clear()
    try {
      const result = await executeTeamSettingsSave({
        directory,
        baseFileId: draft.fileId,
        baseDirectory: directoryBase,
        memberId: currentMemberId,
        plan: savePlan,
        writeDirectory: (...args) => window.api.teamCollaboration.writeDirectory(...args),
        registerProjects: () => registerProjects({ fromSave: true }),
        onHostWritten: (dir, fileId) => adoptDirectory(dir, fileId, currentMemberId, 'host'),
        onNotifyChanged: notifyTeamDirectoryChanged,
        onSyncHosts: syncHosts
      })
      if (!mountedRef.current) {
        return
      }
      if (result.outcome === 'saved') {
        justSavedNotice.flash(true, 2_600)
        syncedNotice.flash(result.syncedNotice, 2_600)
      } else if (result.outcome === 'partial' || result.outcome === 'registration-failed') {
        setSaveErrorNotice(result.errorBanner ?? null)
      } else if (result.outcome === 'failed' && result.errorBanner) {
        recovery.failed(result.cause, { type: 'host' })
        setSaveErrorNotice(result.errorBanner)
        draft.notifyError(
          resolveTeamCollaborationError(result.cause).action === 'verify-save'
            ? '保存结果待核对'
            : 'WeLink 群空间写入失败',
          result.cause,
          result.errorToast
        )
      }
    } finally {
      if (mountedRef.current) {
        setSaving(false)
      }
    }
  }

  const hasSavedBinding = Boolean(savedBinding)
  const checkingBinding = !directory && !loadFailed && hasSavedBinding
  const savedDirectoryFailed = !directory && loadFailed && hasSavedBinding && !switchingTeam
  const showSkeleton = !directory && Boolean(savedBinding) && (loading || checkingBinding)
  const showDirectoryChrome =
    !switchingTeam && (Boolean(directory) || checkingBinding || savedDirectoryFailed)
  const activeBannerWaitState = saving ? saveWaitState : readWaitState
  const activeErrorNotice = saveErrorNotice ?? recovery.pending?.message ?? syncErrorNotice
  const handleBannerRetry = busy
    ? undefined
    : recovery.pending
      ? () => {
          clearErrors()
          void recovery.check()
        }
      : saveErrorNotice
        ? canSave
          ? saveDirectory
          : undefined
        : syncErrorNotice
          ? refreshDirectory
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
              void loadDirectory(savedBinding.groupId, savedBinding.spaceId).then((loaded) =>
                syncLoadedTeamHosts(Boolean(loaded), loaded ? [loaded] : undefined)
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
          <TeamSettingsDirectoryBody
            fadeDirectoryIn={fadeDirectoryIn}
            binding={savedBinding ?? primary}
            directory={directory}
            switchButtonRef={switchButton}
            currentMemberId={currentMemberId}
            loading={loading}
            saving={saving}
            canSave={canSave}
            retryLabel={recovery.pending ? recovery.label : undefined}
            busy={locked}
            continuing={Boolean(continuation)}
            loadFailed={loadFailed}
            editedLocally={editedLocally}
            readWaitState={readWaitState}
            activeBannerWaitState={activeBannerWaitState}
            syncedNotice={syncedNotice.value}
            activeErrorNotice={activeErrorNotice}
            justSaved={justSavedNotice.value}
            pendingNotice={savePlan.pendingNotice}
            saveButtonLabel={
              continuation && !editedLocally && savePlan.registerSelectedProjects
                ? '完成项目登记'
                : savePlan.saveButtonLabel
            }
            generatingHostId={generatingHostId}
            registeredProjects={registeredProjects}
            availableProjects={availableProjects}
            manifests={manifests}
            selectedProjectIds={selectedProjectIds}
            projectRegisterOpen={projectRegisterOpen}
            filePreviewOpen={filePreviewOpen}
            onEditTeam={beginSwitch}
            onBannerRetry={handleBannerRetry}
            onRefresh={refreshDirectory}
            onEndpointChange={draft.changeEndpoint}
            onGenerateHostAddress={(memberId) => void draft.generateHostAddress(memberId)}
            onUnregisterProject={(entry) => void unregisterProject(entry)}
            onOpenRegister={() => setProjectRegisterOpen(true)}
            onCancelRegister={() => {
              setContinuation(null)
              clearErrors()
              syncedNotice.clear()
              setSelectedProjectIds([])
              setProjectRegisterOpen(false)
            }}
            onToggleProject={(repoId, checked) => {
              setSaveErrorNotice(null)
              justSavedNotice.clear()
              setSelectedProjectIds((current) =>
                checked ? [...current, repoId] : current.filter((id) => id !== repoId)
              )
            }}
            onRegisterProjects={() => {
              clearErrors()
              syncedNotice.clear()
              void registerProjects().then((result) => {
                if (!result.ok && (result.confirmed || continuation)) {
                  setSaveErrorNotice(result.reason ?? null)
                }
              })
            }}
            onPreviewFile={() => setFilePreviewOpen(true)}
            onFilePreviewOpenChange={setFilePreviewOpen}
            onSave={() => void saveDirectory()}
          />
        )}
        {draft.teamLinkPicker && <TeamLinkDialog {...draft.teamLinkPicker} />}
        {recovery.review && (
          <TeamDirectoryFilePreviewDialog
            open
            directory={recovery.review.directory}
            review={{
              exists: Boolean(recovery.review.fileId),
              onLoad: () => recovery.finishReview(true)
            }}
            onOpenChange={(next) => {
              if (!next) {
                clearErrors()
                recovery.finishReview(false)
              }
            }}
          />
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
