import type { TeamLinkChoice } from '../../../preload/api/mobile/mobile-api'
import { sameProjectSource } from './team-project-registration'
import { useAppStore } from '@/store'
import { getIntlLocale } from '@/i18n/i18n'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { useState } from 'react'
import { toast } from 'sonner'
import type { PreloadedTeamDirectory } from '../../../preload/api/team-collaboration-api'
import { sharedProjectId, type ProjectManifest } from '../../../shared/workbench/team-project'
import { Check, LoaderCircle, Plus, Save, UsersRound } from 'lucide-react'
import type { TeamDirectory, TeamDirectoryMember } from '../../../shared/team-directory'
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
import { syncTeamHosts } from './team-hosts'

const HOST_SYNC_FAILURE_REASONS = {
  conflict: '无法确认主机归属',
  preserved: '旧主机仍在使用或已变更',
  save: '保存失败'
} as const

export async function syncLoadedTeamHosts(
  loaded: boolean,
  preloadedDirectories?: PreloadedTeamDirectory[],
  directoryAlreadyChanged?: boolean
): Promise<void> {
  if (!loaded) {
    return
  }
  try {
    const result = await syncTeamHosts({ preloadedDirectories, directoryAlreadyChanged })
    if (result?.failed || result?.failedTeams) {
      const details = result.failures
        ?.slice(0, 3)
        .map(({ name, reason }) => `${name}（${HOST_SYNC_FAILURE_REASONS[reason]}）`)
        .join('、')
      const description = [
        result.failedTeams &&
          `${result.failedTeams} 个其他团队目录暂未读取，可稍后从「管理远程主机」刷新。`,
        result.failed &&
          `${result.failed} 台主机未同步${details ? `，${details}` : ''}，可在「管理远程主机」核对后重试。`
      ]
        .filter(Boolean)
        .join('')
      toast.warning('部分团队主机暂未同步', { description, duration: 8000 })
    }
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
  memberId: string,
  teamLinkDeviceId?: string
): ReturnType<typeof window.api.mobile.getRuntimePairingUrl> {
  const key = `monica.teamLink.${memberId.toLowerCase()}`
  const result = await window.api.mobile.getRuntimePairingUrl({
    teamLinkDeviceId: teamLinkDeviceId ?? localStorage.getItem(key) ?? undefined,
    rotate: false,
    reach: 'network',
    accessMode: 'team-read',
    teamBinding: {
      teamGroupId: directory.team_group_id,
      memberId
    },
    name: `${host.name ?? memberId}的团队共享链接`,
    ...(host.avatar ? { avatar: host.avatar } : {})
  })
  if (!result.available) {
    if (!result.teamLinks) {
      throw new Error(result.guidance ?? '当前主机无法生成共享地址。')
    }
    localStorage.removeItem(key)
    if (!result.teamLinks.length) {
      throw new Error('原团队链接已失效，请重新填入。')
    }
  } else if (teamLinkDeviceId) {
    localStorage.setItem(key, result.deviceId)
  }
  return result
}

export function TeamLinkDialog({
  links,
  busy,
  onClose,
  onChoose
}: {
  links: TeamLinkChoice[]
  busy: boolean
  onClose: () => void
  onChoose: (id: string) => void
}): React.JSX.Element {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <DialogContent>
        <DialogTitle>选择要复用的团队链接</DialogTitle>
        <DialogDescription>保存后只更新当前群。每条链接保留各自的成员授权。</DialogDescription>
        <div className="flex max-h-72 flex-col gap-2 overflow-auto scrollbar-sleek">
          {links.map((link) => (
            <Button
              key={link.deviceId}
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => onChoose(link.deviceId)}
            >
              {new Date(link.createdAt).toLocaleString(getIntlLocale())} · 群 {link.groupId} ·{' '}
              {link.deviceId.slice(-6)}
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function TeamSettingsFooter({
  saving,
  justSaved,
  editedLocally = false,
  pendingNotice,
  saveLabel = '保存到群空间',
  disabled,
  onPreviewFile,
  onSave
}: {
  saving: boolean
  justSaved: boolean
  editedLocally?: boolean
  pendingNotice?: string | null
  saveLabel?: string
  disabled: boolean
  onPreviewFile: () => void
  onSave: () => void
}): React.JSX.Element {
  const notice = pendingNotice ?? (editedLocally ? '有未保存的主机更改' : null)
  return (
    <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
      <div className="flex items-center gap-2">
        <Button type="button" variant="ghost" onClick={onPreviewFile}>
          预览当前目录
        </Button>
      </div>
      <div className="flex items-center gap-2.5">
        {notice && !saving ? <span className="text-xs text-muted-foreground">{notice}</span> : null}
        <Button type="button" onClick={onSave} disabled={disabled}>
          {saving ? (
            <LoaderCircle className="size-3.5 animate-spin" />
          ) : justSaved ? (
            <Check className="size-3.5" />
          ) : (
            <Save className="size-3.5" />
          )}
          {saving ? '正在写入 WeLink 群空间…' : justSaved ? '已保存到群空间' : saveLabel}
        </Button>
      </div>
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
  continuing?: boolean
  saving: boolean
  editedLocally: boolean
  canRegister: boolean
  canOpenRegister?: boolean
  onOpenRegister: () => void
  onCancelRegister: () => void
  onToggleProject: (repoId: string, checked: boolean) => void
  onRegisterProjects: () => void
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
  continuing,
  saving,
  editedLocally,
  canRegister,
  canOpenRegister,
  onOpenRegister,
  onCancelRegister,
  onToggleProject,
  onRegisterProjects
}: TeamSettingsProjectsSectionProps): React.JSX.Element {
  const [removing, setRemoving] = useState<TeamDirectory['projects'][number] | null>(null)
  const repos = useAppStore((state) => state.repos)
  const ownSources = new Map<string, number>()
  for (const entry of projects) {
    if (currentMemberId && entry.source?.member_id === currentMemberId) {
      ownSources.set(entry.repo_id, (ownSources.get(entry.repo_id) ?? 0) + 1)
    }
  }
  const multiIds = selectedProjectIds.filter((id) => manifests?.has(id))
  const sharing = projectRegisterOpen && multiIds.length > 0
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
                onClick={onRegisterProjects}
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
                确认登记
                {selectedProjectIds.length ? `（${selectedProjectIds.length}）` : ''}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onOpenRegister}
              disabled={!(canOpenRegister ?? canRegister)}
            >
              <Plus className="size-3.5" />
              登记项目
            </Button>
          )}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        登记后，群成员能在项目墙的本群分区找到项目。选中的个人项目会转为团队项目，已连接本机的成员可按权限查看。登记不上传代码。
      </p>
      {sharing && (
        <div className="space-y-1 text-xs text-muted-foreground" aria-live="polite">
          <p>多仓项目首次登记只提交项目名和仓库清单，不上传本机归档。</p>
          <p>团队成员可查看和更新项目资料。代码仓权限不变。</p>
        </div>
      )}
      {projectRegisterOpen && (
        <fieldset
          className="max-h-48 space-y-2 overflow-y-auto scrollbar-sleek rounded-md border p-3"
          disabled={busy || continuing}
        >
          <legend className="px-1 text-sm">选择本机项目</legend>

          {continuing && (
            <p className="text-sm text-muted-foreground">
              请先完成登记，或点「取消」后再修改。取消不会撤销群里已有的登记。
            </p>
          )}
          {availableProjects.length === 0 && (
            <p className="text-sm text-muted-foreground">没有可登记的本机 Git 项目。</p>
          )}
          {availableProjects.map((repo) => (
            <label key={repo.id} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={selectedProjectIds.includes(repo.id)}
                disabled={busy || continuing}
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
                  key={JSON.stringify([
                    project.repo_id,
                    project.source?.member_id,
                    project.source?.local_repo_id
                  ])}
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
                      {currentMemberId &&
                        project.source?.member_id === currentMemberId &&
                        (ownSources.get(project.repo_id) ?? 0) > 1 && (
                          <div>
                            {repos.find(
                              (repo) =>
                                repo.id === project.source?.local_repo_id &&
                                getRepoExecutionHostId(repo) === 'local'
                            )?.path || `登记编号 ${project.source.local_repo_id}`}
                          </div>
                        )}
                      {currentMemberId &&
                        project.source?.member_id === currentMemberId &&
                        onUnregister &&
                        (removing && sameProjectSource(removing, project) ? (
                          <div>
                            只取消本群这条登记，保留其他登记、本地仓库、项目组和历史。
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
                            onClick={() => setRemoving(project)}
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
  review,
  onOpenChange
}: {
  open: boolean
  directory: TeamDirectory
  review?: { exists: boolean; onLoad: () => void }
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>{review ? '群空间最新目录' : '预览当前目录'}</DialogTitle>
          <DialogDescription>
            {review
              ? review.exists
                ? '本次修改尚未确认。下方是刚从群空间读回的目录，返回后仍可编辑原稿。'
                : '群空间中未找到目录文件。返回后仍可编辑原稿。'
              : '这里显示本机当前目录，包含未保存的主机修改，不含尚未登记的勾选项目。'}
          </DialogDescription>
        </DialogHeader>
        {review && !review.exists ? null : (
          <pre className="max-h-[50vh] overflow-auto scrollbar-sleek rounded-md bg-muted p-3 text-xs">
            {JSON.stringify(directory, null, 2)}
          </pre>
        )}
        {review ? (
          <div className="flex justify-end gap-2">
            {review.exists ? (
              <Button variant="outline" onClick={review.onLoad}>
                放弃本机修改并载入最新目录
              </Button>
            ) : null}
            <Button onClick={() => onOpenChange(false)}>返回编辑</Button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
