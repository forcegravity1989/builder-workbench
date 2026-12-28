import {
  AcceptanceMaterialSchema,
  PlanningMaterialSchema,
  type AcceptanceMaterial,
  type PlanningMaterial
} from './version-material'

export type DiffStatus = 'added' | 'modified' | 'removed' | 'unchanged'

export type FieldDiff<T = string> = {
  status: DiffStatus
  before: T | null
  after: T | null
}

export type DiffCounts = {
  added: number
  modified: number
  removed: number
}

export type PlanningGoal = PlanningMaterial['goals'][number]
export type AcceptanceResult = AcceptanceMaterial['results'][number]
export type AcceptanceArtifact = AcceptanceMaterial['preparedArtifacts'][number]

export type PlanningGoalDiff = {
  goalId: string
  status: DiffStatus
  before: PlanningGoal | null
  after: PlanningGoal | null
  fields: {
    title: FieldDiff<string>
    owner: FieldDiff<string>
    deadline: FieldDiff<string>
    acceptance: FieldDiff<string>
    deliverable: FieldDiff<string>
    metricTargets: FieldDiff<string>
  }
}

export type ListItemDiff = {
  key: string
  status: DiffStatus
  before: string | null
  after: string | null
}

export type PlanningMaterialDiff = {
  kind: 'plan'
  isNewFile: boolean
  base: PlanningMaterial | null
  head: PlanningMaterial
  counts: DiffCounts
  timeWindow: FieldDiff<string>
  progress: FieldDiff<string>
  risks: FieldDiff<string>
  goals: PlanningGoalDiff[]
  minutes: {
    status: DiffStatus
    confirmed: FieldDiff<boolean>
    consensus: ListItemDiff[]
    followups: ListItemDiff[]
  }
}

export type AcceptanceResultDiff = {
  goalId: string
  status: DiffStatus
  before: AcceptanceResult | null
  after: AcceptanceResult | null
  fields: {
    decision: FieldDiff<string>
    note: FieldDiff<string>
    nextStep: FieldDiff<string>
    progress: FieldDiff<string>
    readings: FieldDiff<string>
  }
}

export type AcceptanceArtifactDiff = {
  artifactId: string
  status: DiffStatus
  before: AcceptanceArtifact | null
  after: AcceptanceArtifact | null
}

export type AcceptanceMaterialDiff = {
  kind: 'acceptance'
  isNewFile: boolean
  base: AcceptanceMaterial | null
  head: AcceptanceMaterial
  counts: DiffCounts
  planRef: FieldDiff<string>
  demoEnv: FieldDiff<string>
  artifacts: AcceptanceArtifactDiff[]
  results: AcceptanceResultDiff[]
  minutes: {
    status: DiffStatus
    confirmed: FieldDiff<boolean>
    consensus: ListItemDiff[]
    followups: ListItemDiff[]
  }
}

export type ParsedCycleMaterialDiff =
  | { ok: true; diff: PlanningMaterialDiff | AcceptanceMaterialDiff }
  | { ok: false; error: string }

function normalizeText(value: string | undefined | null): string {
  return (value ?? '').trim()
}

function diffScalar<T>(
  before: T | null,
  after: T | null,
  isEqual = (a: T, b: T) => a === b
): FieldDiff<T> {
  if (before === null && after === null) {
    return { status: 'unchanged', before: null, after: null }
  }
  if (before === null && after !== null) {
    return { status: 'added', before: null, after }
  }
  if (before !== null && after === null) {
    return { status: 'removed', before, after: null }
  }
  if (before !== null && after !== null && isEqual(before, after)) {
    return { status: 'unchanged', before, after }
  }
  return { status: 'modified', before, after }
}

function diffText(
  before: string | undefined | null,
  after: string | undefined | null
): FieldDiff<string> {
  const b = normalizeText(before)
  const a = normalizeText(after)
  return diffScalar(b || null, a || null)
}

function formatMetricTargets(goal: PlanningGoal | null): string {
  if (!goal?.metricTargets?.length) {
    return ''
  }
  return goal.metricTargets.map((item) => `${item.ref.name} → ${item.target}`).join('\n')
}

function formatTimeWindow(material: PlanningMaterial | null): string {
  const tw = material?.timeWindow
  if (!tw) {
    return ''
  }
  return `${tw.start} ~ ${tw.end}`
}

