import { resumeProjectIssue, cancelProjectIssue } from './shared-project-issue-return'
import { useState, useRef } from 'react'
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
import { type Loaded, acceptanceView } from './shared-project-data'
import { SharedProjectTasks } from './SharedProjectTasks'
import { ProjectVersionEditor, type EditTarget } from './ProjectVersionEditor'
import { ReadonlyMaterialSections, type ViewState } from './version-cycle/ReadonlyMaterialSections'
import { continueProjectWork } from './continue-project-work'
import { notifyWorkbenchError } from './error-feedback'

import { initialProjectLinks } from './shared-project-versions'
export function SharedProjectDetail({
  data,
  embedded,
  owner,
  current,
  reload,
  linking,
  focus,
  close,
  save
}: {
  embedded?: boolean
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
  const [view, setView] = useState<ViewState | null>(null)
  const [target, setTarget] = useState(focus)
  const [link, setLink] = useState(linking)
  const draftVersion = localStorage.getItem(`bw.project.draft.${data.project.associationKey}`)
  const [editor, setEditor] = useState<EditTarget>()
  const [updating, setUpdating] = useState(false)
  const additions =
    owner && current
      ? current.repositories.filter((item) => !data.manifest.repositories.includes(item))
      : []
  const personal = data.project.id.startsWith('local:')
  const writable = owner && current && !additions.length
  const sequence = useRef(0)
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
  const title = editor ? editor.title : link ? '关联本地代码仓' : data.project.name
  const description = link
    ? '仅影响本机。解除关联会保留代码和工作区。'
    : personal
      ? '资料保存在本机。登记到团队后，成员可查看已归档的内容。'
      : '拿到地址的 W3 用户可查看正式资料。'
  const content = (
    <>
      {editor && owner && current ? (
        <ProjectVersionEditor
          anchorId={owner}
          manifest={current}
          target={editor}
          back={() => setEditor(undefined)}
          done={() => {
            setEditor(undefined)
            reload()
          }}
          close={close}
        />
      ) : link ? (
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
              resumeProjectIssue(data.project.id, selected, close)
              setSelection(selected)
              setLink(false)
            }}
          >
            {!hasPrevious || Object.values(selection).some(Boolean) ? '确认关联' : '解除本机关联'}
          </Button>
        </>
      ) : view ? (
        <>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              sequence.current++
              setView(null)
            }}
          >
            返回项目总览
          </Button>
          <ReadonlyMaterialSections state={view} scope={null} sharedProject />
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
          {data.charter && (
            <div className="space-y-1 text-sm">
              <strong>{data.charter.name}</strong> {data.charter.owner}
              <p>{data.charter.brief}</p>
              <p className="text-muted-foreground">{data.charter.opportunity}</p>
            </div>
          )}
          {writable && (
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={() => setEditor({ data, workflow: 'plan', title: '新建版本' })}
              >
                新建版本
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setEditor({ data, workflow: 'charter', title: '项目名片' })}
              >
                项目名片
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setEditor({ data, workflow: 'milestones', title: '里程碑' })}
              >
                里程碑
              </Button>
            </div>
          )}
          {writable &&
            draftVersion &&
            !data.plans.some((plan) => plan.version === draftVersion) && (
              <div className="flex items-center justify-between gap-2 rounded-md bg-muted p-3 text-sm">
                <span>{draftVersion} · 本机工作稿</span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setEditor({
                      data,
                      workflow: 'plan',
                      version: draftVersion,
                      title: `${draftVersion} · 编辑计划`
                    })
                  }
                >
                  继续编辑
                </Button>
              </div>
            )}
          {data.milestones.map((item) => (
            <p className="text-sm text-muted-foreground" key={item.id}>
              {item.date ?? item.month} · {item.outcome}
            </p>
          ))}
          {data.plans.length === 0 && <p className="text-sm text-muted-foreground">尚无正式版本</p>}
          {data.plans.map((plan, index) => (
            <div key={plan.version} className="space-y-2 border-t border-border pt-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="mr-auto">{plan.version}</strong>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setView({
                      kind: 'plan',
                      document: plan,
                      sourceCommit:
                        data.project.fileRevisions?.[`.bw/planning/${plan.version}/data.json`]
                          ?.revision ?? data.revision,
                      committedAt:
                        data.project.fileRevisions?.[`.bw/planning/${plan.version}/data.json`]
                          ?.publishedAt ??
                        data.project.publishedAt ??
                        ''
                    })
                  }
                >
                  查看计划
                </Button>
                {data.files[`.bw/planning/${plan.version}/acceptance.json`] && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const token = ++sequence.current
                      setView({ kind: 'loading' })
                      void acceptanceView(data, plan.version).then(
                        (result) =>
                          setView((old) =>
                            sequence.current === token && old?.kind === 'loading' ? result : old
                          ),
                        () =>
                          setView((old) =>
                            sequence.current === token && old?.kind === 'loading'
                              ? {
                                  kind: 'missing',
                                  message: '无法核对验收时的计划，请刷新后重试。'
                                }
                              : old
                          )
                      )
                    }}
                  >
                    查看验收
                  </Button>
                )}
                {writable && (
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setEditor({
                          data,
                          workflow: 'plan',
                          title: `${plan.version} · 编辑计划`,
                          version: plan.version
                        })
                      }
                    >
                      编辑计划
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setEditor({
                          data,
                          workflow: 'acceptance',
                          title: `${plan.version} · 版本验收`,
                          version: plan.version
                        })
                      }
                    >
                      开展验收
                    </Button>
                  </>
                )}
              </div>
              {plan.goals.map((goal) => (
                <p key={goal.goalId}>
                  {goal.goalId}　{goal.title}
                </p>
              ))}
              <SharedProjectTasks
                deferred={index > 0}
                projectId={data.project.id}
                plan={plan}
                onLink={(identity) => {
                  setTarget(identity)
                  setLink(true)
                }}
                onOpen={close}
              />
            </div>
          ))}
          {rows.map(({ identity, choices }) => {
            const repo = choices.find((item) => selection[identity] === item.id)
            return (
              <div key={identity} className="flex items-center justify-between gap-2 text-sm">
                <span className="break-all">{identity}</span>
                {repo && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void continueProjectWork(repo).catch((cause) =>
                        notifyWorkbenchError('无法打开代码仓', cause, '请检查本机仓库。')
                      )
                    }
                  >
                    打开工作区
                  </Button>
                )}
              </div>
            )
          })}
          {(!personal || rows.some((row) => !selection[row.identity])) && (
            <Button
              variant="outline"
              onClick={() => {
                cancelProjectIssue(data.project.id)
                setTarget(undefined)
                setLink(true)
              }}
            >
              关联本地代码仓
            </Button>
          )}
        </>
      )}
    </>
  )
  if (embedded) {
    return (
      <div className="grid min-w-0 gap-4">
        <h1 className="text-xl font-semibold">{title}</h1>
        <p className="text-sm text-muted-foreground">{description}</p>
        {link && (
          <Button
            variant="ghost"
            className="justify-self-start"
            onClick={() => {
              cancelProjectIssue(data.project.id)
              setSelection(
                initialProjectLinks(
                  data.project.associationKey,
                  owner,
                  data.manifest.repositories,
                  repos
                )
              )
              setTarget(undefined)
              setLink(false)
            }}
          >
            返回项目总览
          </Button>
        )}
        {content}
      </div>
    )
  }
  return (
    <Dialog
      open={!adding}
      onOpenChange={(open) => {
        if (!open && useAppStore.getState().activeModal !== 'add-repo') {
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
