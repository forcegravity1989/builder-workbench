import { toast } from 'sonner'
import { versionTreeKey } from './version-material-selection'
import { ErrorDetails } from './error-feedback'
import { findRepoForHost } from '@/store/repos/repo-host-identity'
import type { CycleTaskRead } from './version-cycle/ports'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDownToLine, CalendarDays, ClipboardCheck, ListTodo, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { useVersionCatalogForRepo } from './use-version-catalog'
import type { VersionOverviewMaterials } from './version-overview-materials'
import { navigateVersionWorkflow, openVersionTasks } from './version-nav-actions'
import { openVersionOverview, type VersionOverviewOptions } from './project-page-state'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type { PlanningMaterial } from '../../../shared/workbench/version-material'
import { DECISION_LABELS, goalOrdinal } from './version-labels'
import { FeatureCard } from './version-overview/feature-card'
import { useVersionFacts } from './version-overview/use-version-facts'
import { nativeTaskPort, nativeTaskReferenceReader } from './native-task-port'
import { useMilestoneSource } from './use-milestone-source'
import {
  milestoneMaterialFacts,
  milestoneStageHours,
  type MilestoneVersionFacts
} from './milestone-feature-facts'
import { taskKey, validTime } from './version-overview/feature-model'
import { openEvidenceUrl, timeLabel } from './version-overview/overview-time'
import { useCycleTaskReads } from './version-cycle/use-cycle-task-reads'
import { unfinishedTaskLabel } from './version-overview/goal-task-summary'
import {
  overviewExperimentEnabled,
  overviewProjectId
} from './version-overview/overview-experiments'
import { WorkflowProductivity } from './version-overview/workflow-productivity'
import { versionWorkflowProgress } from './version-workflow-progress'
import { WorkbenchVersionResultHelp } from './WorkbenchScreenGuide'
import { useWorkbenchScreenUsage } from './workbench-screen-usage'
import './version-overview/overview.css'

function WorkflowProgress({
  kind,
  materials,
  managed
}: {
  kind: 'plan' | 'acceptance'
  materials: VersionOverviewMaterials
  managed?: boolean
}) {
  const { label, archive } = versionWorkflowProgress(materials[kind], materials.prStatuses[kind])
  const document = materials[kind]
  if (managed && document.kind === 'ready') {
    return (
      <div>
        {kind === 'plan' ? '计划' : '验收'} · 已归档
        {document.acceptedAt && validTime(document.acceptedAt) && (
          <time className="ml-1" dateTime={document.acceptedAt}>
            {timeLabel(document.acceptedAt)}
          </time>
        )}
      </div>
    )
  }
  const status = archive?.status
  const at = status?.state === 'merged' && validTime(status.mergedAt) ? status.mergedAt : undefined
  const url = status?.url
  return (
    <div
      data-contextual-tour-target={
        kind === 'acceptance' ? 'workbench-version-overview-progress' : undefined
      }
    >
      {kind === 'plan' ? '计划' : '验收'} · {label}
      {archive && (
        <>
          {' · '}
          {status?.state === 'unknown' && status.reason ? (
            <ErrorDetails className="inline-block" summary={archive.label} detail={status.reason} />
          ) : (
            <span>{archive.label}</span>
          )}
          {at && (
            <time className="ml-1" dateTime={at} title="北京时间 UTC+08:00">
              {timeLabel(at)}
            </time>
          )}
          {url && (
            <button className="bwo-link ml-1" onClick={() => openEvidenceUrl(url)}>
              #{archive.reference.number} ↗
            </button>
          )}
        </>
      )}
    </div>
  )
}

