import { ShareError } from './errors.mjs'

// bw-share deploys as a standalone Node service. Only fields safe for the audience of a
// published document may cross this boundary, even where BW's local schema preserves extras.
export const text = (v) =>
  typeof v === 'string' &&
  !/\p{Cc}/u.test(v.replace(/[\r\n\t]/g, '')) &&
  v.isWellFormed() &&
  !/(?:\b[a-z]:[\\/]|\\\\[^\\\s]+\\|\/(?:Users|home)\/[^/\s]+\/|file:\/\/|https?:\/\/[^/\s]+@|-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_)[\w-]{16,}|(?:access_token|api_key|password|authorization)\s*[:=]\s*\S)/iu.test(
    v
  )
const id = (v) => text(v) && v.length <= 512 && v.trim() === v && !!v
const boolean = (v) => typeof v === 'boolean'
const number = (v) => Number.isSafeInteger(v) && v > 0
const oneOf =
  (...values) =>
  (v) =>
    values.includes(v)
const optional = (check) => (v) => v === undefined || check(v)
const nullable = (check) => (v) => v == null || check(v)
const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const fields = (schema) => (v) =>
  record(v) &&
  Object.keys(v).every((key) => Object.hasOwn(schema, key)) &&
  Object.entries(schema).every(([key, check]) => check(v[key]))
const list =
  (check, max = 2000) =>
  (v) =>
    Array.isArray(v) && v.length <= max && v.every(check)
const dictionary = (check) => (v) =>
  record(v) && Object.entries(v).every(([key, value]) => id(key) && check(value))
const unique = (rows, key) => new Set(rows.map((row) => row[key])).size === rows.length
const date = (v) =>
  typeof v === 'string' &&
  /^\d{4}-\d\d-\d\d$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString().startsWith(v)
const clock = (v) =>
  id(v) && /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/.test(v) && date(v.slice(0, 10))
const instant = (v) =>
  id(v) &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(v) &&
  date(v.slice(0, 10)) &&
  Number.isFinite(Date.parse(v))
const timeWindow = (v) => fields({ start: date, end: date })(v) && v.start <= v.end
const revision = (v) => typeof v === 'string' && /^sha256:[a-f0-9]{64}$/.test(v)
const commit = (v) => typeof v === 'string' && /^[a-f0-9]{40}$/.test(v)
const version = (v) =>
  id(v) &&
  !/^[.]|[.]$|[<>:"/\\|?*\p{Cc}]|^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)|^template$/iu.test(
    v
  )
const milestoneId = (v) => id(v) && v.length <= 160
const milestoneNode = fields({
  id: milestoneId,
  date: optional(date),
  month: optional((v) => id(v) && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(v)),
  outcome: (v) => text(v) && !!v.trim() && v.trim().length <= 200
})
const milestone = fields({
  schema_version: oneOf(4),
  milestones: list((v) => milestoneNode(v) && !!v.date !== !!v.month),
  features: list(
    fields({
      id: milestoneId,
      title: (v) => text(v) && !!v.trim() && v.trim().length <= 200,
      owner: (v) => text(v) && v.trim().length <= 100,
      deliveries: list(
        fields({
          id: milestoneId,
          phase: oneOf('Build', 'Maintain'),
          timeWindow: optional(fields({ start: clock, end: clock }))
        }),
        100
      )
    })
  ),
  versionPlans: optional(
    list(fields({ cycleId: milestoneId, version, timeWindow: optional(timeWindow) }))
  )
})
function milestones(v) {
  if (!milestone(v)) {
    return false
  }
  const plans = v.versionPlans ?? []
  return (
    unique(v.milestones, 'id') &&
    unique(v.features, 'id') &&
    unique(plans, 'cycleId') &&
    new Set(plans.map((row) => row.version.toLowerCase())).size === plans.length
  )
}

const reference = { version, cycleId: id, revision, sourceCommit: commit }
const identity = { schema_version: oneOf(3), version, cycleId: id }
const workflow = (...stages) => optional(fields({ stage: oneOf(...stages), updatedAt: instant }))
const minutes = (planning) =>
  optional(
    (v) =>
      fields({
        consensus: list(text),
        followups: list(fields({ id, text, closed: planning ? boolean : optional(boolean) })),
        confirmed: boolean,
        confirmedAt: optional(instant),
        updatedAt: optional(instant),
        sources: optional(text)
      })(v) && unique(v.followups, 'id')
  )
