import { resumeProjectIssue, cancelProjectIssue } from './shared-project-issue-return'
import { useState } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import {
  createCloneEntryRequest,
  launchAddProjectMenuAction
} from '@/components/sidebar/project-admission/menu/launch-add-project-menu-action'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { projectRepositoryKey, type ProjectManifest } from '../../../shared/workbench/team-project'
import type { Loaded } from './shared-project-data'
import { notifyWorkbenchError } from './error-feedback'

import { initialProjectLinks } from './shared-project-versions'
export function ProjectRepositoriesDialog({
  data,

  owner,
  current,
  reload,
  linking,
  focus,
  close,
  save
}: {
  owner?: string
  current?: ProjectManifest
  reload: () => void
  data: Loaded
  save: () => void
  focus?: string
  linking: boolean
  close: () => void
}) {
  const repos = useAppStore((state) => state.repos)
  const key = `bw.linked.${data.project.associationKey}`
  const [selection, setSelection] = useState(() =>
    initialProjectLinks(data.project.associationKey, owner, data.manifest.repositories, repos)
  )
  const target = focus
  const [updating, setUpdating] = useState(false)
  const additions =
    owner && current
      ? current.repositories.filter((item) => !data.manifest.repositories.includes(item))
      : []
  const adding = useAppStore((state) => state.activeModal === 'add-repo')
  const hasPrevious = Object.values(
    initialProjectLinks(data.project.associationKey, owner, data.manifest.repositories, repos)
  ).some(Boolean)
  const local = repos.filter(
    (repo) => getRepoExecutionHostId(repo) === 'local' && repo.kind !== 'folder'
  )
  // Only the standard GitHub HTTPS route is recoverable from a normalized key.
  const cloneUrl = (identity: string) =>
    /^github\.com\/[\w.-]+\/[\w.-]+$/i.test(identity) ? `https://${identity}.git` : undefined
  const add = (identity: string, action: 'browse' | 'clone') => {
    void launchAddProjectMenuAction({
      action,
      hostId: 'local',
      onOpenEntryRequest: (request) => {
        const entryRequest =
          action === 'clone' ? createCloneEntryRequest('local', cloneUrl(identity)) : request
        useAppStore.getState().openModal('add-repo', {
          stayOnProjectWall: true,
          entryRequest,
          repoGroupTarget: {
            hostId: 'local',
            label: identity,
            onRepositoryAdded: async (repoId: string, hostId?: string) => {
              const repo = useAppStore
                .getState()
                .repos.find(
                  (item) => item.id === repoId && getRepoExecutionHostId(item) === 'local'
                )
              if (
                (hostId && hostId !== 'local') ||
                !repo ||
                projectRepositoryKey(repo) !== identity
              ) {
                toast.error('已添加仓库，但仓库身份与目标不一致。请重新选择。')
                return
              }
              setSelection((old) => ({ ...old, [identity]: repoId }))
            }
          }
        })
      }
    }).catch((cause) => notifyWorkbenchError('无法添加仓库', cause, '请重试。'))
  }
  const rows = data.manifest.repositories.map((identity) => ({
    identity,
    choices: local.filter((repo) => projectRepositoryKey(repo) === identity)
  }))
  rows.sort((a, b) => Number(b.identity === target) - Number(a.identity === target))
  const title = linking ? '关联本地代码仓' : '更新仓库清单'
  const description = linking
    ? '仅影响本机。解除关联会保留代码和工作区。'
    : '拿到地址的 W3 用户可查看正式资料。'
  const content = linking ? (
    <>
      {rows.map(({ identity, choices }) => (
        <div
          key={identity}
          className={identity === target ? 'space-y-1 rounded-md bg-muted p-3' : 'space-y-1'}
        >
          <div className="flex items-center justify-between gap-2 break-all">
            {identity}
            {!choices.length && (
              <div className="flex gap-1 shrink-0">
                <Button variant="ghost" size="sm" onClick={() => add(identity, 'browse')}>
                  打开已有仓库
                </Button>
                <Button variant="outline" size="sm" onClick={() => add(identity, 'clone')}>
                  {cloneUrl(identity) ? '克隆到本机' : '填写克隆地址'}
                </Button>
              </div>
            )}
          </div>
          {choices.map((repo) => (
            <label key={repo.id} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={selection[identity] === repo.id}
                onCheckedChange={(checked) =>
                  setSelection((old) => ({ ...old, [identity]: checked ? repo.id : '' }))
                }
              />
              <span className="break-all">{repo.path}</span>
            </label>
          ))}
        </div>
      ))}
      <Button
        disabled={!hasPrevious && !Object.values(selection).some(Boolean)}
        onClick={() => {
          const selected = Object.fromEntries(
            rows
              .filter(({ identity, choices }) =>
                choices.some((repo) => repo.id === selection[identity])
              )
              .map(({ identity }) => [identity, selection[identity]])
          )
          localStorage.setItem(key, JSON.stringify(selected))
          save()
          resumeProjectIssue(data.project.id, selected, () => {})
          close()
        }}
      >
        {!hasPrevious || Object.values(selection).some(Boolean) ? '确认关联' : '解除本机关联'}
      </Button>
    </>
  ) : (
    <>
      {owner && current && additions.length > 0 && (
        <div className="rounded-lg border p-3 text-sm space-y-2">
          <strong>新增 {additions.length} 个代码仓</strong>
          {additions.map((item) => (
            <p className="break-all text-muted-foreground" key={item}>
              {item}
            </p>
          ))}
          <p>确认后成员可在原项目中看到这些仓库，已有版本和关联保持不变。</p>
          <Button
            size="sm"
            disabled={updating}
            onClick={() => {
              setUpdating(true)
              void window.api.teamCollaboration
                .project({
                  action: 'update',
                  id: data.project.id,
                  anchorId: owner,
                  manifest: current,
                  base: data.revision
                })
                .then(
                  () => {
                    toast.success('团队仓库清单已更新')
                    reload()
                    close()
                  },
                  (cause) => notifyWorkbenchError('更新失败', cause, '请刷新后再试。')
                )
                .finally(() => setUpdating(false))
            }}
          >
            {updating ? '正在更新…' : '确认更新团队清单'}
          </Button>
        </div>
      )}
      {!additions.length && <p>当前仓库清单已同步。</p>}
    </>
  )
  return (
    <Dialog
      open={!adding}
      onOpenChange={(open) => {
        if (!open && useAppStore.getState().activeModal !== 'add-repo') {
          cancelProjectIssue(data.project.id)
          close()
        }
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <div className="grid min-w-0 gap-4 max-h-[75vh] overflow-y-auto scrollbar-sleek">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
          {content}
        </div>
      </DialogContent>
    </Dialog>
  )
}
