import { useEffect, useState } from 'react'
import { sharedProjectId, type ProjectManifest } from '../../../shared/workbench/team-project'
import { Check, LoaderCircle, Plus, Save, UsersRound } from 'lucide-react'
import type { TeamDirectory, TeamDirectoryMember } from '../../../shared/team-directory'
import { cacheGeneratedRuntimePairingLink } from '@/components/settings/runtime-pairing-link-state'
import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import type { Repo } from '../../../shared/repository/repo-types'
import { formatTeamCollaborationError } from '../../../shared/team-collaboration-error'
import { notifyWorkbenchError } from './error-feedback'
import { rememberedTeamBinding, syncTeamHosts } from './team-hosts'

export async function syncLoadedTeamHosts(loaded: boolean): Promise<void> {
  if (!loaded) {
    return
  }
  try {
    await syncTeamHosts()
  } catch (cause) {
    notifyWorkbenchError(
      '团队主机同步失败',
      cause,
      formatTeamCollaborationError(cause, '稍后从「管理远程主机」刷新团队主机。')
    )
  }
}

export function TeamSettingsDialogHeader({
  showDirectoryChrome,
  switchingTeam
}: {
  showDirectoryChrome: boolean
  switchingTeam: boolean
}): React.JSX.Element {
  if (showDirectoryChrome) {
    return (
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <UsersRound className="size-4" /> 团队设置
        </DialogTitle>
        <DialogDescription className="sr-only">
          团队成员、主机和项目，来自 WeLink 群目录。
        </DialogDescription>
      </DialogHeader>
    )
  }
  return (
    <DialogHeader>
      <DialogTitle>{switchingTeam ? '修改团队' : '连接团队'}</DialogTitle>
      <DialogDescription className="sr-only">
        {switchingTeam
          ? '按名称选择新的 WeLink 群。'
          : '按名称选择 WeLink 群绑定团队，群 ID 与群空间 ID 自动获取。'}
      </DialogDescription>
    </DialogHeader>
  )
}

export async function mintTeamHostPairingLink(
  directory: TeamDirectory,
  host: TeamDirectoryMember,
  memberId: string
): Promise<{ deviceId: string; pairingUrl: string }> {
  const result = await window.api.mobile.getRuntimePairingUrl({
    // A fresh team-read link is the only link this host can safely mint.
    rotate: false,
    reach: 'network',
    accessMode: 'team-read',
    teamBinding: {
      teamGroupId: rememberedTeamBinding().groupId || directory.team_group_id,
      memberId
    },
    name: `${host.name ?? memberId}的团队共享链接`,
    ...(host.avatar ? { avatar: host.avatar } : {})
  })
  if (!result.available) {
    throw new Error(result.guidance ?? '当前主机无法生成 Orca 共享地址。')
  }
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
  return { deviceId: result.deviceId, pairingUrl: result.pairingUrl }
}

export function TeamSettingsFooter({
  saving,
  justSaved,
  disabled,
  onPreviewFile,
  onSave
}: {
  saving: boolean
  justSaved: boolean
  disabled: boolean
  onPreviewFile: () => void
  onSave: () => void
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between border-t border-border pt-2">
      <div className="flex items-center gap-1">
        <Button type="button" variant="ghost" onClick={onPreviewFile}>
          查看群空间文件
        </Button>
      </div>
      <Button type="button" onClick={onSave} disabled={disabled}>
        {saving ? (
          <LoaderCircle className="size-3.5 animate-spin" />
        ) : justSaved ? (
          <Check className="size-3.5" />
        ) : (
          <Save className="size-3.5" />
        )}
        {saving ? '正在写入 WeLink 群空间…' : justSaved ? '已保存到群空间' : '保存到群空间'}
      </Button>
    </div>
  )
}

type TeamSettingsProjectsSectionProps = {
  projects: TeamDirectory['projects']
  availableProjects: Repo[]
  manifests?: Map<string, ProjectManifest>
  currentMemberId?: string | null
  onUnregister?: (project: TeamDirectory['projects'][number]) => void
  selectedProjectIds: string[]
  projectRegisterOpen: boolean
  busy: boolean
  saving: boolean
  editedLocally: boolean
  canRegister: boolean
  onOpenRegister: () => void
  onCancelRegister: () => void
  onToggleProject: (repoId: string, checked: boolean) => void
  onRegisterProjects: (heads: ReadonlyMap<string, string | null>) => void
}

// Inspect only a selected multi-repo project's confirmed main. Opening team settings should
// neither create a local material repository nor log the user into the project service.
function useRegistrationArchives(selection: string) {
  const [attempt, retry] = useState(0)
  const [preview, setPreview] = useState<{
    selection: string
    heads: Map<string, string | null> | null
  } | null>(null)
  useEffect(() => {
    if (!selection) {
      setPreview(null)
      return
    }
    let active = true
    const ids: string[] = JSON.parse(selection)
    const inspect = async () => {
      const heads = new Map<string, string | null>()
      for (const anchorId of ids) {
        const archived = await window.api.teamCollaboration.projectMaterial({
          action: 'peek',
          anchorId
        })
        if (!active) {
          return
        }
        heads.set(anchorId, archived && Object.keys(archived.files).length ? archived.head : null)
      }
      setPreview({ selection, heads })
    }
    void inspect().catch(() => {
      if (active) {
        setPreview({ selection, heads: null })
      }
    })
    return () => {
      active = false
    }
  }, [selection, attempt])
  return {
    heads: preview?.selection === selection ? preview.heads : undefined,
    reload: () => {
      setPreview(null)
      retry((n) => n + 1)
    }
  }
}

