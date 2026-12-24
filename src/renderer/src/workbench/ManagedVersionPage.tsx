import { managedDisplayName } from './shared-project-versions'
import { useManagedMaterialUpdate } from './managed-material-feedback'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { PlanningMaterial } from '../../../shared/workbench/version-material'
import { useManagedProject, type ManagedProject } from './ManagedProjectContext'
import { openManagedProject, useManagedDestination } from './project-destination'
import { acceptanceView } from './shared-project-data'
import { useSharedProjectIssues } from './shared-project-issues'
import { SharedProjectTasks } from './SharedProjectTasks'
import type { ViewState } from './version-cycle/ReadonlyMaterialSections'
import type { VersionOverviewMaterials } from './version-overview-materials'
import { VersionOverviewContent } from './version-overview-page'
import { useWorkbenchScreenUsage } from './workbench-screen-usage'

type View = 'version' | 'tasks'

export function ManagedVersionPage() {
  const project = useManagedProject()
  const destination = useManagedDestination()
  if (!project || !destination || destination.id !== project.id) {
    return null
  }
  const { view, version, goalId } = destination
  if (view !== 'version' && view !== 'tasks') {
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
    reload
  )
  useWorkbenchScreenUsage('workbench-version-overview', view === 'version')
  const list = useSharedProjectIssues(id, version, retry)
  const membership = {
    references: list && !list.failures.length ? list.issues.map((task) => task.reference) : null,
    error: list?.failures.join('\n') || null,
    busy: !list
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
  const pinned = view === 'version' && accepted.kind === 'acceptance' ? accepted : null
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
  const navigate = (target: View, goal?: string) => openManagedProject(id, target, version, goal)
  return (
    <VersionOverviewContent
      version={version}
      projectName={managedDisplayName(data)}
      materials={materials}
      workflow={(kind) => edit(kind, version)}
      tasks={(goal) => navigate('tasks', goal?.goalId)}
      refresh={reload}
      membership={membership}
      taskReads={{
        reads:
          list?.issues.map((task) => ({ kind: 'ready', reference: task.reference, task })) ?? null,
        error: null,
        busy: !list
      }}
      managed={{
        view,
        openProject: () => openManagedProject(id),
        openVersion: () => navigate('version'),
        updating: syncing,
        update: () => void updateMaterials(),
        priorPlan: !!priorPlan
      }}
    >
      {view === 'tasks' ? (
        <SharedProjectTasks projectId={id} plan={plan} list={list} goalId={goalId} />
      ) : null}
    </VersionOverviewContent>
  )
}
