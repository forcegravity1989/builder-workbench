import { useAppStore } from '@/store'
import type {
  ProjectMaterialWorkflow,
  ProjectMaterialSnapshot
} from '../../../shared/workbench/project-material'
import {
  PROJECT_TOML_REL,
  parseProjectToml,
  renderProjectToml,
  EMPTY_CHARTER,
  type ProjectCharter
} from '../../../shared/workbench/project-charter'
import {
  MILESTONES_PATH,
  MilestoneMaterialSchema,
  MilestoneWorkingMaterialSchema,
  emptyMilestones,
  type MilestoneMaterial
} from '../../../shared/workbench/project-milestones'
import {
  PlanningMaterialSchema,
  AcceptanceMaterialSchema,
  type AcceptanceMaterial,
  type PlanningMaterial,
  MaterialVersion
} from '../../../shared/workbench/version-material'
import { loadSharedProjectIssues } from './shared-project-issues'
import { projectFileRevision, type Loaded } from './shared-project-data'

export type EditTarget = {
  workflow: ProjectMaterialWorkflow
  version?: string
  title: string
  data: Loaded
}
type Content =
  | { kind: 'plan'; value: PlanningMaterial }
  | { kind: 'acceptance'; value: AcceptanceMaterial; plan: PlanningMaterial }
  | { kind: 'charter'; value: ProjectCharter }
  | { kind: 'milestones'; value: MilestoneMaterial }

export type Editing = {
  differentDraft?: boolean
  snapshot: ProjectMaterialSnapshot
  path: string
  content: Content
  version?: string
}

export async function prepareEdit(
  anchorId: string,
  target: EditTarget,
  version?: string,
  source?: 'team' | 'draft'
): Promise<Editing> {
  const { workflow, data } = target
  const local = data.project.id.startsWith('local:')
  if (workflow === 'plan' || workflow === 'acceptance') {
    if (!MaterialVersion.safeParse(version).success) {
      throw new Error('请填写有效的版本号，例如 V1.0.0。')
    }
    if (
      !target.version &&
      data.plans.some((plan) => plan.version.toLowerCase() === version?.toLowerCase())
    ) {
      throw new Error('这个版本已有计划，请从项目总览选择编辑计划。')
    }
  }
  const api = window.api.teamCollaboration
  let base = await api.projectMaterial({ action: 'ensure', anchorId })
  if (!base) {
    throw new Error('无法准备本机项目资料。')
  }
  if (!useAppStore.getState().repos.some((repo) => repo.id === base?.repo.id)) {
    await useAppStore.getState().fetchRepos({ runtimeEnvironmentId: null, throwOnError: true })
  }
  if (!local) {
    base = await api.projectMaterial(
      { action: 'import', anchorId, expectedHead: base.head },
      data.project.id,
      data.revision
    )
  } else if (data.revision !== 'empty' && data.revision !== base.head) {
    throw new Error('本机归档已更新，请刷新后重试。')
  }
  const snapshot = await api.projectMaterial({ action: 'prepare', anchorId, workflow, version })
  if (!snapshot || snapshot.head !== base?.head) {
    throw new Error('项目资料已变化，请刷新后重试。')
  }
  const failed = snapshot.prepared?.steps.find(
    (step) => step.workflow === workflow && step.state === 'failed'
  )
  if (failed) {
    throw new Error(
      snapshot.prepared?.problems.find((problem) => problem.workflow === workflow)?.message ??
        '工作区准备未完成，请重新读取。'
    )
  }
  const file =
    workflow === 'charter'
      ? PROJECT_TOML_REL
      : workflow === 'milestones'
        ? MILESTONES_PATH
        : `.bw/planning/${version}/${workflow === 'plan' ? 'data' : 'acceptance'}.json`
  const official = snapshot.files[file]
  const differentDraft = !local && !!official && !!snapshot.draft && snapshot.draft.raw !== official
  const raw = differentDraft && source !== 'draft' ? official : (snapshot.draft?.raw ?? official)
  const state = { snapshot, path: file, version, differentDraft: differentDraft && !source }
  if (workflow === 'charter') {
    return {
      ...state,
      content: {
        kind: 'charter',
        value: raw ? parseProjectToml(raw) : { ...EMPTY_CHARTER, name: data.project.name }
      }
    }
  }
  if (workflow === 'milestones') {
    return {
      ...state,
      content: {
        kind: 'milestones',
        value: raw ? MilestoneWorkingMaterialSchema.parse(JSON.parse(raw)) : emptyMilestones()
      }
    }
  }
  const plan = data.plans.find((row) => row.version === version)
  if (workflow === 'plan') {
    const scheduled = data.files[MILESTONES_PATH]
      ? MilestoneMaterialSchema.parse(JSON.parse(data.files[MILESTONES_PATH])).versionPlans?.find(
          (row) => row.version === version
        )
      : undefined
    const value = PlanningMaterialSchema.parse(
      raw
        ? JSON.parse(raw)
        : {
            schema_version: 3,
            version,
            cycleId: scheduled?.cycleId ?? crypto.randomUUID(),
            timeWindow: scheduled?.timeWindow,
            summary: { progress: '', risks: '' },
            goals: [{ goalId: 'G1', title: '', metricTargets: [] }],
            tasks: []
          }
    )
    if (!plan && !value.goals.length) {
      value.goals.push({ goalId: 'G1', title: '', metricTargets: [] })
    }
    if (value.version !== version || (plan && plan.cycleId !== value.cycleId)) {
      throw new Error('工作稿对应其他版本，请在原工作区核对。')
    }
    if (plan?.goals.some((goal) => !value.goals.some((row) => row.goalId === goal.goalId))) {
      throw new Error('工作稿缺少已归档的目标。请返回并从归档继续，或在会话中补全原目标。')
    }
    return { ...state, content: { kind: 'plan', value } }
  }
  if (!plan) {
    throw new Error('请先归档计划。')
  }
  const path = `.bw/planning/${version}/data.json`
  const revision = await projectFileRevision(data.files[path])
  const sourceCommit = data.project.fileRevisions?.[path]?.revision ?? data.revision
  const existing = raw ? AcceptanceMaterialSchema.parse(JSON.parse(raw)) : undefined

  // Never carry human conclusions forward from a different plan or trust new ones in an agent draft.
  const same = existing?.planRef.revision === revision && existing.cycleId === plan.cycleId
  const value = AcceptanceMaterialSchema.parse({
    ...(same ? existing : { preparedArtifacts: [] }),
    schema_version: 3,
    cycleId: plan.cycleId,
    version,
    planRef: { kind: 'committed', version, cycleId: plan.cycleId, revision, sourceCommit },
    results: plan.goals.map(({ goalId }) => {
      const result = same ? existing.results.find((row) => row.goalId === goalId) : undefined
      return {
        ...(result ?? { goalId, note: '', nextStep: '', readings: [] }),
        decision: undefined
      }
    })
  })
  return { ...state, content: { kind: 'acceptance', value, plan } }
}

