import { cancelProjectIssue } from './shared-project-issue-return'
import { SharedProjectTasks } from './SharedProjectTasks'
import type { Repo } from '../../../shared/repository/repo-types'
import { useEffect, useState, type ReactNode } from 'react'
import { Copy, FolderGit2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { SharedProjectDetail } from './SharedProjectDetail'
import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import {
  nativeProjectManifest,
  projectRepositoryKey,
  projectPrefix
} from '../../../shared/workbench/team-project'
import { decode, localRecord, type Loaded } from './shared-project-data'
import {
  projectRegistrations,
  initialProjectLinks,
  forgetSharedProjectVersions,
  publishSharedProjectVersions,
  useProjectLinkRequest,
  clearProjectLinkRequest
} from './shared-project-versions'
import { WorkbenchIconButton } from './WorkbenchIconButton'
import { continueProjectWork } from './continue-project-work'
import { notifyWorkbenchError } from './error-feedback'
import type { WallCardMode } from './ProjectWallCard'

export function SharedProjectCard({
  id,
  embedded,
  name,
  mode,
  refresh,
  anchor,
  menu,
  linkKey,
  localManifest,
  updateLinks
}: {
  embedded?: boolean
  localManifest?: string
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
  const linked = data
    ? initialProjectLinks(
        data.project.associationKey,
        data.project.canWrite ? anchor?.id : undefined,
        data.manifest.repositories,
        repos
      )
    : {}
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
    current && data?.manifest.repositories.every((key) => current.repositories.includes(key))
  )
  const owner = verified ? anchor?.id : undefined
  useEffect(() => {
    if (!data) {
      return
    }
    const registered = projectRegistrations().byId.get(id)
    const repo =
      registered && data.project.canWrite
        ? repos.find((row) => row.id === registered && getRepoExecutionHostId(row) === 'local')
        : undefined
    const manifest = repo && nativeProjectManifest(repo, repos, projects, setups)
    const catalogOwner =
      owner ??
      (manifest && data.manifest.repositories.every((item) => manifest.repositories.includes(item))
        ? registered
        : undefined)
    publishSharedProjectVersions({
      id,
      name: data.project.name,
      local: !!localManifest,
      anchorId: catalogOwner,
      associationKey: data.project.associationKey,
      revision: data.revision,
      validUntil: data.project.validUntil,
      plans: data.plans,
      repositories: data.manifest.repositories,
      links: initialProjectLinks(
        data.project.associationKey,
        catalogOwner,
        data.manifest.repositories,
        repos
      )
    })
  }, [id, data, owner, localManifest, linksRevision, repos, projects, setups])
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
  const requestLink = useProjectLinkRequest()
  const [focused, setFocused] = useState<string>()
  const [handled, setHandled] = useState<typeof requestLink>(null)
  if (requestLink?.projectId === id && data && requestLink !== handled) {
    setFocused(requestLink.identity)
    setDialog('link')
    setHandled(requestLink)
  }
  useEffect(() => {
    if (handled && handled === requestLink) {
      clearProjectLinkRequest()
    }
  }, [requestLink, handled])
  // Refresh can overlap the previous grant. Retire the old data even if its replacement hangs.
  const validUntil = data?.project.validUntil
  useEffect(() => {
    if (!validUntil || !Number.isFinite(validUntil)) {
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
      forgetSharedProjectVersions(id)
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
        const record = localManifest
          ? localRecord(
              id.slice(6),
              JSON.parse(localManifest),
              await window.api.teamCollaboration.projectMaterial({
                action: 'peek',
                anchorId: id.slice(6)
              })
            )
          : await window.api.teamCollaboration.project({ action: 'read', id })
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
        if (!localManifest && ttl > 15000) {
          timer = window.setTimeout(() => void load(), ttl - 15000)
        }
      } catch {
        if (active && request === generation) {
          clear()
        }
      }
    }
    const unsubscribe = localManifest
      ? undefined
      : window.api.w3Account.onStatusChanged((status) => {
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
      unsubscribe?.()
      document.removeEventListener('visibilitychange', resume)
    }
  }, [id, refresh, retry, localManifest])
  const plan = data?.plans[0]
  const detail = data && (dialog || embedded) && (
    <SharedProjectDetail
      embedded={embedded}
      key={data.project.associationKey}
      owner={owner}
      current={current || undefined}
      reload={() => setRetry((n) => n + 1)}
      data={data}
      save={() => bumpLinks((n) => n + 1)}
      linking={dialog === 'link'}
      focus={focused}
      close={() => {
        cancelProjectIssue(id)
        setFocused(undefined)
        setDialog(null)
      }}
    />
  )
  if (embedded) {
    return (
      <main className="h-full min-w-0 flex-1 overflow-y-auto scrollbar-sleek">
        <div className="mx-auto max-w-3xl space-y-4 p-6">
          {detail ??
            (failed ? (
              <button type="button" onClick={() => setRetry((n) => n + 1)}>
                暂时无法读取{name}，点击重试
              </button>
            ) : (
              <p>正在读取项目资料…</p>
            ))}
        </div>
      </main>
    )
  }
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
          {!localManifest && (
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
          )}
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
        {plan && (
          <SharedProjectTasks
            key={refresh}
            projectId={id}
            plan={plan}
            compact
            onLink={() => setDialog('link')}
            onOpen={() => setDialog('detail')}
          />
        )}
      </div>
      <div className="pcard-delivery">
        <p className="pcard-brief">
          {failed
            ? localManifest
              ? '请检查本机资料仓。'
              : '请核对 W3 登录和登记状态。'
            : data?.charter?.brief || plan?.goals.map((goal) => goal.title).join(' · ')}
        </p>
      </div>
      <div className="pcard-footer">
        <div className="pcard-stages">
          <button
            type="button"
            disabled={!data && !failed}
            onClick={() => (failed ? setRetry((n) => n + 1) : setDialog('detail'))}
          >
            {failed
              ? '重试'
              : verified &&
                  current &&
                  data &&
                  current.repositories.length > data.manifest.repositories.length
                ? '更新仓库清单'
                : '项目总览'}
          </button>
          {!localManifest && (
            <button
              type="button"
              disabled={!data}
              onClick={() => {
                cancelProjectIssue(id)
                setFocused(undefined)
                setDialog('link')
              }}
            >
              {linkedRepos.length
                ? `已关联 ${linkedRepos.map((repo) => repo.displayName).join('、')}`
                : '关联本地代码仓'}
            </button>
          )}
        </div>
      </div>
      {detail}
    </article>
  )
}
