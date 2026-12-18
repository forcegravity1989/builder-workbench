import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { normalizeRuntimePathForComparison as pathKey } from '../../../../shared/file-access/cross-platform-path'
import { LaunchError } from './use-first-launch'
import { useState } from 'react'
import {
  Check,
  GitBranch,
  FolderOpen,
  Layers,
  ChevronRight,
  FolderGit2,
  Folders
} from 'lucide-react'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { defaultProjectGroupNameForPath } from '@/components/sidebar/project-admission/dialog/add-repo-dialog-types'
import type { NestedRepoScanResult } from '../../../../shared/project/groups/project-group-types'
import type { Repo } from '../../../../shared/repository/repo-types'

export function isLocalGit(repo: Repo) {
  return (
    !repo.connectionId &&
    (!repo.executionHostId || repo.executionHostId === 'local') &&
    (!repo.kind || repo.kind === 'git')
  )
}
export type LaunchTask = (label: string, action: () => Promise<void>) => Promise<void>
type ProjectProps = {
  selected: string | null
  select: (id: string) => void
  run: LaunchTask
  onReview: (open: boolean) => void
}

export function Projects({ busy, ...props }: ProjectProps & { busy: boolean }) {
  return (
    <fieldset className="bw-launch proposal" disabled={busy}>
      <ProjectList {...props} />
    </fieldset>
  )
}

function ProjectList({ selected, select, run, onReview }: ProjectProps) {
  const repos = useAppStore((s) => s.repos).filter(isLocalGit)
  const trees = useAppStore(selectWorktreesByRepo)
  const groups = useAppStore((s) => s.projectGroups)
  const [review, setReview] = useState<{ scan: NestedRepoScanResult; scanId: string } | null>(null)
  const [name, setName] = useState('')
  function pick(group: boolean) {
    void run(group ? '正在扫描目录…' : '正在添加项目…', async () => {
      const path = await window.api.repos.pickFolder()
      if (!path) {
        return
      }
      const store = useAppStore.getState()
      if (!group) {
        const repo = await store.addRepoPath(path, 'git', { runtimeEnvironmentId: null })
        if (!repo) {
          throw new LaunchError('无法添加项目，请选择本机 Git 仓库。')
        }
        select(repo.id)
        return
      }
      const scanId = crypto.randomUUID()
      const scan = await store.scanNestedRepos(path, undefined, {
        runtimeEnvironmentId: null,
        scanId
      })
      if (!scan || scan.truncated || scan.timedOut || scan.stopped) {
        throw new LaunchError('目录扫描未完成，请选择范围更小的目录重试。')
      }
      if (!scan.repos.length) {
        throw new LaunchError('目录中没有找到 Git 仓库，请选择其他目录。')
      }
      setName(defaultProjectGroupNameForPath(scan.selectedPath))
      setReview({ scan, scanId })
      onReview(true)
    })
  }
  function cancel() {
    setReview(null)
    onReview(false)
  }
  if (review) {
    const { scan, scanId } = review
    return (
      <>
        <div className="line spread">
          <strong>
            {scan.selectedPath} · {scan.repos.length} 个项目
          </strong>
          <Button variant="outline" onClick={cancel}>
            返回重选
          </Button>
        </div>
        <div className="box">
          <label className="line item">
            群组名称
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <p className="location">
            以下项目将一起加入群组，已添加的仓库会移入此群组，不会重复添加。
          </p>
          {scan.repos.map((x) => (
            <div className="line item" key={x.path}>
              <FolderGit2 />
              {x.displayName}
              <p className="grow">{x.path}</p>
              {repos.some((r) => pathKey(r.path) === pathKey(x.path)) && '移入群组'}
            </div>
          ))}
        </div>
        <div className="line end">
          <Button
            disabled={!name.trim()}
            onClick={() =>
              void run('正在添加群组…', async () => {
                const result = await useAppStore.getState().importNestedRepos({
                  parentPath: scan.selectedPath,
                  groupName: name.trim(),
                  projectPaths: scan.repos.map((x) => x.path),
                  scanId,
                  runtimeEnvironmentId: null,
                  mode: 'group'
                })
                if (!result?.group) {
                  throw new LaunchError('未能添加群组，请检查目录和群组名后重试。')
                }
                cancel()
                const ids = result.projects.flatMap((x) => (x.projectId ? [x.projectId] : []))
                if (ids.length) {
                  select(selected && ids.includes(selected) ? selected : ids[0])
                }
                if (result.failedCount) {
                  throw new LaunchError(
                    `以下仓库未加入群组：${result.projects
                      .filter((x) => x.status === 'failed')
                      .map((x) => x.path)
                      .join('、')}`
                  )
                }
              })
            }
          >
            添加群组
          </Button>
        </div>
      </>
    )
  }
  function cards(items: Repo[]) {
    return (
      <div className="cards">
        {items.map((repo) => {
          const branch = trees[repo.id]?.find((t) => t.isMainWorktree)?.branch
          return (
            <button
              key={repo.id}
              className="box repo"
              aria-pressed={repo.id === selected}
              onClick={() => select(repo.id)}
            >
              <div className="line">
                <FolderGit2 />
                <strong className="grow">{repo.displayName}</strong>
                {repo.id === selected && <Check />}
              </div>
              <p>{repo.path}</p>
              {branch && (
                <div className="line small">
                  <GitBranch />
                  {branch.replace(/^refs\/heads\//, '')}
                </div>
              )}
            </button>
          )
        })}
      </div>
    )
  }
  const singles = repos.filter((r) => !groups.some((g) => g.id === r.projectGroupId))
  return (
    <>
      <div className="pairs">
        {['single', 'batch'].map((kind, i) => (
          <button key={kind} className="box pick" onClick={() => pick(kind === 'batch')}>
            <div className="line">
              {i ? <Folders /> : <FolderGit2 />}
              <strong className="grow">{i ? '按目录添加群组' : '添加单个项目'}</strong>
              <ChevronRight />
            </div>
            <p>
              {i ? '选择父目录，里面的仓库归入同一群组。' : '选择一个 Git 仓库，独立显示在项目墙。'}
            </p>
            <div className="sample">
              <div className="line">
                <FolderOpen />
                {i ? 'D:/Projects' : 'D:/Projects/monica-web'}
              </div>
              <div className="line mini">
                {i ? <Layers /> : <FolderGit2 />}
                {i ? 'Projects' : 'monica-web'}
                <span className="small">{i ? '3 个项目' : 'main'}</span>
              </div>
              {i === 1 && <small>monica-web　design-system　gateway</small>}
            </div>
          </button>
        ))}
      </div>
      <div className="line spread">
        <strong>项目墙</strong>
        <p>{repos.length ? '选择一个项目进入工作区' : '尚未添加项目'}</p>
      </div>
      <div className="wall box">
        {!repos.length && (
          <div className="empty">
            <FolderOpen />
            添加后，项目卡片会出现在这里。
          </div>
        )}
        {singles.length > 0 && cards(singles)}
        {groups.map((group) => {
          const items = repos.filter((r) => r.projectGroupId === group.id)
          return items.length ? (
            <details open key={group.id}>
              <summary className="item">
                <Layers className="inline" /> {group.name} · {items.length} 个项目
              </summary>
              {cards(items)}
            </details>
          ) : null
        })}
      </div>
    </>
  )
}