export async function serializeEdit(edit: Editing, id: string, archive: boolean) {
  const content = edit.content
  if (content.kind === 'charter') {
    if (!content.value.name.trim()) {
      throw new Error('请填写项目名称。')
    }
    return renderProjectToml(content.value)
  }
  if (content.kind === 'milestones') {
    if (
      archive &&
      content.value.milestones.some((node) => !node.outcome.trim() || (!node.month && !node.date))
    ) {
      throw new Error('请填写日期和里程碑成果。')
    }
    const schema = archive ? MilestoneMaterialSchema : MilestoneWorkingMaterialSchema
    return `${JSON.stringify(schema.parse(content.value), null, 2)}\n`
  }
  if (content.kind === 'plan') {
    if (
      archive &&
      (!content.value.goals.length || content.value.goals.some((goal) => !goal.title.trim()))
    ) {
      throw new Error('请为每个目标填写标题。')
    }
    return `${JSON.stringify(PlanningMaterialSchema.parse(content.value), null, 2)}\n`
  }
  const document = structuredClone(content.value)
  if (archive) {
    document.taskSnapshot = await loadSharedProjectIssues(id, document.version)
    const revision = await projectFileRevision(JSON.stringify(document))
    for (const row of document.results) {
      if (row.decision && !row.decision.recordedAt) {
        row.decision.recordedAt = new Date().toISOString()
        row.decision.materialRevision = revision
        row.decision.reason = row.note
      }
    }
  } else {
    for (const row of document.results) {
      if (!row.decision?.recordedAt) {
        delete row.decision
      }
    }
  }
  return `${JSON.stringify(AcceptanceMaterialSchema.parse(document), null, 2)}\n`
}
