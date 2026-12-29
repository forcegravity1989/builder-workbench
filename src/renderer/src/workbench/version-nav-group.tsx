import { goalOrdinal } from './version-labels'
import React from 'react'
import { FolderPlus, LoaderCircle, PackageCheck, X } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { Button } from '@/components/ui/button'
import { SidebarSectionFoldChevron } from '@/components/sidebar/sidebar-section-fold'
import {
  PROJECT_GROUP_HEADER_INDENT,
  WORKTREE_SECTION_HEADER_PADDING_LEFT
} from '@/components/sidebar/worktree-list/rows/indentation'
import { WORKTREE_SIDEBAR_VIRTUAL_ROW_GAP } from '@/components/sidebar/worktree-list/viewport/virtual-rows'
import type { Worktree } from '../../../shared/worktree/types'
import type { VersionWorkflow } from '../../../shared/workbench/version-document'
import {
  hasUnmergedPlanDraft,
  type VersionCatalogEntry
} from '../../../shared/workbench/version-catalog'
import { findVersionFlowWorktrees } from '../../../shared/workbench/version-workspace-match'
import { normalizeStoredWorkbenchVersionBinding } from '../../../shared/workbench/version-binding'
import {
  BoundTreeRows,
  GoalDirectoryRow,
  OverviewRow,
  TasksRow,
  WorkflowRow,
  goalDirectoryTrees
} from './version-nav-rows'

/**
 * G2 侧栏单个版本组（P3a/P3b/P6）：版本行（展开/收起＋退休标识＋初始化/
 * 清理入口）与子行（总览/计划/任务/目标目录/验收）。归属判定与动作编排在父组件，
 * 本组件只做呈现与原生复用件组装。
 */

type VersionNavGroupProps = {
  sharedProject?: boolean
  projectDraft?: boolean
  entry: VersionCatalogEntry
  guideStartTarget: boolean
  guidePlanTarget: boolean
  expanded: boolean
  active: boolean
  busy: boolean
  /** 本版「初始化工作区」正在执行（版本行图标转 spinner）。 */
  initializing: boolean
  worktrees: readonly Worktree[]
  goalWorktrees: readonly Worktree[]
  initializationTrees: readonly Worktree[]
  canInitialize: boolean
  /** 当前点亮的流程（'plan'|'acceptance'），null=无。 */
  activeWorkflow: VersionWorkflow | null
  activeTasks: boolean
  activeOverview: boolean
  activeGoalId: string | null
  onToggle: () => void
  onInitialize: () => void
  onCleanup: () => void
  onOverview: () => void
  onNavigateWorkflow: (workflow: VersionWorkflow) => void
  onOpenTasks: (goal?: { goalId: string; label: string }) => void
  onStartGoal: (goal: { goalId: string; label: string; title: string }) => void
  onOpenGoalWorkspace: (goal: { goalId: string; label: string; title: string }) => void
}

