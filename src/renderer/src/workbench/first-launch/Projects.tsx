import { useRef, useEffect } from 'react'
import { Trash2, FolderOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import { LaunchError } from './use-first-launch'
import type { Repo } from '../../../../shared/repository/repo-types'

export type LaunchTask = (label: string, action: () => Promise<void>) => Promise<void>

export function Projects({
  busy,
  run,
  projects,
  setProjects
}: {
  busy: boolean
  run: LaunchTask
  projects: Set<string>
  setProjects: (projects: Set<string>) => void
}) {
  const repos = useAppStore((s) => s.repos)
  const addedHere = repos.filter((repo) => projects.has(repo.id))
  const modal = useAppStore((s) => s.activeModal)
  const pending = useRef<Set<string> | null>(null)
  function add() {
    pending.current = new Set(repos.map((repo) => repo.id))
    useAppStore.getState().openModal('add-repo', { stayOnProjectWall: true })
  }
  // The project wall can hand off to folder confirmation or import several repositories.
  useEffect(() => {
    const adding = pending.current
    if (!adding || modal !== 'none') {
      return
    }
    const added = repos.filter((repo) => !adding.has(repo.id))
    if (added.length) {
      const next = new Set(projects)
      for (const repo of added) {
        next.add(repo.id)
      }
      setProjects(next)
    }
    pending.current = null
  }, [modal, repos, setProjects, projects])
  function remove(repo: Repo) {
    void run('正在移除项目…', async () => {
      const store = useAppStore.getState()
      await store.removeProject(repo.id, {
        hostId: repo.executionHostId ?? 'local',
        errorFeedback: 'toast'
      })
      const remaining = useAppStore.getState().repos
      if (remaining.some((r) => r.id === repo.id)) {
        throw new LaunchError('项目未移除。请检查项目是否仍在使用。')
      }
      const next = new Set(projects)
      next.delete(repo.id)
      setProjects(next)
    })
  }
  return (
    <fieldset disabled={busy || modal !== 'none'} className="bw-launch">
      <div className="box">
        <div className="line row">
          <FolderOpen />
          <div className="grow">
            <strong>本地或远程项目</strong>
            <p>添加的项目会显示在下方。</p>
          </div>
          <Button onClick={add}>添加项目</Button>
        </div>
      </div>
      {!!addedHere.length && (
        <div className="box">
          {addedHere.map((repo) => (
            <div className="line item" key={repo.id}>
              <FolderOpen />
              <div className="grow min-w-0">
                <strong>{repo.displayName}</strong>
                <p className="truncate" title={repo.path}>
                  {repo.path}
                </p>
              </div>
              <span className="text-xs text-muted-foreground">
                {repo.kind === 'folder' ? '普通文件夹' : 'Git 仓库'}
              </span>
              <Button
                variant="ghost"
                size="icon"
                title="从项目墙移除，保留本地文件"
                aria-label={`移除 ${repo.displayName}`}
                onClick={() => remove(repo)}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
        </div>
      )}
    </fieldset>
  )
}