function formatDemoEnv(material: AcceptanceMaterial | null): string {
  const env = material?.demoEnv
  if (!env) {
    return ''
  }
  if (env.kind === 'url') {
    return env.label ? `${env.label} (${env.url})` : env.url
  }
  return env.detail
}

function formatPlanRef(material: AcceptanceMaterial | null): string {
  const ref = material?.planRef
  if (!ref) {
    return ''
  }
  return ref.kind === 'committed'
    ? `${ref.version} @ ${ref.sourceCommit.slice(0, 7)}`
    : `${ref.version} (草稿)`
}

function formatDecision(result: AcceptanceResult | null): string {
  if (!result?.decision) {
    return ''
  }
  return `${result.decision.outcome} (${result.decision.recordedAt})`
}

function formatReadings(result: AcceptanceResult | null): string {
  if (!result?.readings?.length) {
    return ''
  }
  return result.readings
    .map(
      (item) =>
        `${item.ref.name}: ${item.value}${item.unit ? ` ${item.unit}` : ''}${item.sub ? ` (${item.sub})` : ''}`
    )
    .join('\n')
}

function diffStringList(baseList: readonly string[], headList: readonly string[]): ListItemDiff[] {
  const baseSet = new Set(baseList)
  const headSet = new Set(headList)
  const items: ListItemDiff[] = []
  for (let index = 0; index < headList.length; index++) {
    const text = headList[index]
    items.push({
      key: `head:${index}:${text}`,
      status: baseSet.has(text) ? 'unchanged' : 'added',
      before: baseSet.has(text) ? text : null,
      after: text
    })
  }
  for (let index = 0; index < baseList.length; index++) {
    const text = baseList[index]
    if (!headSet.has(text)) {
      items.push({
        key: `base:${index}:${text}`,
        status: 'removed',
        before: text,
        after: null
      })
    }
  }
  return items
}

function diffFollowups(
  baseList: readonly { id: string; text: string; closed?: boolean }[],
  headList: readonly { id: string; text: string; closed?: boolean }[]
): ListItemDiff[] {
  const baseById = new Map(baseList.map((item) => [item.id, item]))
  const headById = new Map(headList.map((item) => [item.id, item]))
  const format = (item: { text: string; closed?: boolean }) =>
    item.closed ? `${item.text}（已落实）` : item.text
  const items: ListItemDiff[] = []
  for (const item of headList) {
    const prev = baseById.get(item.id)
    if (!prev) {
      items.push({ key: item.id, status: 'added', before: null, after: format(item) })
    } else {
      const beforeText = format(prev)
      const afterText = format(item)
      items.push({
        key: item.id,
        status: beforeText === afterText ? 'unchanged' : 'modified',
        before: beforeText,
        after: afterText
      })
    }
  }
  for (const item of baseList) {
    if (!headById.has(item.id)) {
      items.push({ key: item.id, status: 'removed', before: format(item), after: null })
    }
  }
  return items
}

function aggregateStatus(statuses: readonly DiffStatus[]): DiffStatus {
  const nonUnchanged = statuses.filter((s) => s !== 'unchanged')
  if (nonUnchanged.length === 0) {
    return 'unchanged'
  }
  if (nonUnchanged.every((s) => s === 'added')) {
    return 'added'
  }
  if (nonUnchanged.every((s) => s === 'removed')) {
    return 'removed'
  }
  return 'modified'
}

function bumpCount(counts: DiffCounts, status: DiffStatus): void {
  if (status === 'added') {
    counts.added += 1
  } else if (status === 'modified') {
    counts.modified += 1
  } else if (status === 'removed') {
    counts.removed += 1
  }
}

