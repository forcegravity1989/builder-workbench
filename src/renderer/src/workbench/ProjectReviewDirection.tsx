import { useEffect, useState } from 'react'
import { Settings } from 'lucide-react'
import type { ProjectReviewDirection as Direction } from '../../../shared/workbench/project-review-direction'
import { getProjectReviewDirection, type ProjectReviewScope } from './project-review-direction-port'
import { WorkbenchIconButton } from './WorkbenchIconButton'
import { useAppStore } from '@/store'

export function openProjectReviewSettings(scope: ProjectReviewScope) {
  const store = useAppStore.getState()
  store.openSettingsTarget({
    pane: 'repo',
    repoId: scope.repoId,
    hostId: scope.hostId,
    sectionId: 'project-review-remotes'
  })
  store.openSettingsPage()
}

export function useProjectReviewDirection(scope: ProjectReviewScope | undefined, open: boolean) {
  const [state, setState] = useState<{ key: string; value: Direction } | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const { repoId, hostId, runtimeOwnerEnvironmentId } = scope ?? {}
  const key = JSON.stringify([repoId, hostId, runtimeOwnerEnvironmentId])
  useEffect(() => {
    setState(null)
    setFailure(null)
    if (!open || !repoId || !hostId) {
      return
    }
    let current = true
    void getProjectReviewDirection({ repoId, hostId, runtimeOwnerEnvironmentId }).then(
      (value) => {
        if (current) {
          setState({ key, value })
        }
      },
      (reason: unknown) => {
        if (current) {
          setFailure(reason instanceof Error ? reason.message : String(reason))
        }
      }
    )
    return () => {
      current = false
    }
  }, [open, key, repoId, hostId, runtimeOwnerEnvironmentId])
  return { direction: state?.key === key ? state.value : null, failure }
}

export function ProjectReviewRoute({
  direction,
  branch,
  onConfigure
}: {
  direction: Direction
  branch: string
  onConfigure(): void
}) {
  const { sourceRepository, targetRepository, targetBranch } = direction
  if (!sourceRepository || !targetRepository || !targetBranch) {
    return null
  }
  return (
    <div
      className="my-2 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_26px] items-center gap-1.5 text-xs"
      aria-label="提交方向"
    >
      <RepoBranch repository={sourceRepository} branch={branch} />
      <span aria-label="合到">→</span>
      <RepoBranch repository={targetRepository} branch={targetBranch} />
      <WorkbenchIconButton icon={Settings} label="配置远端" onClick={onConfigure} />
    </div>
  )
}

function RepoBranch({ repository, branch }: { repository: string; branch: string }) {
  return (
    <span
      className="grid min-w-0 gap-0.5 rounded-md border bg-muted px-2 py-1"
      title={`${repository} · ${branch}`}
    >
      <span className="truncate">{repository.slice(repository.indexOf('/') + 1)}</span>
      <span className="truncate text-[11px] text-muted-foreground">{branch}</span>
    </span>
  )
}
