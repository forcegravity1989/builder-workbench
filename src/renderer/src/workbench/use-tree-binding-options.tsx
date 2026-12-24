import { useMemo, useState } from 'react'
import { useAppStore } from '@/store'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type { Worktree } from '../../../shared/worktree/types'
import {
  sharedProjectVersions,
  projectExecutionRepos,
  projectPlanEntry,
  useNavigableProjectVersions,
  type SharedProjectVersions
} from './shared-project-versions'
import { suggestedProjectBinding } from './version-tree-binding-state'
import { treeBindMode } from './version-tree-bind-mode'
import { nativeWorkspaceScope } from './version-cycle/native-workspace'
import { useVersionCatalogForRepo } from './use-version-catalog'

export function useTreeBindingOptions(tree: Worktree) {
  const catalog = useVersionCatalogForRepo(tree.repoId, tree.hostId)
  const sources = useNavigableProjectVersions()
  const initial = suggestedProjectBinding(tree)
  const [choice, setChoice] = useState<string>()
  const repos = useAppStore((state) => state.repos)
  const current = useAppStore((state) => state.getKnownWorktreeById(tree.id, tree.hostId))
  const scope = useMemo(() => {
    try {
      return nativeWorkspaceScope(tree)
    } catch {
      return null
    }
  }, [tree])
  const projects =
    !tree.runtimeOwnerEnvironmentId &&
    (tree.hostId ?? 'local') === 'local' &&
    treeBindMode(tree).kind !== 'flow'
      ? sources.filter(
          (project) =>
            project.plans.length > 0 &&
            projectExecutionRepos(project, repos).some((repo) => repo.id === tree.repoId)
        )
      : []
  const prior = tree.workbenchVersionBinding
  const matching = projects.find((project) =>
    project.plans.some((plan) => plan.cycleId === prior?.projectCycleId)
  )
  const preferred =
    initial?.projectId ??
    (prior?.projectCycleId
      ? (matching?.id ?? 'unavailable')
      : !prior && projects.length === 1
        ? projects[0]?.id
        : undefined)
  const selected = choice ?? preferred ?? 'single'
  const project = projects.find((candidate) => candidate.id === selected)
  const available = selected === 'single' || !!project
  const picker =
    projects.length || !available ? (
      <div className="flex flex-col gap-2">
        <Label htmlFor="wb-bind-source">项目</Label>
        <Select value={selected} onValueChange={setChoice}>
          <SelectTrigger id="wb-bind-source" className="w-full">
            <SelectValue placeholder="请选择项目" />
          </SelectTrigger>
          <SelectContent>
            {projects.map((candidate) => (
              <SelectItem key={candidate.id} value={candidate.id}>
                {candidate.name}
              </SelectItem>
            ))}
            <SelectItem value="single">当前代码仓</SelectItem>
          </SelectContent>
        </Select>
        {!available && (
          <span className="text-xs text-muted-foreground">
            项目资料不可读或本机仓库已变化，请从项目墙重试。
          </span>
        )}
      </div>
    ) : null
  return {
    selectionKey: `${selected}:${project?.associationKey ?? ''}`,
    projectPicker: picker,
    project,
    initial:
      initial &&
      initial.projectId === project?.id &&
      project.plans.some((plan) => plan.cycleId === initial.cycleId)
        ? initial
        : undefined,
    tree:
      current && current.instanceId === tree.instanceId
        ? current
        : { ...tree, instanceId: undefined },
    entries: project
      ? project.plans.map(projectPlanEntry)
      : available
        ? (catalog.catalog?.entries ?? [])
        : [],
    scope,
    repos
  }
}

export function guardBindingProject(
  project: SharedProjectVersions | undefined,
  tree: Worktree,
  version: string,
  goalId: string,
  cycleId?: string
) {
  if (!project) {
    return
  }
  const latest = sharedProjectVersions(project.id)
  const plan = latest?.plans.find(
    (candidate) => candidate.cycleId === cycleId && candidate.version === version
  )
  if (
    !latest ||
    latest.associationKey !== project.associationKey ||
    !plan ||
    !plan.goals.some((goal) => goal.goalId === goalId) ||
    !projectExecutionRepos(latest, useAppStore.getState().repos).some(
      (repo) => repo.id === tree.repoId
    )
  ) {
    throw new Error('项目版本或本机代码仓已变化，请重新选择。')
  }
}
