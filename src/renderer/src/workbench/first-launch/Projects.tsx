import { useRef, useEffect } from 'react'
import { User, Users, Trash2, FolderOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import { LaunchError } from './use-first-launch'
import type { Repo } from '../../../../shared/repository/repo-types'

export function isLocalGit(repo: Repo) {
  return (
    !repo.connectionId &&
    (!repo.executionHostId || repo.executionHostId === 'local') &&
    (!repo.kind || repo.kind === 'git')
  )
}
export type LaunchTask = (label: string, action: () => Promise<void>) => Promise<void>

export function Projects({
  busy,
  select,
  run,
  projects,
  setProjects
}: {
  busy: boolean
  select: (id: string | null) => void
  run: LaunchTask
  projects: Map<string, boolean>
  setProjects: (projects: Map<string, boolean>) => void
}) {
  const repos = useAppStore((s) => s.repos)
  const addedHere = repos.filter((repo) => projects.has(repo.id))
  const modal = useAppStore((s) => s.activeModal)
  const pending = useRef<{ team: boolean; existing: Set<string> } | null>(null)
  function add(team: boolean) {
    pending.current = { team, existing: new Set(repos.map((repo) => repo.id)) }
    useAppStore.getState().openModal('add-repo', { stayOnProjectWall: true })
  }
  // The project wall can hand off to folder confirmation or import several repositories.
  useEffect(() => {
    const adding = pending.current
    if (!adding || modal !== 'none') {
      return
    }
    const added = repos.filter((repo) => !adding.existing.has(repo.id))
    if (added.length) {
      const next = new Map(projects)
      for (const repo of added) {
        next.set(repo.id, adding.team)
      }
      setProjects(next)
      select(added[0].id)
    }
    pending.current = null
  }, [modal, repos, select, setProjects, projects])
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
      const next = new Map(projects)
      next.delete(repo.id)
      setProjects(next)
      select(remaining[0]?.id ?? null)
    })
  }
  return (
    <fieldset disabled={busy || modal !== 'none'} className="bw-launch">
      <div className="grid grid-cols-2 gap-3">
        {[false, true].map((team) => (
          <button
            key={String(team)}
            className="flex items-start gap-3 rounded-xl border bg-card p-5 text-left hover:border-primary hover:bg-accent"
            onClick={() => add(team)}
          >
            {team ? <Users /> : <User />}
            <div>
              <strong>{team ? '团队项目' : '个人项目'}</strong>
              <p>
                {team ? '与团队成员共享项目，连接团队后可设置访问权限。' : '只在自己的项目墙显示。'}
              </p>
            </div>
          </button>
        ))}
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
                {projects.get(repo.id) ? '团队项目' : '个人项目'}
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