const provider = oneOf('github', 'codehub')
const taskRef = fields({ provider, repository: id, number, goalId: optional(id) })
const sourceIdentity = (v) =>
  v?.provider === 'github'
    ? fields({ provider, owner: id, repo: id, host: nullable(id) })(v)
    : fields({ provider, host: nullable(id), project: nullable(id) })(v)
const taskSource = fields({
  kind: oneOf('task-source'),
  provider,
  projectId: id,
  hostId: oneOf('local'),
  repoId: nullable(id),
  projectHostSetupId: nullable(id),
  providerIdentity: nullable(sourceIdentity),
  accountLabel: optional(oneOf(null)),
  localTaskAccount: optional(boolean)
})
const task = fields({
  kind: oneOf('ready'),
  reference: taskRef,
  source: taskSource,
  iid: number,
  title: text,
  state: id,
  url: id,
  labels: optional(list(text)),
  assignee: optional(text),
  readAt: instant
})
function isSnapshot(v) {
  if (
    !task(v) ||
    v.source.provider !== v.reference.provider ||
    v.iid !== v.reference.number ||
    (v.source.providerIdentity && v.source.providerIdentity.provider !== v.source.provider)
  ) {
    return false
  }
  if (!URL.canParse(v.url)) {
    return false
  }
  const url = new URL(v.url)
  return (
    ['http:', 'https:'].includes(url.protocol) &&
    url.hostname.toLowerCase() === v.reference.repository.split('/')[0].toLowerCase() &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash
  )
}
const metricRef = fields({
  name: id,
  definitionHash: id,
  configurationCommit: (v) => commit(v) || (typeof v === 'string' && /^[a-f0-9]{64}$/.test(v))
})
const metricReading = fields({
  ref: metricRef,
  value: (v) => Number.isFinite(v) || text(v),
  unit: text,
  sub: optional(text),
  detail: optional(text),
  collectedAt: instant,
  source: id,
  collectorRevision: id,
  observation: (v) =>
    v?.kind === 'instant'
      ? fields({ kind: oneOf('instant'), observedAt: instant })(v)
      : fields({
          kind: oneOf('window'),
          start: instant,
          end: instant,
          granularity: oneOf('day', 'week'),
          timezone: id
        })(v) && Date.parse(v.end) > Date.parse(v.start)
})
const plan = fields({
  ...identity,
  timeWindow: optional(timeWindow),
  summary: fields({ progress: text, risks: text, progressSource: optional(fields(reference)) }),
  goals: list(
    fields({
      goalId: id,
      title: text,
      deliverable: optional(text),
      acceptance: optional(text),
      deadline: optional(text),
      owner: optional(text),
      metricTargets: list(
        fields({ ref: metricRef, target: text, baseline: optional(metricReading) })
      )
    })
  ),
  tasks: optional(list(taskRef)),
  workflow: workflow('preparation', 'goals', 'breakdown', 'review', 'archive'),
  minutes: minutes(true)
})
const review = { source: id, recordedAt: instant, materialRevision: revision }
const acceptance = fields({
  ...identity,
  planRef: fields({ ...reference, kind: oneOf('committed') }),
  preparedArtifacts: (v) => Array.isArray(v) && !v.length,
  preparationReview: optional(fields(review)),
  taskSnapshot: list(isSnapshot),
  workflow: workflow('preparation', 'showcase', 'archive'),
  minutes: minutes(false),
  results: list(
    fields({
      goalId: id,
      readings: list(metricReading),
      note: text,
      nextStep: text,
      decision: optional(
        fields({ ...review, outcome: oneOf('met', 'not-met', 'pending'), reason: text })
      ),
      issueNotes: optional(dictionary(text)),
      issueMarks: optional(dictionary(fields({ carry: optional(boolean) })))
    })
  )
})

function check(ok) {
  if (!ok) {
    throw new ShareError(400, 'invalid_material', 'Expected a valid public project document.')
  }
}