export function VersionOverviewPage({ options }: { options: VersionOverviewOptions }) {
  useWorkbenchScreenUsage('workbench-version-overview', true)
  const { repoId, hostId, version } = options
  const catalog = useVersionCatalogForRepo(repoId, hostId, 0, true)
  const selectedTree = options.selection
    ? catalog.worktrees.find(
        (tree) => !tree.isArchived && versionTreeKey(tree) === options.selection?.treeKey
      )
    : null
  const [refreshToken, setRefreshToken] = useState(0)
  const [focus, setFocus] = useState<string | null>(null)
  const projectId = useAppStore((state) => overviewProjectId(state, repoId))
  const sdlcEnabled = useAppStore((state) =>
    overviewExperimentEnabled(state.settings, projectId, 'sdlc')
  )
  const aiEnabled = useAppStore((state) =>
    overviewExperimentEnabled(state.settings, projectId, 'ai')
  )
  const { materials, features, membership, projectedPlan } = useVersionFacts(
    catalog,
    version,
    refreshToken,
    sdlcEnabled,
    options.selection
  )
  const milestoneSource = useMilestoneSource(catalog, refreshToken, sdlcEnabled)
  const { plan, acceptance } = materials
  const planDocument = plan.kind === 'ready' ? plan.document : null
  const taskReads = useCycleTaskReads({
    scope: catalog.scope ? { ...catalog.scope, workflow: 'plan' } : null,
    tasks: membership.references ?? undefined,
    taskPort: nativeTaskPort()
  })
  const planUnstarted =
    plan.kind === 'missing' ||
    Boolean(
      plan.kind === 'ready' &&
      plan.source === 'draft' &&
      planDocument &&
      !planDocument.goals.length &&
      !planDocument.workflow &&
      !planDocument.minutes &&
      !planDocument.summary.progress.trim() &&
      !planDocument.summary.risks.trim()
    )
  const entry = catalog.catalog?.entries.find((e) => e.version === version) ?? null
  const sourceLabel = hostId === LOCAL_EXECUTION_HOST_ID ? '本机' : '当前主机'
  const versionMissing =
    !catalog.loading &&
    !catalog.error &&
    !entry &&
    plan.kind === 'missing' &&
    acceptance.kind === 'missing'
  const projectName = useAppStore(
    (state) => findRepoForHost(state.repos, repoId, { hostId })?.displayName ?? '项目'
  )
  const workflow = (kind: 'plan' | 'acceptance') => {
    if (options.selection && !selectedTree) {
      toast.error('所选工作区已变化，请从版本侧栏重新选择。')
      return
    }
    navigateVersionWorkflow({
      catalog,
      version,
      workflow: kind,
      projectKey: repoId,
      worktrees: selectedTree && options.selection?.workflow === kind ? [selectedTree] : undefined
    })
  }
  const handledWorkflow = useRef<VersionOverviewOptions | null>(null)
  useEffect(() => {
    if (
      !options.workflow ||
      handledWorkflow.current === options ||
      (!catalog.materialReady && !entry?.workspaces.length) ||
      !entry
    ) {
      return
    }
    handledWorkflow.current = options
    navigateVersionWorkflow({ catalog, version, workflow: options.workflow, projectKey: repoId })
  }, [catalog, entry, options, repoId, version])
  const tasks = (goal?: { goalId: string; label: string; references: PlanningMaterial['tasks'] }) =>
    void openVersionTasks({ catalog, version, entry, goal })
  const materialErrors = overviewProblems(materials)
  const planningFailed = Boolean(milestoneSource.error || milestoneSource.formal?.problems.length)
  const milestoneFacts: MilestoneVersionFacts = {
    ...milestoneMaterialFacts(materials),
    plan: projectedPlan,
    features: features.features.map((feature) => {
      const current = catalog.scope
        ? nativeTaskReferenceReader.cached(catalog.scope, [feature.root.reference])?.[0]
        : null
      return {
        ...feature,
        currentTitle:
          current && current.kind !== 'unavailable' && current.item.type === 'issue'
            ? current.item.title
            : undefined
      }
    }),
    loading: features.loading,
    failed: Boolean(materialErrors.length || features.problems.length),
    stale:
      (!materialErrors.length || materials.stale === true) &&
      (!features.problems.length || features.stale === true)
  }
  const refresh = () => {
    void membership.refresh().then(() => taskReads.refresh())
    setRefreshToken((n) => n + 1)
    catalog.reload()
  }

  return (
    <VersionOverviewContent
      {...{
        version,
        projectName,
        materials,
        workflow,
        tasks,
        refresh,
        sourceLabel,
        planUnstarted,
        versionMissing,
        membership,
        taskReads
      }}
      loading={features.loading || catalog.loading}
      goalContent={
        sdlcEnabled
          ? (goal) => {
              const grouped = features.features.filter((feature) =>
                feature.members.some((member) => member.reference.goalId === goal.goalId)
              )

              return (
                <>
                  {grouped.map((feature) => (
                    <div
                      key={taskKey(feature.root.reference)}
                      ref={(node) => {
                        if (node && focus === feature.root.url) {
                          node.scrollIntoView({ block: 'center' })
                          setFocus(null)
                        }
                      }}
                    >
                      <FeatureCard
                        plannedHours={milestoneStageHours(
                          milestoneSource.formal?.problems.length
                            ? undefined
                            : milestoneSource.formal?.material,
                          milestoneFacts,
                          feature
                        )}
                        planningFailed={planningFailed}
                        feature={feature}
                        version={version}
                        historical={
                          acceptance.kind === 'ready' && acceptance.source === 'committed'
                        }
                        onVersion={(next, id) => {
                          setFocus(id)
                          openVersionOverview({
                            repoId,
                            hostId,
                            version: next,
                            milestoneOrigin: options.milestoneOrigin
                          })
                        }}
                      />
                    </div>
                  ))}
                  {features.loading && <p className="bwo-muted">正在读取特性与关联成果…</p>}
                </>
              )
            }
          : undefined
      }
      featureProblems={
        <>
          {sdlcEnabled && features.problems.length > 0 && (
            <details className="bwo-muted">
              <summary>部分任务或特性来源未读取（{features.problems.length}）</summary>
              {features.problems.map((text) => (
                <p key={text}>{text}</p>
              ))}
            </details>
          )}
          {sdlcEnabled && features.stale && features.readAt && (
            <p className="bwo-muted">
              特性来源刷新失败，保留上次快照：{timeLabel(features.readAt)}
            </p>
          )}
        </>
      }
      productivity={
        aiEnabled && (
          <WorkflowProductivity
            catalog={catalog}
            plan={projectedPlan}
            version={version}
            revision={plan.kind === 'ready' ? (plan.sourceCommit ?? plan.revision) : undefined}
            planState={plan.kind}
          />
        )
      }
    />
  )
}