export function VersionNavGroup({
  sharedProject = false,
  projectDraft = false,
  entry,
  guideStartTarget,
  guidePlanTarget,
  expanded,
  active,
  busy,
  initializing,
  worktrees,
  goalWorktrees,
  initializationTrees,
  canInitialize,
  activeWorkflow,
  activeTasks,
  activeOverview,
  activeGoalId,
  onToggle,
  onInitialize,
  onCleanup,
  onOverview,
  onNavigateWorkflow,
  onOpenTasks,
  onStartGoal,
  onOpenGoalWorkspace
}: VersionNavGroupProps): React.JSX.Element {
  const retired = entry.state === 'retired'
  // #436 伴飞裁定（CF-5）：流程树不齐（计划/验收任一缺）才显示初始化入口；
  // 两树齐→按钮消失，不出现「点不了」的怪状态。判定与 WorkflowRow 同源
  // （findVersionFlowWorktrees，只认绑定不认分支字符串）。
  const flowTreesComplete =
    findVersionFlowWorktrees(initializationTrees, { version: entry.version, workflow: 'plan' })
      .length > 0 &&
    findVersionFlowWorktrees(initializationTrees, {
      version: entry.version,
      workflow: 'acceptance'
    }).length > 0
  const goalIds = new Set(entry.goals.map((goal) => goal.goalId))
  const planChoice = entry.problems.find((problem) => problem.code === 'plan-source-ambiguous')
  // 材料暂不可读或目标已移除时，登记中的绑定树仍有原生入口。
  const eligibleGoalTrees = new Set(goalWorktrees)
  const ungroupedTrees = worktrees.filter((tree) => {
    const binding = normalizeStoredWorkbenchVersionBinding(tree.workbenchVersionBinding)
    return (
      !tree.isArchived &&
      binding?.version === entry.version &&
      (binding.workflow === 'goal' || binding.workflow === 'issue') &&
      (!eligibleGoalTrees.has(tree) || !binding.goalId || !goalIds.has(binding.goalId))
    )
  })
  return (
    <div className="wb-version-group min-w-0" style={{ paddingLeft: PROJECT_GROUP_HEADER_INDENT }}>
      <div
        className="relative flex h-7 min-w-0 items-center gap-0.5 pr-[26px]"
        style={{ paddingLeft: WORKTREE_SECTION_HEADER_PADDING_LEFT }}
      >
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          data-contextual-tour-target={guideStartTarget ? 'workbench-versions-start' : undefined}
          aria-label={`${entry.version} 展开或收起`}
          title={
            sharedProject
              ? '查看项目版本和已关联工作区'
              : entry.material.acceptance && entry.workspaces.length > 0
                ? '已验收归档（仍有未清理工作区）；材料可回看'
                : entry.material.acceptance
                  ? '已验收归档；材料可回看'
                  : retired
                    ? '无存活工作区绑定（已清理或未准备）；材料可回看'
                    : '在制（有存活绑定工作区）'
          }
          className={cn(
            'flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-md text-left text-[13px] leading-none transition-colors hover:bg-worktree-sidebar-foreground/8',
            active ? 'text-worktree-sidebar-foreground' : 'text-worktree-sidebar-foreground/70'
          )}
        >
          <PackageCheck
            className={cn(
              'size-4 shrink-0',
              retired && !active
                ? 'text-worktree-sidebar-foreground/30'
                : 'text-worktree-sidebar-foreground/60'
            )}
          />
          <strong className={cn('truncate', retired && !active && 'font-medium opacity-70')}>
            {entry.version}
          </strong>
          {retired ? (
            <span className="shrink-0 rounded-full border border-worktree-sidebar-foreground/15 px-1.5 text-[9.5px] text-worktree-sidebar-foreground/45">
              历史
            </span>
          ) : null}
          {projectDraft || (entry.mergeStatus === 'merged' && hasUnmergedPlanDraft(entry)) ? (
            <span
              className="shrink-0 rounded-full border border-worktree-sidebar-foreground/15 px-1.5 text-[9.5px] text-worktree-sidebar-foreground/55"
              title={
                projectDraft
                  ? '本机工作稿，归档计划后可查看版本总览和任务'
                  : '已合入版本有未合入草稿'
              }
            >
              草稿
            </span>
          ) : null}
          <span
            className="absolute top-1/2 right-1 -translate-y-1/2"
            data-workbench-version-chevron=""
            aria-hidden
          >
            <SidebarSectionFoldChevron collapsed={!expanded} />
          </span>
        </button>
        {!canInitialize || flowTreesComplete ? null : (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={`初始化 ${entry.version} 工作区`}
            title="初始化工作区（创建本版计划与验收工作区）"
            disabled={busy}
            onClick={onInitialize}
            className="size-5 shrink-0 text-worktree-sidebar-foreground/40 hover:text-worktree-sidebar-foreground"
          >
            {initializing ? (
              <LoaderCircle className="size-3.5 animate-spin" />
            ) : (
              <FolderPlus className="size-3.5" />
            )}
          </Button>
        )}
        {!sharedProject && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={`清理 ${entry.version} 工作树`}
            title={`清理 ${entry.version} 工作树（勾选后进入 Orca 删除确认）`}
            onClick={onCleanup}
            className="size-5 shrink-0 text-worktree-sidebar-foreground/40 hover:text-worktree-sidebar-foreground"
          >
            <X className="size-3.5" />
          </Button>
        )}
      </div>
      {expanded ? (
        <div
          className="ml-[13px] flex flex-col border-l border-worktree-sidebar-foreground/10 pl-1.5"
          style={{ rowGap: WORKTREE_SIDEBAR_VIRTUAL_ROW_GAP }}
        >
          {!projectDraft && <OverviewRow active={activeOverview} onOpenOverview={onOverview} />}
          {(!projectDraft || entry.workspaces.some((row) => row.binding.workflow === 'plan')) && (
            <WorkflowRow
              version={entry.version}
              workflow="plan"
              sharedProject={sharedProject && !projectDraft}
              guideTarget={guidePlanTarget}
              worktrees={worktrees}
              busy={busy}
              active={activeWorkflow === 'plan'}
              onNavigate={() => onNavigateWorkflow('plan')}
            />
          )}
          {!projectDraft && (
            <TasksRow busy={busy} active={activeTasks} onOpenTasks={() => onOpenTasks()} />
          )}
          {entry.goals.map((goal, index) => {
            const label = goalOrdinal(index)
            return (
              <GoalDirectoryRow
                key={goal.goalId}
                version={entry.version}
                label={label}
                title={goal.title}
                goalTrees={goalDirectoryTrees(goalWorktrees, entry.version, goal.goalId)}
                busy={busy}
                active={activeGoalId === goal.goalId}
                onOpenTasks={() => onOpenTasks({ goalId: goal.goalId, label })}
                onPrepareStart={
                  sharedProject
                    ? undefined
                    : () => onStartGoal({ goalId: goal.goalId, label, title: goal.title })
                }
                onOpenWorkspace={() =>
                  onOpenGoalWorkspace({ goalId: goal.goalId, label, title: goal.title })
                }
              />
            )
          })}
          <BoundTreeRows trees={ungroupedTrees} sectionKey={`version:${entry.version}:ungrouped`} />
          {!projectDraft &&
          (planChoice || (entry.goals.length === 0 && ungroupedTrees.length === 0)) ? (
            <p className="px-1 py-0.5 text-[10.5px] text-worktree-sidebar-foreground/40">
              {planChoice?.message ?? '目标来自本版计划'}
            </p>
          ) : null}
          {(!projectDraft ||
            entry.workspaces.some((row) => row.binding.workflow === 'acceptance')) && (
            <WorkflowRow
              version={entry.version}
              workflow="acceptance"
              sharedProject={sharedProject && !projectDraft}
              worktrees={worktrees}
              busy={busy}
              active={activeWorkflow === 'acceptance'}
              onNavigate={() => onNavigateWorkflow('acceptance')}
            />
          )}
        </div>
      ) : null}
    </div>
  )
}
