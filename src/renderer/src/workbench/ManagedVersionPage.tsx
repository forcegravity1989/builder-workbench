import { useManagedMaterialUpdate } from './managed-material-feedback'
import { ShareVersionMaterial } from './version-cycle/ManagedArchive'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { PlanningMaterial } from '../../../shared/workbench/version-material'
import { useManagedProject, type ManagedProject } from './ManagedProjectContext'
import { openManagedProject, useManagedDestination } from './project-destination'
import { acceptanceView } from './shared-project-data'
import { useSharedProjectIssues } from './shared-project-issues'
import { SharedProjectTasks } from './SharedProjectTasks'
import { ReadonlyMaterialSections, type ViewState } from './version-cycle/ReadonlyMaterialSections'
import type { VersionOverviewMaterials } from './version-overview-materials'
import { VersionOverviewContent } from './version-overview-page'
import { useWorkbenchScreenUsage } from './workbench-screen-usage'

type View = 'version' | 'plan' | 'tasks' | 'acceptance'

export function ManagedVersionPage() {
  const project = useManagedProject()
  const destination = useManagedDestination()
  if (!project || !destination || destination.id !== project.id) {
    return null
  }
  const { view, version, goalId } = destination
  if (view !== 'version' && view !== 'plan' && view !== 'tasks' && view !== 'acceptance') {
    return null
  }
  const { data, id } = project
  const plan = data.plans.find((item) => item.version === version)
  if (!plan) {
    return (
      <main className="bwo-page">
        <div className="bwo-empty">
          <h2>未找到该版本的归档计划</h2>
          <Button onClick={() => openManagedProject(id)}>返回项目总览</Button>
        </div>
      </main>
    )
  }
  return (
    <ManagedVersion
      key={JSON.stringify([data.project.associationKey, data.revision, version])}
      project={project}
      plan={plan}
      view={view}
      goalId={goalId}
    />
  )
}

function ManagedVersion({
  project,
  plan,
  view,
  goalId
}: {
  project: ManagedProject
  plan: PlanningMaterial
  view: View
  goalId?: string
}) {
  const { id, data, owner, edit, refresh } = project
  const { version } = plan
  const [retry, setRetry] = useState(0)
  const reload = () => {
    setRetry((n) => n + 1)
    refresh()
  }
  const { syncing, updateMaterials } = useManagedMaterialUpdate(
    owner?.id,
    id,
    project.current,
    reload,
    view === 'plan' || view === 'acceptance' ? { workflow: view, version } : undefined
  )
  useWorkbenchScreenUsage('workbench-version-overview', view === 'version')
  const live = view !== 'acceptance'
  const list = useSharedProjectIssues(id, live ? version : undefined, retry)
  const membership = {
    references: list && !list.failures.length ? list.issues.map((task) => task.reference) : null,
    error: list?.failures.join('\n') || null,
    busy: live && !list
  }
  const planPath = `.bw/planning/${version}/data.json`
  const acceptancePath = `.bw/planning/${version}/acceptance.json`
  const planRef = data.project.fileRevisions?.[planPath]
  const acceptanceRef = data.project.fileRevisions?.[acceptancePath]
  const [accepted, setAccepted] = useState<ViewState>(() =>
    data.files[acceptancePath]
      ? { kind: 'loading' }
      : { kind: 'missing', message: '尚无已归档验收。' }
  )
  useEffect(() => {
    if (!data.files[acceptancePath]) {
      return
    }
    let active = true
    void acceptanceView(data, version).then(
      (value) => {
        if (active) {
          setAccepted(value)
        }
      },
      (cause) => {
        if (active) {
          setAccepted({ kind: 'error', summary: '验收资料读取失败', detail: cause })
        }
      }
    )
    return () => {
      active = false
    }
  }, [data, version, acceptancePath, retry])

  // Use the same fixed plan as the single-repository overview for human conclusions.
  // Opening the plan itself still shows the current archive.
  const pinned =
    (view === 'version' || view === 'acceptance') && accepted.kind === 'acceptance'
      ? accepted
      : null
  const priorPlan = pinned && JSON.stringify(pinned.plan) !== JSON.stringify(plan)
  const materials: VersionOverviewMaterials = {
    plan: {
      kind: 'ready',
      document: pinned?.plan ?? plan,
      source: 'committed',
      acceptedAt: priorPlan ? undefined : planRef?.publishedAt
    },
    acceptance:
      accepted.kind === 'acceptance'
        ? {
            kind: 'ready',
            document: accepted.document,
            source: 'committed',
            acceptedAt: acceptanceRef?.publishedAt
          }
        : accepted.kind === 'missing'
          ? { kind: 'missing' }
          : accepted.kind === 'error'
            ? {
                kind: 'error',
                message:
                  accepted.detail instanceof Error ? accepted.detail.message : accepted.summary
              }
            : { kind: 'loading' },
    prStatuses: { plan: null, acceptance: null }
  }
  const readonly: ViewState =
    view === 'plan'
      ? {
          kind: 'plan',
          document: plan,
          sourceCommit: planRef?.revision ?? data.revision,
          committedAt: planRef?.publishedAt ?? ''
        }
      : accepted
  const navigate = (target: View, goal?: string) => openManagedProject(id, target, version, goal)
  const actions =
    owner && (view === 'plan' || view === 'acceptance') ? (
      <>
        <ShareVersionMaterial workflow={view} version={version} disabled={syncing} />
        <Button size="sm" variant="outline" disabled={syncing} onClick={() => edit(view, version)}>
          {view === 'plan' ? '编辑计划' : accepted.kind === 'missing' ? '开始验收' : '编辑验收'}
        </Button>
      </>
    ) : null
  return (
    <VersionOverviewContent
      version={version}
      projectName={data.project.name}
      materials={materials}
      workflow={(kind) => (owner ? edit(kind, version) : navigate(kind))}
      tasks={(goal) => navigate('tasks', goal?.goalId)}
      refresh={reload}
      membership={membership}
      taskReads={{
        reads:
          list?.issues.map((task) => ({ kind: 'ready', reference: task.reference, task })) ?? null,
        error: null,
        busy: live && !list
      }}
      managed={{
        view,
        openProject: () => openManagedProject(id),
        openVersion: () => navigate('version'),
        actions,
        updating: syncing,
        update: () => void updateMaterials(),
        priorPlan: !!priorPlan
      }}
    >
      {view === 'tasks' ? (
        <SharedProjectTasks projectId={id} plan={plan} list={list} goalId={goalId} />
      ) : view === 'version' ? null : (
        readonly.kind !== 'error' && (
          <div className="vc-readonly">
            <ReadonlyMaterialSections scope={null} sharedMembership={membership} state={readonly} />
          </div>
        )
      )}
    </VersionOverviewContent>
  )
}