function overviewProblems(materials: VersionOverviewMaterials) {
  const { plan, acceptance } = materials
  const materialErrors = [
    ...new Set([
      ...(materials.problems ?? []),
      ...[plan, acceptance].flatMap((doc) => (doc.kind === 'error' ? [doc.message] : []))
    ])
  ]

  return materialErrors
}

export function VersionOverviewContent({
  version,
  projectName,
  materials,
  workflow,
  tasks,
  refresh,
  sourceLabel,
  planUnstarted,
  versionMissing,
  membership,
  taskReads,
  loading,
  goalContent,
  featureProblems,
  productivity,
  managed,
  children
}: {
  version: string
  projectName: string
  materials: VersionOverviewMaterials
  workflow: (kind: 'plan' | 'acceptance') => void
  tasks: (goal?: { goalId: string; label: string; references: PlanningMaterial['tasks'] }) => void
  refresh: () => void
  sourceLabel?: string
  planUnstarted?: boolean
  versionMissing?: boolean
  membership: { references: PlanningMaterial['tasks'] | null; busy: boolean; error: string | null }
  taskReads: { reads: CycleTaskRead[] | null; busy: boolean; error: string | null }
  loading?: boolean
  goalContent?: (goal: PlanningMaterial['goals'][number]) => ReactNode
  featureProblems?: ReactNode
  productivity?: ReactNode
  managed?: {
    view: 'version' | 'plan' | 'acceptance' | 'tasks'
    openProject: () => void
    openVersion: () => void
    actions?: ReactNode
    updating?: boolean
    update?(): void
    priorPlan?: boolean
  }
  children?: ReactNode
}) {
  const heading = managed
    ? { version: '总览', plan: '计划', acceptance: '验收', tasks: '任务' }[managed.view]
    : '总览'
  const { plan, acceptance } = materials
  const planDocument = plan.kind === 'ready' ? plan.document : null
  const acceptanceDocument = acceptance.kind === 'ready' ? acceptance.document : null
  const materialErrors = overviewProblems(materials)
  const taskReadAt = taskReads.reads
    ?.map((read) => (read.kind === 'ready' ? read.task.readAt : read.readAt))
    .filter((at) => validTime(at))
    .sort()[0]

  const status =
    materialErrors.length > 0
      ? '状态未知'
      : plan.kind === 'loading' || acceptance.kind === 'loading'
        ? '读取中'
        : acceptance.kind === 'ready' && acceptance.source === 'committed'
          ? '已有正式验收'
          : planUnstarted
            ? '计划未制定'
            : plan.kind === 'ready' && plan.source === 'draft'
              ? '计划草稿'
              : '版本中'

  return (
    <main className="bwo-page scrollbar-sleek">
      <div className="mb-6 text-xs text-muted-foreground">
        {managed ? (
          <button className="bwo-link" onClick={managed.openProject}>
            {projectName}
          </button>
        ) : (
          projectName
        )}{' '}
        <span className="mx-2">›</span>{' '}
        {managed && managed.view !== 'version' ? (
          <button className="bwo-link" onClick={managed.openVersion}>
            {version}
          </button>
        ) : (
          version
        )}{' '}
        <span className="mx-2">›</span> {heading}
      </div>
      <header className="bwo-header">
        <h1>
          {version} 版本{heading}
        </h1>
        <span className="bwo-badge">{status}</span>
        <div className="ml-auto flex gap-1">
          {managed?.actions}
          {[
            { view: 'plan', label: '版本计划', Icon: CalendarDays, action: () => workflow('plan') },
            { view: 'tasks', label: '版本任务', Icon: ListTodo, action: () => tasks() },
            {
              view: 'acceptance',
              label: '版本验收',
              Icon: ClipboardCheck,
              action: () => workflow('acceptance')
            },
            {
              label: managed ? '更新资料' : '刷新来源',
              Icon: managed ? ArrowDownToLine : RefreshCw,
              action: managed?.update ?? refresh,
              target: 'workbench-version-overview-refresh',
              busy: managed
                ? managed.updating
                : loading || membership.busy || taskReads.busy || materials.refreshing
            }
          ]
            .filter(({ view }) => !managed || view !== managed.view)
            .map(({ label, Icon, action, busy, target }) => (
              <Tooltip key={label}>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={label}
                    data-contextual-tour-target={target}
                    onClick={action}
                    disabled={managed?.updating}
                  >
                    <Icon className={busy ? 'animate-spin' : undefined} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{label}</TooltipContent>
              </Tooltip>
            ))}
        </div>
        <WorkbenchVersionResultHelp
          screen="workbench-version-overview"
          enabled={heading === '总览' && plan.kind !== 'loading' && acceptance.kind !== 'loading'}
        />
      </header>
      <div className="bwo-meta">
        <span>
          负责人 ·{' '}
          {[
            ...new Set(
              planDocument?.goals
                .flatMap((g) => (g.owner ?? '').split(/[;；、]/).map((owner) => owner.trim()))
                .filter(Boolean)
            )
          ].join('、') || '未记录'}
        </span>
        <WorkflowProgress kind="plan" materials={materials} managed={!!managed} />
        <WorkflowProgress kind="acceptance" materials={materials} managed={!!managed} />
      </div>
      {materialErrors.length > 0 && (
        <div className="mb-4 text-sm text-destructive" role="status">
          <ErrorDetails summary="版本材料读取失败 · 查看详情" detail={materialErrors.join('\n')} />
          <button className="bwo-link" onClick={refresh}>
            重试
          </button>
        </div>
      )}
      {materialErrors.length > 0 && materials.readAt && (
        <p className="bwo-muted">可读内容保留至上次来源快照：{timeLabel(materials.readAt)}</p>
      )}
      {plan.kind === 'loading' && (
        <p className="bwo-muted" role="status">
          正在读取版本材料…
        </p>
      )}
      {managed?.priorPlan && (
        <p className="vc-notice">此处按验收时的计划展示，打开版本计划可查看最新归档。</p>
      )}
      {children ?? (
        <>
          {versionMissing && (
            <div className="bwo-empty">
              <h2>{sourceLabel}未同步该版本</h2>
              <p className="bwo-muted">
                {sourceLabel}已登记该项目，但没有这个版本的工作区或材料；不会改用其他主机的结果。
              </p>
            </div>
          )}
          {planUnstarted && !versionMissing && (
            <div className="bwo-empty">
              <h2>先明确这一版要交付什么</h2>
              <Button onClick={() => workflow('plan')}>开始制定版本计划</Button>
            </div>
          )}
          {planDocument?.goals.map((goal, index) => {
            const references =
              membership.references?.filter((task) => task.goalId === goal.goalId) ?? []
            const result = acceptanceDocument?.results.find((row) => row.goalId === goal.goalId)
            return (
              <section key={goal.goalId} className="bwo-goal">
                <div className="bwo-goal-heading">
                  <span className="bwo-muted">{goalOrdinal(index)}</span>
                  <h2>{goal.title}</h2>
                  <div className="bwo-goal-meta">
                    <span>负责人 · {goal.owner || '未记录'}</span>
                    <button
                      className="bwo-link"
                      disabled={!membership.references}
                      onClick={() =>
                        tasks({
                          goalId: goal.goalId,
                          label: `${goalOrdinal(index)} · ${goal.title}`,
                          references
                        })
                      }
                    >
                      {membership.references ? (
                        <>
                          目标任务 · {references.length} 项 ·{' '}
                          {unfinishedTaskLabel(references, taskReads.reads)} ↗
                        </>
                      ) : (
                        '目标任务 · 未知'
                      )}
                    </button>
                  </div>
                  <button
                    className="bwo-badge"
                    data-contextual-tour-target={
                      index === 0 ? 'workbench-version-overview-decision' : undefined
                    }
                    onClick={() => workflow('acceptance')}
                    title={result?.decision?.reason ?? result?.note ?? '打开本版验收记录'}
                  >
                    {result?.decision
                      ? DECISION_LABELS[result.decision.outcome]
                      : acceptance.kind === 'error'
                        ? '验收未知'
                        : '未记录验收'}{' '}
                    ↗
                  </button>
                </div>
                {goalContent?.(goal)}
              </section>
            )
          })}
          {membership.references?.some((task) => !task.goalId) && (
            <p className="bwo-muted py-4">
              未关联目标 · {membership.references.filter((task) => !task.goalId).length} 项{' '}
              <button className="bwo-link" onClick={() => tasks()}>
                查看版本任务 ↗
              </button>
            </p>
          )}
          {featureProblems}
          {(membership.error || taskReads.error) && (
            <ErrorDetails
              className="bwo-muted"
              summary="版本任务读取失败 · 查看详情"
              detail={membership.error ?? taskReads.error}
            />
          )}
          {Boolean(membership.references?.length) && (
            <p className="bwo-muted">
              未完成数按当前任务状态统计，目标是否达成以人工验收为准。
              {taskReads.busy
                ? ' 正在读取任务状态…'
                : taskReadAt && (
                    <span title="北京时间 UTC+08:00"> · 读取于 {timeLabel(taskReadAt)}</span>
                  )}
            </p>
          )}
          {productivity}
        </>
      )}
    </main>
  )
}