export function TeamSettingsProjectsSection({
  projects,
  availableProjects,
  manifests,
  currentMemberId,
  onUnregister,
  selectedProjectIds,
  projectRegisterOpen,
  busy,
  saving,
  editedLocally,
  canRegister,
  onOpenRegister,
  onCancelRegister,
  onToggleProject,
  onRegisterProjects
}: TeamSettingsProjectsSectionProps): React.JSX.Element {
  const [removing, setRemoving] = useState<string | null>(null)
  const multiIds = selectedProjectIds.filter((id) => manifests?.has(id))
  const sharing = projectRegisterOpen && multiIds.length > 0
  const { heads, reload } = useRegistrationArchives(sharing ? JSON.stringify(multiIds) : '')
  const archived = heads && Array.from(heads.values()).some(Boolean)
  return (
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
                onClick={onCancelRegister}
                disabled={busy}
              >
                取消
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => onRegisterProjects(heads ?? new Map())}
                disabled={
                  busy ||
                  editedLocally ||
                  (sharing && !heads) ||
                  !availableProjects.some((repo) => selectedProjectIds.includes(repo.id))
                }
              >
                {saving ? (
                  <LoaderCircle className="size-3.5 animate-spin" />
                ) : (
                  <Plus className="size-3.5" />
                )}
                {sharing ? '登记并共享' : '添加'}
                {selectedProjectIds.length ? `（${selectedProjectIds.length}）` : ''}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onOpenRegister}
              disabled={!canRegister}
            >
              <Plus className="size-3.5" />
              登记项目
            </Button>
          )}
        </div>
      </div>
      {sharing && (
        <div className="space-y-1 text-xs text-muted-foreground" aria-live="polite">
          {heads === null ? (
            <div>
              无法核对本机归档。
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={reload}>
                重试
              </Button>
            </div>
          ) : !heads ? (
            '正在核对本机归档…'
          ) : (
            <>
              <p>
                {archived
                  ? '首次共享或中断后重试会发布仓库清单和本机全部归档，包括项目信息、里程碑、计划与验收。工作稿不会共享。'
                  : '首次共享只发布仓库清单，不含业务代码。'}
                重新登记沿用原地址和正式资料。
              </p>
              <p>拿到项目地址的 W3 用户均可查看，只有创建人可以修改。代码仓权限不变。</p>
            </>
          )}
        </div>
      )}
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
                onCheckedChange={(checked) => onToggleProject(repo.id, Boolean(checked))}
              />
              <span className="truncate">{repo.displayName}</span>
              {manifests?.has(repo.id) && (
                <small className="text-muted-foreground">
                  {manifests.get(repo.id)?.repositories.join('、')}
                </small>
              )}
            </label>
          ))}
        </fieldset>
      )}
      {projects.length === 0 ? (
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
              {projects.map((project) => (
                <tr
                  key={project.source ? JSON.stringify(project.source) : project.repo_id}
                  className="border-b border-border/60 last:border-b-0"
                >
                  <td className="px-2 py-2.5">
                    <div className="text-[13px] font-semibold">
                      {project.name ?? project.repo_id}
                    </div>
                    <div className="mt-0.5 break-all text-xs text-muted-foreground">
                      {sharedProjectId(project.repo_id)
                        ? '多仓项目'
                        : (project.repository ?? project.repo_id)}
                      {sharedProjectId(project.repo_id) &&
                        currentMemberId &&
                        project.source?.member_id === currentMemberId &&
                        onUnregister &&
                        (removing === project.repo_id ? (
                          <div>
                            只撤下团队墙入口，原地址和历史保留。
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={!canRegister}
                              onClick={() => setRemoving(null)}
                            >
                              返回
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={!canRegister}
                              onClick={() => {
                                setRemoving(null)
                                onUnregister(project)
                              }}
                            >
                              确认取消登记
                            </Button>
                          </div>
                        ) : (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={!canRegister}
                            onClick={() => setRemoving(project.repo_id)}
                          >
                            取消登记
                          </Button>
                        ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export function TeamDirectoryFilePreviewDialog({
  open,
  directory,
  onOpenChange
}: {
  open: boolean
  directory: TeamDirectory
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>团队目录文件</DialogTitle>
          <DialogDescription className="sr-only">
            当前团队目录将写入群空间的内容。
          </DialogDescription>
        </DialogHeader>
        <pre className="max-h-[50vh] overflow-auto scrollbar-sleek rounded-md bg-muted p-3 text-xs">
          {JSON.stringify(directory, null, 2)}
        </pre>
      </DialogContent>
    </Dialog>
  )
}
