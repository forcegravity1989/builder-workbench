import type { Repo } from '../../../shared/repository/repo-types'
import { useEffect, useState, useRef, type ReactNode } from 'react'
import { Copy, FolderGit2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import {
  createCloneEntryRequest,
  launchAddProjectMenuAction
} from '@/components/sidebar/project-admission/menu/launch-add-project-menu-action'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import {
  nativeProjectManifest,
  projectRepositoryKey,
  projectPrefix,
  type ProjectManifest,
  type PublishedProject
} from '../../../shared/workbench/team-project'
import {
  PlanningMaterialSchema,
  AcceptanceMaterialSchema
} from '../../../shared/workbench/version-material'
import {
  MILESTONES_PATH,
  MilestoneMaterialSchema
} from '../../../shared/workbench/project-milestones'
import { compareMaterialVersions } from '../../../shared/workbench/version-catalog'
import { WorkbenchIconButton } from './WorkbenchIconButton'
import { ReadonlyMaterialSections, type ViewState } from './version-cycle/ReadonlyMaterialSections'
import { continueProjectWork } from './continue-project-work'
import { notifyWorkbenchError } from './error-feedback'
import type { WallCardMode } from './ProjectWallCard'

type Linked = Record<string, string>
function associations(key: string): Linked {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {}
    }
    const result: Linked = {}
    for (const [identity, id] of Object.entries(value)) {
      if (typeof id === 'string') {
        result[identity] = id
      }
    }
    return result
  } catch {
    return {}
  }
}

function decode(project: PublishedProject) {
  if (!project.files || !project.revision) {
    throw new Error('项目登记尚未完成，请由创建人继续登记。')
  }
  const files = project.files
  const manifest: ProjectManifest = JSON.parse(files['.bw/repositories.json'])
  const milestones = files[MILESTONES_PATH]
    ? MilestoneMaterialSchema.parse(JSON.parse(files[MILESTONES_PATH])).milestones
    : []
  const plans = Object.keys(files)
    .filter((path) => /^\.bw\/planning\/[^/]+\/data\.json$/.test(path))
    .map((path) => {
      const plan = PlanningMaterialSchema.parse(JSON.parse(files[path]))
      if (plan.version !== path.split('/')[2]) {
        throw new Error('版本与计划不一致。')
      }
      return plan
    })
    .sort((a, b) => compareMaterialVersions(b.version, a.version))
  return { project, manifest, milestones, plans, files, revision: project.revision }
}
type Loaded = ReturnType<typeof decode>

async function acceptanceView(data: Loaded, version: string): Promise<ViewState> {
  const document = AcceptanceMaterialSchema.parse(
    JSON.parse(data.files[`.bw/planning/${version}/acceptance.json`])
  )
  const ref = document.planRef
  if (ref.kind !== 'committed' || document.version !== version) {
    throw new Error('缺少正式计划引用。')
  }
  const pinned = await window.api.teamCollaboration.project({
    action: 'read',
    id: data.project.id,
    revision: ref.sourceCommit
  })
  const raw = pinned.files?.[`.bw/planning/${version}/data.json`]
  if (!raw || pinned.associationKey !== data.project.associationKey) {
    throw new Error('无法读取验收时的计划。')
  }
  const fingerprint = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))
  const revision = `sha256:${Array.from(new Uint8Array(fingerprint), (n) =>
    n.toString(16).padStart(2, '0')
  ).join('')}`
  const plan = PlanningMaterialSchema.parse(JSON.parse(raw))
  if (revision !== ref.revision || plan.cycleId !== ref.cycleId || plan.version !== version) {
    throw new Error('验收与原计划不一致。')
  }
  return { kind: 'acceptance', document, plan, sourceCommit: data.revision }
}

