import { useEffect, useState } from 'react'
import { useAppStore } from '@/store'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { getWorktreeHostIdentity } from '../../../shared/worktree/host-qualified-identity'
import type { PlanningMaterial } from '../../../shared/workbench/version-material'
import { projectMaterialRepoId } from '../../../shared/workbench/project-material'
import { publishVersionSidebarProjection } from './version-sidebar-state'
import { VersionTreeDisplayProvider, type VersionTreeDisplayInput } from './VersionNativeTrees'
import { VersionNavGroup } from './version-nav-group'
import { goalDirectoryTrees } from './version-nav-rows'
import { dispatchScopedWorktrees } from './version-workspace-choice-state'
import { notifyScopedWorkspaceUnavailable } from './scoped-task-workspace'
import { SharedProjectTasks } from './SharedProjectTasks'
import { acceptanceView, decode, localRecord } from './shared-project-data'
import { ReadonlyMaterialSections, type ViewState } from './version-cycle/ReadonlyMaterialSections'
import { openProjectWall } from './project-page-state'
import {
  projectExecutionRepos,
  projectPlanEntry,
  requestProjectLink,
  type SharedProjectVersions
} from './shared-project-versions'

type Detail = {
  cycleId: string
  view: 'plan' | 'acceptance' | 'tasks' | 'overview'
  goalId?: string
}

function ProjectMaterial({
  project,
  plan,
  acceptance
}: {
  project: SharedProjectVersions
  plan: PlanningMaterial
  acceptance: boolean
}) {
  const [state, setState] = useState<ViewState>({ kind: 'loading' })
  useEffect(() => {
    if (!acceptance) {
      return
    }
    let active = true
    const load = async (): Promise<ViewState> => {
      const record =
        project.local && project.anchorId
          ? localRecord(
              project.anchorId,
              { schema_version: 1, name: project.name, repositories: [...project.repositories] },
              await window.api.teamCollaboration.projectMaterial({
                action: 'peek',
                anchorId: project.anchorId
              })
            )
          : await window.api.teamCollaboration.project({ action: 'read', id: project.id })
      if (
        record.associationKey !== project.associationKey ||
        record.revision !== project.revision
      ) {
        throw new Error('项目已更新。')
      }
      const data = decode(record)
      if (!data.files[`.bw/planning/${plan.version}/acceptance.json`]) {
        return { kind: 'missing', message: '尚无已归档验收。' }
      }
      return acceptanceView(data, plan.version)
    }
    void load().then(
      (result) => {
        if (active) {
          setState(result)
        }
      },
      (reason) => {
        if (active) {
          setState({ kind: 'error', summary: '无法核对验收资料，请刷新项目。', detail: reason })
        }
      }
    )
    return () => {
      active = false
    }
  }, [project, acceptance, plan.version])
  return (
    <ReadonlyMaterialSections
      scope={null}
      sharedProject
      state={
        acceptance
          ? state
          : {
              kind: 'plan',
              document: plan,
              sourceCommit: project.revision,
              committedAt: ''
            }
      }
    />
  )
}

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
  const [detail, setDetail] = useState<Detail | null>(null)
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
  const selected = project.plans.find((plan) => plan.cycleId === detail?.cycleId)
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
            const open = (view: Detail['view'], goalId?: string) =>
              setDetail({ cycleId, view, goalId })
            const expanded = folds[cycleId] ?? (active ? active.version === version : index === 0)
            const isActive = active?.version === version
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
                activeWorkflow={null}
                activeTasks={false}
                activeOverview={false}
                activeGoalId={isActive ? (active?.goalId ?? null) : null}
                onToggle={() => setFolds((previous) => ({ ...previous, [cycleId]: !expanded }))}
                onInitialize={() => {}}
                onCleanup={() => {}}
                onStartGoal={() => {}}
                onOverview={() => open('overview')}
                onNavigateWorkflow={(workflow) => open(workflow)}
                onOpenTasks={(goal) => open('tasks', goal?.goalId)}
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
      {selected && detail && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) {
              setDetail(null)
            }
          }}
        >
          <DialogContent className="max-h-[80vh] sm:max-w-2xl">
            <DialogTitle>
              {project.name} · {selected.version}
            </DialogTitle>
            <DialogDescription>
              {detail.view === 'acceptance'
                ? '验收'
                : detail.view === 'tasks'
                  ? '版本任务'
                  : detail.view === 'overview'
                    ? '版本总览'
                    : '版本计划'}
            </DialogDescription>
            <div className="scrollbar-sleek min-h-0 overflow-y-auto space-y-3">
              {detail.view !== 'tasks' && (
                <ProjectMaterial
                  key={project.revision}
                  project={project}
                  plan={selected}
                  acceptance={detail.view === 'acceptance'}
                />
              )}
              {detail.view !== 'acceptance' && (
                <SharedProjectTasks
                  projectId={project.id}
                  plan={selected}
                  goalId={detail.goalId}
                  onOpen={() => setDetail(null)}
                  onLink={(identity) => {
                    setDetail(null)
                    requestProjectLink(project.id, identity)
                    openProjectWall()
                  }}
                />
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </VersionTreeDisplayProvider>
  )
}