// Accept the basic string fields emitted by renderProjectToml. Do not forward comments,
// arbitrary TOML sections, local configuration or credentials from the source checkout.
function checkCharter(raw) {
  const seen = new Set()
  let chat = false
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) {
      continue
    }
    if (!chat && line.trim() === '[chat]') {
      chat = true
      continue
    }
    const parts = /^\s*([a-z_]+)\s*=\s*(".*")\s*$/u.exec(line)
    check(
      parts &&
        !seen.has(parts[1]) &&
        (chat
          ? parts[1] === 'group_id'
          : ['name', 'owner', 'kind', 'brief', 'benchmark', 'opportunity'].includes(parts[1]))
    )
    const value = parseJson(parts[2])
    check(
      text(value) && JSON.stringify(value) === parts[2] && (parts[1] !== 'name' || value.trim())
    )
    seen.add(parts[1])
  }
  check(seen.has('name') && (!chat || seen.has('group_id')))
}

function parseJson(raw) {
  try {
    return JSON.parse(raw)
  } catch {
    throw new ShareError(400, 'invalid_material', 'Expected JSON.')
  }
}

// Reject duplicate or masked fields while retaining the exact UTF-8 text used by BW revisions.
function document(raw) {
  const data = parseJson(raw)
  const compact = raw.replace(/"(?:[^"\\]|\\.)*"|[ \t\r\n]+/g, (token) =>
    token.startsWith('"') ? token : ''
  )
  let canonical
  try {
    canonical = JSON.stringify(data)
  } catch {
    check(false)
  }
  check(canonical === compact)
  return data
}

export function projectRepositoryKey(key) {
  const remote = key.replace(/^([^/]+):\d+\//, '$1/')
  return /^github\.com\//i.test(remote) ? remote.toLowerCase() : remote
}

export function validateDocument(path, raw, repositories) {
  check(typeof raw === 'string' && raw.isWellFormed())
  if (path === '.bw/metrics/snapshots/project.json') {
    const data = parseJson(raw)
    check(
      data?.schema === 'bw/metrics-snapshot/v1' &&
        typeof data.sourceDomain === 'string' &&
        typeof data.timezone === 'string' &&
        Number.isFinite(Date.parse(data.generatedAt)) &&
        Array.isArray(data.metrics) &&
        data.metrics.every(
          (entry) =>
            typeof entry?.name === 'string' &&
            entry.name.trim() &&
            entry.series &&
            ['week', 'day'].every(
              (unit) =>
                entry.series[unit] === undefined ||
                (Array.isArray(entry.series[unit]) &&
                  entry.series[unit].every(
                    (point) =>
                      Number.isFinite(point?.value) ||
                      (typeof point?.value === 'string' && point.value.trim())
                  ))
            )
        )
    )
    return
  }
  if (path === '.bw/metrics.toml') {
    check(
      !raw.includes('\0') &&
        /^\s*schema_version\s*=\s*2\b/m.test(raw) &&
        /^\s*(?:\[\s*north_star\s*\]|\[\[\s*(?:leading|lagging)\s*\]\]|(?:north_star|leading|lagging)\s*[.=])/m.test(
          raw
        ) &&
        /\bcollect\s*[.=\]]/.test(raw)
    )
    return
  }
  if (path === '.bw/project.toml') {
    checkCharter(raw)
    return
  }
  if (path === '.bw/milestones.json') {
    check(milestones(document(raw)))
    return
  }
  const parts = /^\.bw\/planning\/([^/]+)\/(data|acceptance)\.json$/u.exec(path)
  check(parts && version(parts[1]))
  const data = document(raw)
  check(data?.version === parts[1])
  const belongs = (ref) => repositories.includes(projectRepositoryKey(ref.repository))
  if (parts[2] === 'data') {
    check(plan(data) && unique(data.goals, 'goalId') && (data.tasks ?? []).every(belongs))
    if (data.summary.progressSource) {
      return { ref: data.summary.progressSource, type: 'acceptance' }
    }
  } else {
    check(
      acceptance(data) &&
        data.planRef.version === data.version &&
        unique(data.results, 'goalId') &&
        data.taskSnapshot.every((row) => belongs(row.reference))
    )
    return { ref: data.planRef, type: 'data', results: data.results }
  }
}
