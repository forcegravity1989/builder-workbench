import { useEffect, useState } from 'react'
import { useAppStore } from '@/store'
import { openManagedProject, useManagedDestination } from './project-destination'
import { getWorktreeHostIdentity } from '../../../shared/worktree/host-qualified-identity'
import { projectMaterialRepoId } from '../../../shared/workbench/project-material'
import { publishVersionSidebarProjection } from './version-sidebar-state'
import { VersionTreeDisplayProvider, type VersionTreeDisplayInput } from './VersionNativeTrees'
import { VersionNavGroup } from './version-nav-group'
import { goalDirectoryTrees } from './version-nav-rows'
import { dispatchScopedWorktrees } from './version-workspace-choice-state'
import { notifyScopedWorkspaceUnavailable } from './scoped-task-workspace'
import {
  projectExecutionRepos,
  projectPlanEntry,
  type SharedProjectVersions
} from './shared-project-versions'

export function SharedVersionNav({
  project,
  display
}: {
  project: SharedProjectVersions
  display: VersionTreeDisplayInput
}) {
  const repos = useAppStore((state) => state.repos)
  const activeId = useAppStore((state) => state.activeWorktreeId)
  const activeHost = useAppStore((state) => state.activeWorkspaceExecutionHostId)
  const destination = useManagedDestination()
  const selected = destination?.id === project.id ? destination : null
  const [folds, setFolds] = useState<Record<string, boolean>>({})
  const [collapsed, setCollapsed] = useState(false)
  const members = new Set(projectExecutionRepos(project, repos).map((repo) => repo.id))
  const trees = display.visibleWorktrees.filter((tree) => {
    const binding = tree.workbenchVersionBinding
    if (
      !binding ||
      tree.isArchived ||
      (tree.hostId ?? 'local') !== 'local' ||
      tree.runtimeOwnerEnvironmentId
    ) {
      return false
    }
    if (binding.workflow === 'plan' || binding.workflow === 'acceptance') {
      return (
        !!project.anchorId &&
        tree.repoId === projectMaterialRepoId(project.anchorId) &&
        project.plans.some((plan) => plan.version === binding.version)
      )
    }
    return (
      members.has(tree.repoId) &&
      project.plans.some(
        (plan) => plan.cycleId === binding.projectCycleId && plan.version === binding.version
      )
    )
  })
  const active = trees.find(
    (tree) => tree.id === activeId && (activeHost ?? 'local') === 'local'
  )?.workbenchVersionBinding
  const projection = JSON.stringify(trees.map(getWorktreeHostIdentity))
  const key = `shared-project:${project.id}`
  useEffect(() => {
    publishVersionSidebarProjection(key, new Set<string>(JSON.parse(projection)))
  }, [key, projection])
  useEffect(() => () => publishVersionSidebarProjection(key, null), [key])
  const activeVersion = selected?.version ?? (!destination?.version ? active?.version : undefined)
  useEffect(() => {
    if (selected?.version) {
      setCollapsed(false)
      const cycle = project.plans.find((plan) => plan.version === selected.version)?.cycleId
      if (cycle) {
        setFolds((previous) => (previous[cycle] ? previous : { ...previous, [cycle]: true }))
      }
    }
  }, [selected, project.plans])
  return (
    <VersionTreeDisplayProvider value={display}>
      <div className="min-w-0">
        <button
          type="button"
          className="w-full truncate rounded px-2 py-1 text-left text-xs font-semibold text-worktree-sidebar-foreground/75 hover:bg-worktree-sidebar-foreground/8"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((value) => !value)}
        >
          {project.name}
        </button>
        {!collapsed &&
          project.plans.map((plan, index) => {
            const { version, cycleId } = plan
            const isActive = activeVersion === version
            const expanded = folds[cycleId] ?? (activeVersion ? isActive : index === 0)
            const view = isActive ? selected?.view : undefined
            return (
              <VersionNavGroup
                key={cycleId}
                sharedProject
                entry={projectPlanEntry(plan)}
                guideStartTarget={false}
                guidePlanTarget={false}
                expanded={expanded}
                active={isActive}
                busy={false}
                initializing={false}
                worktrees={trees}
                goalWorktrees={trees}
                initializationTrees={[]}
                canInitialize={false}
                activeWorkflow={view === 'plan' || view === 'acceptance' ? view : null}
                activeTasks={view === 'tasks' && !selected?.goalId}
                activeOverview={view === 'version'}
                activeGoalId={
                  isActive
                    ? selected?.version
                      ? (selected.goalId ?? null)
                      : (active?.goalId ?? null)
                    : null
                }
                onToggle={() => setFolds((previous) => ({ ...previous, [cycleId]: !expanded }))}
                onInitialize={() => {}}
                onCleanup={() => {}}
                onStartGoal={() => {}}
                onOverview={() => openManagedProject(project.id, 'version', version)}
                onNavigateWorkflow={(workflow) => openManagedProject(project.id, workflow, version)}
                onOpenTasks={(goal) =>
                  openManagedProject(project.id, 'tasks', version, goal?.goalId)
                }
                onOpenGoalWorkspace={(goal) =>
                  dispatchScopedWorktrees({
                    candidates: goalDirectoryTrees(trees, version, goal.goalId),
                    choiceTitle: goal.title,
                    onUnavailable: notifyScopedWorkspaceUnavailable
                  })
                }
              />
            )
          })}
      </div>
    </VersionTreeDisplayProvider>
  )
}
