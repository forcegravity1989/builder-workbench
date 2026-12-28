import { useEffect, useMemo, useState } from 'react'
import { FolderTree } from 'lucide-react'
import { RepoMark } from '@/components/repo/RepoMark'
import { useAppStore } from '@/store'
import { useWorktreesForRepo } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import {
  collectVersionCatalogWorkspaces,
  compareVersionDisplayOrder,
  mergeVersionCatalog
} from '../../../shared/workbench/version-catalog'
import { isVersionFlowWorkflow } from '../../../shared/workbench/version-workspace-prepare'
import { findVersionFlowWorktrees } from '../../../shared/workbench/version-workspace-match'
import type { VersionWorkflow } from '../../../shared/workbench/version-document'
import type { Repo } from '../../../shared/repository/repo-types'
import { activateVersionWorktree } from './version-worktree-host'
import { openManagedStage } from './open-managed-workflow'
import { openManagedProject, useManagedDestination } from './project-destination'
import { getWorktreeHostIdentity } from '../../../shared/worktree/host-qualified-identity'
import { projectMaterialRepoId } from '../../../shared/workbench/project-material'
import { publishVersionSidebarProjection } from './version-sidebar-state'
import { VersionTreeDisplayProvider, type VersionTreeDisplayInput } from './VersionNativeTrees'
import { VersionNavGroup } from './version-nav-group'
import { WorkbenchSidebarSectionHeader } from './WorkbenchSidebarSectionHeader'
import { goalDirectoryTrees } from './version-nav-rows'
import {
  dispatchScopedWorktrees,
  openWorkbenchWorkspaceChoice
} from './version-workspace-choice-state'
import { notifyScopedWorkspaceUnavailable } from './scoped-task-workspace'
import {
  projectExecutionRepos,
  projectPlanEntry,
  type SharedProjectVersions
} from './shared-project-versions'

export function SharedVersionNav({
  project,
  anchor,
  display
}: {
  project: SharedProjectVersions
  anchor?: Repo
  display: VersionTreeDisplayInput
}) {
  const repos = useAppStore((state) => state.repos)
  const activeId = useAppStore((state) => state.activeWorktreeId)
  const activeHost = useAppStore((state) => state.activeWorkspaceExecutionHostId)
  const destination = useManagedDestination()
  const selected = destination?.id === project.id ? destination : null
  const confirm = useConfirmationDialog()
  // The private material repo is intentionally absent from the wall and the
  // ordinary visible tree list. Only its local owner may project its flow trees.
  const materialId = project.anchorId ? projectMaterialRepoId(project.anchorId) : null
  const registered = useWorktreesForRepo(materialId)
  const flows = useMemo(
    () =>
      registered.filter(
        (tree) =>
          tree.repoId === materialId &&
          !tree.isArchived &&
          (tree.hostId ?? 'local') === 'local' &&
          !tree.runtimeOwnerEnvironmentId &&
          isVersionFlowWorkflow(tree.workbenchVersionBinding?.workflow)
      ),
    [registered, materialId]
  )
  const nativeDisplay = useMemo(() => {
    if (!flows.length) {
      return display
    }
    const visible = new Set(display.visibleWorktrees.map(getWorktreeHostIdentity))
    return {
      visibleWorktrees: [
        ...display.visibleWorktrees,
        ...flows.filter((tree) => !visible.has(getWorktreeHostIdentity(tree)))
      ]
    }
  }, [display, flows])
  const published = new Set(project.plans.map((plan) => plan.version))
  const drafts = materialId
    ? mergeVersionCatalog({
        committed: { records: [], problems: [] },
        workspaces: collectVersionCatalogWorkspaces(flows, [materialId])
      }).filter((entry) => !published.has(entry.version))
    : []
  const entries = [...project.plans.map(projectPlanEntry), ...drafts].sort(
    compareVersionDisplayOrder
  )
  const members = new Set(projectExecutionRepos(project, repos).map((repo) => repo.id))
  const business = display.visibleWorktrees.filter((tree) => {
    const binding = tree.workbenchVersionBinding
    if (
      !binding ||
      tree.isArchived ||
      (tree.hostId ?? 'local') !== 'local' ||
      tree.runtimeOwnerEnvironmentId
    ) {
      return false
    }
    return (
      !isVersionFlowWorkflow(binding.workflow) &&
      members.has(tree.repoId) &&
      project.plans.some(
        (plan) => plan.cycleId === binding.projectCycleId && plan.version === binding.version
      )
    )
  })
  const trees = [...business, ...flows]
  const active = trees.find(
    (tree) => tree.id === activeId && (activeHost ?? 'local') === 'local'
  )?.workbenchVersionBinding
  const projection = JSON.stringify(trees.map(getWorktreeHostIdentity))
  const key = `shared-project:${project.id}`
  useEffect(() => {
    publishVersionSidebarProjection(key, new Set<string>(JSON.parse(projection)))
  }, [key, projection])
  useEffect(() => () => publishVersionSidebarProjection(key, null), [key])
  const focus = selected?.version ? selected : destination?.version ? null : (active ?? null)
  const activeVersion = focus?.version
  // Explicit folds apply to the current destination. Navigation naturally
  // reveals its version without dispatching state updates during render.
  const [manual, setManual] = useState<{
    focus: typeof focus
    collapsed: boolean
    folds: Record<string, boolean>
  }>()
  const collapsed = manual?.focus === focus && manual.collapsed
  const folds: Record<string, boolean> = manual?.focus === focus ? manual.folds : {}
  if (!entries.length) {
    return null
  }
  const openDraft = (version: string, workflow: VersionWorkflow) => {
    const candidates = findVersionFlowWorktrees(flows, { version, workflow })
    const tree = candidates[0]
    if (!tree) {
      notifyScopedWorkspaceUnavailable()
      return
    }
    if (candidates.length > 1) {
      openWorkbenchWorkspaceChoice({ candidates, title: version })
      return
    }
    if (!activateVersionWorktree(tree)) {
      notifyScopedWorkspaceUnavailable()
    }
  }
  return (
    <VersionTreeDisplayProvider value={nativeDisplay}>
      <div className="min-w-0">
        <WorkbenchSidebarSectionHeader
          icon={anchor ? <RepoMark repo={anchor} size="md" /> : FolderTree}
          collapsed={collapsed}
          onToggle={() => setManual({ focus, collapsed: !collapsed, folds })}
        >
          {project.name}
        </WorkbenchSidebarSectionHeader>
        {!collapsed &&
          entries.map((entry, index) => {
            const { version } = entry
            const draft = !published.has(version)
            const isActive = activeVersion === version
            const expanded = folds[version] ?? (activeVersion ? isActive : index === 0)
            const view = isActive
              ? selected?.version
                ? selected.view
                : active?.workflow
              : undefined
            return (
              <VersionNavGroup
                key={version}
                sharedProject
                projectDraft={draft}
                entry={entry}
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
                onToggle={() =>
                  setManual({ focus, collapsed, folds: { ...folds, [version]: !expanded } })
                }
                onInitialize={() => {}}
                onCleanup={() => {}}
                onStartGoal={() => {}}
                onOverview={() => openManagedProject(project.id, 'version', version)}
                onNavigateWorkflow={(workflow) =>
                  draft
                    ? openDraft(version, workflow)
                    : openManagedStage(project.id, workflow, version, confirm)
                }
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
