import { createAcceptanceMaterial } from './version-acceptance/acceptance-model'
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
import { acceptedIssueEvidence } from './version-acceptance/acceptance-task-evidence'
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
  selectedRaw?: string
  snapshot: ProjectMaterialSnapshot
  path: string
  content: Content
  version?: string
}

export async function prepareEdit(
  anchorId: string,
  target: EditTarget,
  version?: string
): Promise<Editing> {
  const { workflow, data } = target
  if (data.project.id !== `local:${anchorId}`) {
    throw new Error('请从本机项目编辑。')
  }
  if (workflow === 'plan' || workflow === 'acceptance') {
    if (!MaterialVersion.safeParse(version).success) {
      throw new Error('请填写有效的版本号，例如 V1.0.0。')
    }
    if (
      !target.version &&
      data.plans.some((plan) => plan.version.toLowerCase() === version?.toLowerCase())
    ) {
      throw new Error('这个版本已有计划，请从版本侧栏打开计划。')
    }
  }
  const api = window.api.teamCollaboration
  const base = await api.projectMaterial({ action: 'ensure', anchorId })
  if (!base) {
    throw new Error('无法准备本机项目资料。')
  }
  if (!useAppStore.getState().repos.some((repo) => repo.id === base?.repo.id)) {
    await useAppStore.getState().fetchRepos({ runtimeEnvironmentId: null, throwOnError: true })
  }
  if (data.revision !== 'empty' && data.revision !== base.head) {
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
  const raw = snapshot.draft?.raw ?? snapshot.files[file]
  const state = { snapshot, path: file, version, selectedRaw: raw }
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
    if (!raw) {
      const failure = snapshot.prepared?.problems.find(
        (problem) => problem.workflow === 'plan' && problem.code !== 'prior-source-unavailable'
      )
      throw new Error(failure?.message ?? '本机计划初始化未完成，请核对里程碑后重试。')
    }
    const value = PlanningMaterialSchema.parse(JSON.parse(raw))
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
  const fresh = createAcceptanceMaterial({
    planRef: {
      kind: 'committed',
      version: plan.version,
      cycleId: plan.cycleId,
      revision,
      sourceCommit
    },
    plan: { document: plan, revision },
    cycleId: plan.cycleId
  })
  const value =
    existing?.planRef.revision === revision && existing.cycleId === plan.cycleId
      ? AcceptanceMaterialSchema.parse({
          ...existing,
          version: plan.version,
          planRef: fresh.planRef,
          results: fresh.results.map((empty) => ({
            ...(existing.results.find((row) => row.goalId === empty.goalId) ?? empty),
            decision: undefined
          }))
        })
      : fresh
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
    // Recheck every repository, but keep the evidence cited by each human
    // decision exactly as recorded on the acceptance board.
    const latest = await loadSharedProjectIssues(id, document.version)
    const decided = new Set(document.results.filter((row) => row.decision).map((row) => row.goalId))
    const frozen = acceptedIssueEvidence(document)
    if (frozen.some((item) => item.kind === 'unavailable')) {
      throw new Error('判断时部分任务未能读取，请刷新任务后重新核对受影响的目标。')
    }
    document.taskSnapshot = [
      ...frozen,
      ...latest.filter((item) => !item.reference.goalId || !decided.has(item.reference.goalId))
    ]
  } else {
    for (const row of document.results) {
      if (!row.decision?.recordedAt) {
        delete row.decision
      }
    }
  }
  return `${JSON.stringify(AcceptanceMaterialSchema.parse(document), null, 2)}\n`
}