function SharedProjectDetail({
  data,
  linking,
  close,
  save
}: {
  data: Loaded
  save: () => void
  linking: boolean
  close: () => void
}) {
  const repos = useAppStore((state) => state.repos)
  const key = `bw.linked.${data.project.associationKey}`
  const [selection, setSelection] = useState(() => associations(key))
  const [view, setView] = useState<ViewState | null>(null)
  const [link, setLink] = useState(linking)
  const sequence = useRef(0)
  const adding = useAppStore((state) => state.activeModal === 'add-repo')
  const hasPrevious = Object.values(associations(key)).some(Boolean)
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
        <div className="grid gap-4 max-h-[75vh] overflow-y-auto scrollbar-sleek">
          <DialogTitle>{link ? '关联本地代码仓' : data.project.name}</DialogTitle>
          <DialogDescription>
            {link
              ? '仅影响本机。解除关联会保留代码和工作区。'
              : '拿到地址的 W3 用户可查看正式资料。'}
          </DialogDescription>
          {link ? (
            <>
              {rows.map(({ identity, choices }) => (
                <div key={identity} className="space-y-1">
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
                  setSelection(selected)
                  setLink(false)
                }}
              >
                {!hasPrevious || Object.values(selection).some(Boolean)
                  ? '确认关联'
                  : '解除本机关联'}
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
              {data.milestones.map((item) => (
                <p key={item.id}>
                  {item.date ?? item.month} · {item.outcome}
                </p>
              ))}
              {data.plans.length === 0 && (
                <p className="text-sm text-muted-foreground">尚无正式版本</p>
              )}
              {data.plans.map((plan) => (
                <div key={plan.version} className="space-y-2">
                  <div className="flex items-center gap-2">
                    <strong>{plan.version}</strong>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setView({
                          kind: 'plan',
                          document: plan,
                          sourceCommit: data.revision,
                          committedAt: data.project.publishedAt ?? ''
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
                  </div>
                  {plan.goals.map((goal) => (
                    <p key={goal.goalId}>
                      {goal.goalId}　{goal.title}
                    </p>
                  ))}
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
              <Button variant="outline" onClick={() => setLink(true)}>
                关联本地代码仓
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function SharedProjectCard({
  id,
  name,
  mode,
  refresh,
  anchor,
  menu,
  linkKey,
  updateLinks
}: {
  linkKey?: string
  updateLinks?: (key: string, ids: string[] | null) => void
  id: string
  name: string
  mode: WallCardMode
  refresh: number
  anchor?: Repo
  menu?: ReactNode
}) {
  const [data, setData] = useState<Loaded | null>(null)
  const repos = useAppStore((state) => state.repos)
  const [linksRevision, bumpLinks] = useState(0)
  const linked = data ? associations(`bw.linked.${data.project.associationKey}`) : {}
  const linkedRepos = repos.filter((repo) => {
    const remote = projectRepositoryKey(repo)
    return (
      remote &&
      repo.kind !== 'folder' &&
      getRepoExecutionHostId(repo) === 'local' &&
      data?.manifest.repositories.includes(remote) &&
      linked[remote] === repo.id
    )
  })
  const { projects, setups } = useAppStore(getProjectHostSetupProjectionFromState)
  const current =
    anchor && data?.project.canWrite && nativeProjectManifest(anchor, repos, projects, setups)
  const verified = Boolean(
    current && JSON.stringify(current.repositories) === JSON.stringify(data?.manifest.repositories)
  )
  const [failed, setFailed] = useState(false)
  const hasResult = Boolean(data) || failed
  const linkedIds = JSON.stringify([
    ...linkedRepos.map((repo) => repo.id),
    ...(verified && anchor ? [anchor.id] : [])
  ])
  useEffect(() => {
    if (!linkKey || !updateLinks || !hasResult) {
      return
    }
    const ids: string[] = JSON.parse(linkedIds)
    updateLinks(linkKey, ids)
    return () => updateLinks(linkKey, null)
  }, [linkKey, updateLinks, linkedIds, linksRevision, hasResult])

  const [retry, setRetry] = useState(0)
  const [dialog, setDialog] = useState<'link' | 'detail' | null>(null)
  // Refresh can overlap the previous grant. Retire the old data even if its replacement hangs.
  const validUntil = data?.project.validUntil
  useEffect(() => {
    if (!validUntil) {
      return
    }
    const expire = () => {
      if (Date.now() >= validUntil) {
        setData(null)
        setDialog(null)
        setFailed(true)
      }
    }
    const timer = window.setTimeout(expire, Math.max(0, validUntil - Date.now()))
    document.addEventListener('visibilitychange', expire)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', expire)
    }
  }, [validUntil])
  useEffect(() => {
    let active = true
    let generation = 0
    let timer: number | undefined
    const clear = () => {
      generation++
      setData(null)
      setDialog(null)
      setFailed(true)
      window.clearTimeout(timer)
    }
    const load = async () => {
      const request = ++generation
      window.clearTimeout(timer)
      try {
        const record = await window.api.teamCollaboration.project({ action: 'read', id })
        if (!active || request !== generation) {
          return
        }
        const loaded = decode(record)
        const ttl = record.validUntil - Date.now()
        if (ttl <= 0) {
          throw new Error('登录已过期')
        }
        setFailed(false)
        setData(loaded)
        if (ttl > 15000) {
          timer = window.setTimeout(() => void load(), ttl - 15000)
        }
      } catch {
        if (active && request === generation) {
          clear()
        }
      }
    }
    const unsubscribe = window.api.w3Account.onStatusChanged((status) => {
      clear()
      if (status.state === 'signed-in') {
        void load()
      }
    })
    const resume = () => {
      if (document.visibilityState === 'visible') {
        void load()
      }
    }
    document.addEventListener('visibilitychange', resume)
    void load()
    return () => {
      active = false
      window.clearTimeout(timer)
      unsubscribe()
      document.removeEventListener('visibilitychange', resume)
    }
  }, [id, refresh, retry])
  const plan = data?.plans[0]
  return (
    <article className="pcard" data-card-mode={mode}>
      <div className="pcard-top">
        <button
          type="button"
          className="pcard-name"
          disabled={!data}
          onClick={() => setDialog('detail')}
        >
          {data?.project.name ?? name}
        </button>
        <div className="pcard-actions">
          <WorkbenchIconButton
            label="复制项目地址"
            icon={Copy}
            disabled={!data}
            onClick={() =>
              void navigator.clipboard.writeText(projectPrefix + id).then(
                () => toast.success('已复制，可粘贴到项目墙搜索框打开。'),
                () => toast.error('复制失败')
              )
            }
          />
          {verified && anchor && (
            <WorkbenchIconButton
              label="打开本机多仓项目"
              icon={FolderGit2}
              onClick={() =>
                void continueProjectWork(anchor).catch((cause) =>
                  notifyWorkbenchError('无法打开本机项目', cause, '请检查本机项目目录。')
                )
              }
            />
          )}
          {verified && menu}
        </div>
      </div>
      <div className="pcard-identity">
        {data ? `${data.manifest.repositories.length} 个代码仓` : '多仓项目'}
      </div>
      <div className="pcard-version">
        <span className="pcard-version-value">
          {failed ? '项目资料暂不可读' : !data ? '正在读取…' : (plan?.version ?? '尚无正式版本')}
        </span>
      </div>
      <div className="pcard-delivery">
        <p className="pcard-brief">
          {failed
            ? '请核对 W3 登录和登记状态。'
            : plan?.goals.map((goal) => goal.title).join(' · ')}
        </p>
      </div>
      <div className="pcard-footer">
        <div className="pcard-stages">
          <button
            type="button"
            disabled={!data && !failed}
            onClick={() => (failed ? setRetry((n) => n + 1) : setDialog('detail'))}
          >
            {failed ? '重试' : '项目总览'}
          </button>
          <button type="button" disabled={!data} onClick={() => setDialog('link')}>
            {linkedRepos.length
              ? `已关联 ${linkedRepos.map((repo) => repo.displayName).join('、')}`
              : '关联本地代码仓'}
          </button>
        </div>
      </div>
      {data && dialog && (
        <SharedProjectDetail
          key={data.project.associationKey + data.revision}
          data={data}
          save={() => bumpLinks((n) => n + 1)}
          linking={dialog === 'link'}
          close={() => setDialog(null)}
        />
      )}
    </article>
  )
}
