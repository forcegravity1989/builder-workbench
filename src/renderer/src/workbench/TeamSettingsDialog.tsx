import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, Plus, Save, UsersRound, X } from 'lucide-react'
import type { TeamDirectory } from '../../../shared/team-directory'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Checkbox } from '@/components/ui/checkbox'
import { useAppStore } from '@/store'
import { cacheGeneratedRuntimePairingLink } from '@/components/settings/runtime-pairing-link-state'
import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'
import { isPlaceholderTeamName, normalizeTeamName } from '../../../shared/team-name'
import { TeamBindingForm, TeamDirectoryReadFailure } from './TeamBindingForm'
import { TeamSettingsMembers } from './TeamSettingsMembers'
import { TeamDirectoryFilePreviewDialog, TeamSettingsIdentity } from './TeamSettingsIdentity'
import { logWorkbenchError, notifyWorkbenchError } from './error-feedback'
import {
  hasTeamBinding,
  notifyTeamDirectoryChanged,
  rememberAdditionalTeamBinding,
  rememberedTeamBinding,
  rememberedTeamBindingName,
  rememberedTeamBindings,
  rememberTeamBinding,
  rememberTeamBindingName,
  syncTeamHosts,
  type TeamBinding
} from './team-hosts'
import { availableTeamProjects, writeTeamProjectRegistrations } from './team-project-registration'
import type { TeamBindingSelection } from './use-team-group-picker'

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
  // The group the binding form is offering to switch to; both IDs come from the
  // picker rather than from two hand-typed fields.
  const [pendingSelections, setPendingSelections] = useState<TeamBindingSelection[]>([])
  const [savedBinding, setSavedBinding] = useState(binding)
  const [multiple] = useState(() => !hasTeamBinding())
  const [bindingTeams, setBindingTeams] = useState(false)
  const [directory, setDirectory] = useState<TeamDirectory | null>(null)
  const [directoryBase, setDirectoryBase] = useState<string | null>(null)
  const [currentMemberId, setCurrentMemberId] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [generatingHostId, setGeneratingHostId] = useState<string | null>(null)
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([])
  const [projectRegisterOpen, setProjectRegisterOpen] = useState(false)
  const [filePreviewOpen, setFilePreviewOpen] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [switchingTeam, setSwitchingTeam] = useState(false)
  const [switchFailed, setSwitchFailed] = useState(false)
  const reading = useRef(false)
  const switchButton = useRef<HTMLButtonElement>(null)
  const restoreSwitchFocus = useRef(false)
  const repos = useAppStore((state) => state.repos)
  // The team.json the visible draft was read from; saving refuses to overwrite a newer one.
  const directoryFileIdRef = useRef<string | null | undefined>(undefined)
  const editedLocally = Boolean(directory && JSON.stringify(directory) !== directoryBase)
  const primary = rememberedTeamBinding()
  const busy = loading || saving || bindingTeams || generatingHostId !== null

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
    setSwitchingTeam(true)
  }

  const closeDialog = (): void => {
    if (busy || reading.current) {
      return
    }
    if (switchingTeam) {
      cancelSwitch()
    } else {
      onOpenChange(false)
    }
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

  async function syncLoadedTeamHosts(loaded: boolean): Promise<void> {
    if (!loaded) {
      return
    }
    try {
      await syncTeamHosts()
    } catch (cause) {
      notifyWorkbenchError('团队主机同步失败', cause, '稍后从「管理远程主机」刷新团队主机。')
    }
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
    setLoading(true)
    setLoadFailed(false)
    setSwitchFailed(false)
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
        setSavedBinding(next)
      } else if (resolvedName && rememberTeamBindingName(nextGroupId, nextSpaceId, resolvedName)) {
        setSavedBinding((current) =>
          current?.groupId === nextGroupId && current.spaceId === nextSpaceId
            ? { ...current, name: resolvedName }
            : current
        )
      }
      setDirectory(result.directory)
      setDirectoryBase(JSON.stringify(result.directory))
      directoryFileIdRef.current = result.fileId
      setCurrentMemberId(result.currentMemberId)
      if (operation === 'switch') {
        setSelectedProjectIds([])
        setProjectRegisterOpen(false)
        cancelSwitch()
      }
      return true
    } catch (cause) {
      if (operation === 'switch') {
        logWorkbenchError('团队切换读取失败', cause)
        setLoadFailed(true)
        setSwitchFailed(true)
        return false
      }
      setLoadFailed(true)
      notifyWorkbenchError(
        '团队目录读取失败',
        cause,
        hasTeamBinding() ? '检查 WeLink 连接后重试。' : '检查 WeLink 连接，再重新选择 WeLink 群。'
      )
      return false
    } finally {
      reading.current = false
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!open) {
      return
    }
    if (binding) {
      void loadDirectory(binding.groupId, binding.spaceId).then(syncLoadedTeamHosts)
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
    try {
      const written = await window.api.teamCollaboration.writeDirectory(
        directory,
        directoryFileIdRef.current
      )
      directoryFileIdRef.current = written.fileId
      setDirectoryBase(JSON.stringify(directory))
      notifyTeamDirectoryChanged()
      void syncLoadedTeamHosts(true)
    } catch (cause) {
      notifyWorkbenchError('团队目录未保存', cause, '修改已保留；若接口限流，稍后再保存。')
    } finally {
      setSaving(false)
    }
  }

  const generateHostAddress = async (memberId: string): Promise<void> => {
    const host = directory?.hosts.find((candidate) => candidate.member_id === memberId)
    if (!directory?.team_group_id || currentMemberId !== memberId || !host) {
      return
    }
    setGeneratingHostId(memberId)
    try {
      const result = await window.api.mobile.getRuntimePairingUrl({
        // A fresh team-read link is the only link this host can safely mint.
        // The link is written to the team directory; this host must never
        // verify its own pairing code as a remote environment.
        rotate: false,
        reach: 'network',
        accessMode: 'team-read',
        teamBinding: {
          teamGroupId: rememberedTeamBinding().groupId || directory.team_group_id,
          memberId
        },
        // Members connect under their own names; this name only labels the link until they do.
        name: `${host.name ?? memberId}的团队共享链接`,
        ...(host.avatar ? { avatar: host.avatar } : {})
      })
      if (!result.available) {
        throw new Error(result.guidance ?? '当前主机无法生成 Orca 共享地址。')
      }
      // The “共享此主机” page recalls the link from this reference, so the full link stays visible.
      const offer = parsePairingCode(result.pairingUrl)
      if (offer) {
        cacheGeneratedRuntimePairingLink({
          address: offer.endpoint,
          intent: 'another',
          pairingUrl: result.pairingUrl,
          webClientUrl: result.webClientUrl,
          deviceId: result.deviceId
        })
      }
      setDirectory((current) =>
        current
          ? {
              ...current,
              hosts: current.hosts.map((host) =>
                host.member_id === memberId
                  ? { ...host, host_id: result.deviceId, orca_endpoint: result.pairingUrl }
                  : host
              )
            }
          : current
      )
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
      setDirectory(confirmed.directory)
      setDirectoryBase(JSON.stringify(confirmed.directory))
      notifyTeamDirectoryChanged()
      for (const repo of selected) {
        if (repo.projectVisibility !== 'team') {
          const updated = await useAppStore
            .getState()
            .updateRepo(repo.id, { projectVisibility: 'team' }, { hostId: 'local' })
          if (!updated) {
            throw new Error('群目录已保存，但本机项目类型未更新。')
          }
        }
      }
      setSelectedProjectIds([])
      setProjectRegisterOpen(false)
    } catch (cause) {
      notifyWorkbenchError('登记项目未完成', cause, '保留了可重试的项目，请重试。')
    } finally {
      setSaving(false)
    }
  }

  const hasSavedBinding = Boolean(savedBinding)
  const checkingBinding = !directory && !loadFailed && hasSavedBinding
  const savedDirectoryFailed = !directory && loadFailed && hasSavedBinding && !switchingTeam
  const showSpinner = !directory && Boolean(savedBinding) && (loading || checkingBinding)
  const showDirectoryChrome =
    !switchingTeam && (Boolean(directory) || checkingBinding || savedDirectoryFailed)
  return (
    <Dialog open={open} onOpenChange={(next) => !next && closeDialog()}>
      <DialogContent
        showCloseButton={false}
        className={showDirectoryChrome ? 'gap-3 sm:max-w-[920px]' : 'sm:max-w-[520px]'}
      >
        {showDirectoryChrome ? (
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UsersRound className="size-4" /> 团队设置
            </DialogTitle>
            <DialogDescription className="sr-only">
              团队成员、主机和项目，来自 WeLink 群目录。
            </DialogDescription>
          </DialogHeader>
        ) : (
          <DialogHeader>
            <DialogTitle>{switchingTeam ? '修改团队' : '连接团队'}</DialogTitle>
            <DialogDescription className="sr-only">
              {switchingTeam
                ? '按名称选择新的 WeLink 群。'
                : '按名称选择 WeLink 群绑定团队，群 ID 与群空间 ID 自动获取。'}
            </DialogDescription>
          </DialogHeader>
        )}
        {showSpinner ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground">
            <LoaderCircle className="size-5 animate-spin" aria-label="正在读取团队目录" />
          </div>
        ) : savedDirectoryFailed && savedBinding ? (
          <TeamDirectoryReadFailure
            switchButtonRef={switchButton}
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
            onCancel={cancelSwitch}
            onSubmit={() => void enterTeam()}
          />
        ) : (
          <>
            <TeamSettingsIdentity
              binding={savedBinding ?? primary}
              directory={directory}
              editButtonRef={switchButton}
              busy={busy}
              onEdit={beginSwitch}
            />
            <div className="max-h-[58vh] space-y-3 overflow-y-auto scrollbar-sleek px-0.5">
              <TeamSettingsMembers
                hosts={directory.hosts}
                currentMemberId={currentMemberId}
                loading={loading}
                disabled={busy}
                generatingHostId={generatingHostId}
                onRefresh={refreshDirectory}
                onEndpointChange={(memberId, endpoint) => {
                  setDirectory((current) =>
                    current
                      ? {
                          ...current,
                          hosts: current.hosts.map((candidate) =>
                            candidate.member_id === memberId
                              ? { ...candidate, orca_endpoint: endpoint || undefined }
                              : candidate
                          )
                        }
                      : current
                  )
                }}
                onGenerateHostAddress={(memberId) => void generateHostAddress(memberId)}
              />
              <section className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-medium">团队项目</h3>
                  <div className="flex items-center gap-2">
                    {projectRegisterOpen ? (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setSelectedProjectIds([])
                            setProjectRegisterOpen(false)
                          }}
                          disabled={busy}
                        >
                          取消
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => void registerProjects()}
                          disabled={
                            busy ||
                            editedLocally ||
                            !availableProjects.some((repo) => selectedProjectIds.includes(repo.id))
                          }
                        >
                          {saving ? (
                            <LoaderCircle className="size-3.5 animate-spin" />
                          ) : (
                            <Plus className="size-3.5" />
                          )}
                          添加{selectedProjectIds.length ? `（${selectedProjectIds.length}）` : ''}
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setProjectRegisterOpen(true)}
                        disabled={busy || !currentMemberId || loadFailed || editedLocally}
                      >
                        <Plus className="size-3.5" />
                        登记项目
                      </Button>
                    )}
                  </div>
                </div>
                {projectRegisterOpen && (
                  <fieldset
                    className="max-h-48 space-y-2 overflow-y-auto scrollbar-sleek rounded-md border p-3"
                    disabled={busy}
                  >
                    <legend className="px-1 text-sm">选择本机项目</legend>
                    {availableProjects.length === 0 && (
                      <p className="text-sm text-muted-foreground">没有可登记的本机 Git 项目。</p>
                    )}
                    {availableProjects.map((repo) => (
                      <label key={repo.id} className="flex items-center gap-2 text-sm">
                        <Checkbox
                          checked={selectedProjectIds.includes(repo.id)}
                          disabled={busy}
                          onCheckedChange={(checked) =>
                            setSelectedProjectIds((current) =>
                              checked
                                ? [...current, repo.id]
                                : current.filter((id) => id !== repo.id)
                            )
                          }
                        />
                        <span className="truncate">{repo.displayName}</span>
                      </label>
                    ))}
                  </fieldset>
                )}
                {directory.projects.length === 0 ? (
                  <p className="text-sm text-muted-foreground">群空间还没有登记团队项目。</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full table-fixed text-sm" aria-label="团队项目目录">
                      <thead className="border-b border-border text-left text-xs text-muted-foreground">
                        <tr>
                          <th className="px-2 py-2 font-medium">团队项目</th>
                        </tr>
                      </thead>
                      <tbody>
                        {directory.projects.map((project) => (
                          <tr
                            key={project.source ? JSON.stringify(project.source) : project.repo_id}
                            className="border-b border-border/60 last:border-b-0"
                          >
                            <td className="px-2 py-2.5">
                              <div className="text-[13px] font-semibold">
                                {project.name ?? project.repo_id}
                              </div>
                              <div className="mt-0.5 break-all text-xs text-muted-foreground">
                                {project.repository ?? project.repo_id}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
            <div className="flex items-center justify-between border-t border-border pt-2">
              <div className="flex items-center gap-1">
                <Button type="button" variant="ghost" onClick={() => setFilePreviewOpen(true)}>
                  查看群空间文件
                </Button>
              </div>
              <Button
                type="button"
                onClick={() => void saveDirectory()}
                disabled={busy || loadFailed || !currentMemberId}
              >
                {saving ? (
                  <LoaderCircle className="size-3.5 animate-spin" />
                ) : (
                  <Save className="size-3.5" />
                )}
                保存到群空间
              </Button>
            </div>
            <TeamDirectoryFilePreviewDialog
              open={filePreviewOpen}
              onOpenChange={setFilePreviewOpen}
              directory={directory}
            />
          </>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="absolute top-4 right-4"
          onClick={closeDialog}
          disabled={busy}
          aria-label={switchingTeam ? '取消修改团队' : '关闭团队设置'}
        >
          <X className="size-4" />
        </Button>
      </DialogContent>
    </Dialog>
  )
}