export function computePlanningMaterialDiff(
  base: PlanningMaterial | null,
  head: PlanningMaterial
): PlanningMaterialDiff {
  const counts: DiffCounts = { added: 0, modified: 0, removed: 0 }
  const timeWindow = diffText(formatTimeWindow(base), formatTimeWindow(head))
  const progress = diffText(base?.summary.progress, head.summary.progress)
  const risks = diffText(base?.summary.risks, head.summary.risks)
  bumpCount(counts, timeWindow.status)
  bumpCount(counts, progress.status)
  bumpCount(counts, risks.status)

  const baseGoals = new Map((base?.goals ?? []).map((goal) => [goal.goalId, goal]))
  const headGoalIds = new Set(head.goals.map((goal) => goal.goalId))
  const goals: PlanningGoalDiff[] = []

  for (const goal of head.goals) {
    const prev = baseGoals.get(goal.goalId) ?? null
    const fields = {
      title: diffText(prev?.title, goal.title),
      owner: diffText(prev?.owner, goal.owner),
      deadline: diffText(prev?.deadline, goal.deadline),
      acceptance: diffText(prev?.acceptance, goal.acceptance),
      deliverable: diffText(prev?.deliverable, goal.deliverable),
      metricTargets: diffText(formatMetricTargets(prev), formatMetricTargets(goal))
    }
    const status: DiffStatus = !prev
      ? 'added'
      : Object.values(fields).some((field) => field.status !== 'unchanged')
        ? 'modified'
        : 'unchanged'
    bumpCount(counts, status)
    goals.push({ goalId: goal.goalId, status, before: prev, after: goal, fields })
  }

  for (const prev of base?.goals ?? []) {
    if (!headGoalIds.has(prev.goalId)) {
      const fields = {
        title: diffText(prev.title, null),
        owner: diffText(prev.owner, null),
        deadline: diffText(prev.deadline, null),
        acceptance: diffText(prev.acceptance, null),
        deliverable: diffText(prev.deliverable, null),
        metricTargets: diffText(formatMetricTargets(prev), null)
      }
      bumpCount(counts, 'removed')
      goals.push({ goalId: prev.goalId, status: 'removed', before: prev, after: null, fields })
    }
  }

  const confirmed = diffScalar(
    base?.minutes ? base.minutes.confirmed : null,
    head.minutes ? head.minutes.confirmed : null
  )
  const consensus = diffStringList(base?.minutes?.consensus ?? [], head.minutes?.consensus ?? [])
  const followups = diffFollowups(base?.minutes?.followups ?? [], head.minutes?.followups ?? [])
  const minutesStatus = aggregateStatus([
    confirmed.status,
    ...consensus.map((item) => item.status),
    ...followups.map((item) => item.status)
  ])
  bumpCount(counts, minutesStatus)

  return {
    kind: 'plan',
    isNewFile: base === null,
    base,
    head,
    counts,
    timeWindow,
    progress,
    risks,
    goals,
    minutes: {
      status: minutesStatus,
      confirmed,
      consensus,
      followups
    }
  }
}

export function computeAcceptanceMaterialDiff(
  base: AcceptanceMaterial | null,
  head: AcceptanceMaterial
): AcceptanceMaterialDiff {
  const counts: DiffCounts = { added: 0, modified: 0, removed: 0 }
  const planRef = diffText(formatPlanRef(base), formatPlanRef(head))
  const demoEnv = diffText(formatDemoEnv(base), formatDemoEnv(head))
  bumpCount(counts, planRef.status)
  bumpCount(counts, demoEnv.status)

  const baseArtifacts = new Map(
    (base?.preparedArtifacts ?? []).map((item) => [item.artifactId, item])
  )
  const headArtifactIds = new Set(head.preparedArtifacts.map((item) => item.artifactId))
  const artifacts: AcceptanceArtifactDiff[] = []
  for (const item of head.preparedArtifacts) {
    const prev = baseArtifacts.get(item.artifactId) ?? null
    const status: DiffStatus = !prev
      ? 'added'
      : prev.kind === item.kind && prev.location === item.location
        ? 'unchanged'
        : 'modified'
    bumpCount(counts, status)
    artifacts.push({ artifactId: item.artifactId, status, before: prev, after: item })
  }
  for (const prev of base?.preparedArtifacts ?? []) {
    if (!headArtifactIds.has(prev.artifactId)) {
      bumpCount(counts, 'removed')
      artifacts.push({ artifactId: prev.artifactId, status: 'removed', before: prev, after: null })
    }
  }

  const baseResults = new Map((base?.results ?? []).map((item) => [item.goalId, item]))
  const headResultIds = new Set(head.results.map((item) => item.goalId))
  const results: AcceptanceResultDiff[] = []

  for (const item of head.results) {
    const prev = baseResults.get(item.goalId) ?? null
    const fields = {
      decision: diffText(formatDecision(prev), formatDecision(item)),
      note: diffText(prev?.note, item.note),
      nextStep: diffText(prev?.nextStep, item.nextStep),
      progress: diffText(prev?.progress, item.progress),
      readings: diffText(formatReadings(prev), formatReadings(item))
    }
    const status: DiffStatus = !prev
      ? 'added'
      : Object.values(fields).some((field) => field.status !== 'unchanged')
        ? 'modified'
        : 'unchanged'
    bumpCount(counts, status)
    results.push({ goalId: item.goalId, status, before: prev, after: item, fields })
  }
  for (const prev of base?.results ?? []) {
    if (!headResultIds.has(prev.goalId)) {
      const fields = {
        decision: diffText(formatDecision(prev), null),
        note: diffText(prev.note, null),
        nextStep: diffText(prev.nextStep, null),
        progress: diffText(prev.progress, null),
        readings: diffText(formatReadings(prev), null)
      }
      bumpCount(counts, 'removed')
      results.push({ goalId: prev.goalId, status: 'removed', before: prev, after: null, fields })
    }
  }

  const confirmed = diffScalar(
    base?.minutes ? base.minutes.confirmed : null,
    head.minutes ? head.minutes.confirmed : null
  )
  const consensus = diffStringList(base?.minutes?.consensus ?? [], head.minutes?.consensus ?? [])
  const followups = diffFollowups(base?.minutes?.followups ?? [], head.minutes?.followups ?? [])
  const minutesStatus = aggregateStatus([
    confirmed.status,
    ...consensus.map((item) => item.status),
    ...followups.map((item) => item.status)
  ])
  bumpCount(counts, minutesStatus)

  return {
    kind: 'acceptance',
    isNewFile: base === null,
    base,
    head,
    counts,
    planRef,
    demoEnv,
    artifacts,
    results,
    minutes: {
      status: minutesStatus,
      confirmed,
      consensus,
      followups
    }
  }
}

function parseJsonObject(
  raw: string,
  label: string
): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(raw) }
  } catch (error) {
    return {
      ok: false,
      error: `${label} JSON 格式无效：${error instanceof Error ? error.message : String(error)}`
    }
  }
}

export function parseAndDiffPlanningPr(
  baseJson: string | null,
  headJson: string | null
): ParsedCycleMaterialDiff {
  if (!headJson || !headJson.trim()) {
    return { ok: false, error: '未读取到 PR 分支的计划材料内容' }
  }
  const headRaw = parseJsonObject(headJson, 'PR 分支')
  if (!headRaw.ok) {
    return headRaw
  }
  const headParsed = PlanningMaterialSchema.safeParse(headRaw.value)
  if (!headParsed.success) {
    return {
      ok: false,
      error: `PR 分支计划材料结构校验失败：${headParsed.error.issues[0]?.message ?? '格式不兼容'}`
    }
  }
  let baseDoc: PlanningMaterial | null = null
  if (baseJson && baseJson.trim()) {
    const baseRaw = parseJsonObject(baseJson, '主干基线')
    if (baseRaw.ok) {
      const baseParsed = PlanningMaterialSchema.safeParse(baseRaw.value)
      if (baseParsed.success) {
        baseDoc = baseParsed.data
      }
    }
  }
  return { ok: true, diff: computePlanningMaterialDiff(baseDoc, headParsed.data) }
}

export function parseAndDiffAcceptancePr(
  baseJson: string | null,
  headJson: string | null
): ParsedCycleMaterialDiff {
  if (!headJson || !headJson.trim()) {
    return { ok: false, error: '未读取到 PR 分支的验收材料内容' }
  }
  const headRaw = parseJsonObject(headJson, 'PR 分支')
  if (!headRaw.ok) {
    return headRaw
  }
  const headParsed = AcceptanceMaterialSchema.safeParse(headRaw.value)
  if (!headParsed.success) {
    return {
      ok: false,
      error: `PR 分支验收材料结构校验失败：${headParsed.error.issues[0]?.message ?? '格式不兼容'}`
    }
  }
  let baseDoc: AcceptanceMaterial | null = null
  if (baseJson && baseJson.trim()) {
    const baseRaw = parseJsonObject(baseJson, '主干基线')
    if (baseRaw.ok) {
      const baseParsed = AcceptanceMaterialSchema.safeParse(baseRaw.value)
      if (baseParsed.success) {
        baseDoc = baseParsed.data
      }
    }
  }
  return { ok: true, diff: computeAcceptanceMaterialDiff(baseDoc, headParsed.data) }
}
