import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import {
  PlanningMaterialSchema,
  AcceptanceMaterialSchema
} from '../../../shared/workbench/version-material'
import {
  MILESTONES_PATH,
  MilestoneMaterialSchema
} from '../../../shared/workbench/project-milestones'
import type { PublishedProject } from '../../../shared/workbench/team-project'
import {
  PROJECT_METRICS_PATH,
  PROJECT_SNAPSHOT_PATH,
  type ProjectMaterialSnapshot
} from '../../../shared/workbench/project-material'

type Ref = { version: string; cycleId: string; sourceCommit: string; revision: string }
type Source = { files: Record<string, string>; head: string }
const fingerprint = (raw: string) => `sha256:${createHash('sha256').update(raw).digest('hex')}`
const mismatch = () => new Error('资料与引用的归档不一致，请核对原计划和验收记录。')
const jsonPath = /^\.bw\/planning\/([^/]+)\/(data|acceptance)\.json$/

// A previous review is a local reading hint. Omit only that hint from the
// wire copy so older services do not require the entire prior publication chain.
function publicationPlan(raw: string) {
  const plan = JSON.parse(raw)
  delete plan.summary.progressSource
  return plan
}

export async function publishProjectDocument(
  snapshot: ProjectMaterialSnapshot,
  project: PublishedProject,
  path: string,
  readLocal: (commit: string) => Promise<Source>,
  commit: (base: PublishedProject, files: Record<string, string>) => Promise<PublishedProject>
) {
  async function pin(ref: Ref): Promise<Ref> {
    const file = `.bw/planning/${ref.version}/data.json`
    const raw = project.files?.[file]
    const sourceCommit = project.fileRevisions?.[file]?.revision ?? project.revision
    const archive = await readLocal(ref.sourceCommit)
    const data = archive.files[file]
    if (
      archive.head !== ref.sourceCommit ||
      !data ||
      fingerprint(data) !== ref.revision ||
      JSON.parse(data).cycleId !== ref.cycleId
    ) {
      throw mismatch()
    }
    if (!raw || !sourceCommit || !isDeepStrictEqual(publicationPlan(data), publicationPlan(raw))) {
      throw new Error('请先提交与此次验收对应的版本计划，再提交验收。')
    }
    return { ...ref, sourceCommit, revision: fingerprint(raw) }
  }
  async function rewriteReferences(file: string, raw: string): Promise<string> {
    if (file === '.bw/project.toml' || file === PROJECT_METRICS_PATH) {
      return raw
    }
    if (file === MILESTONES_PATH) {
      MilestoneMaterialSchema.parse(JSON.parse(raw))
      return raw
    }
    const match = jsonPath.exec(file)
    if (!match) {
      throw mismatch()
    }
    const parsed = JSON.parse(raw)
    if (match[1] !== parsed.version) {
      throw mismatch()
    }
    if (match[2] === 'data') {
      PlanningMaterialSchema.parse(parsed)
      if (!parsed.summary.progressSource) {
        return raw
      }
      delete parsed.summary.progressSource
    } else {
      if (
        !Array.isArray(parsed.taskSnapshot) ||
        parsed.taskSnapshot.some((row: { kind: string }) => row.kind !== 'ready')
      ) {
        throw new Error('任务读数不完整，请核对所有业务仓后重新归档验收。')
      }
      const { planRef } = AcceptanceMaterialSchema.parse(parsed)
      if (planRef.kind !== 'committed' || planRef.version !== parsed.version) {
        throw mismatch()
      }
      const next = await pin(planRef)
      if (planRef.sourceCommit === next.sourceCommit && planRef.revision === next.revision) {
        return raw
      }
      parsed.planRef = { ...next, kind: 'committed' }
    }
    return `${JSON.stringify(parsed, null, 2)}\n`
  }
  const data = snapshot.files[path]
  if (!data) {
    throw mismatch()
  }
  const raw = await rewriteReferences(path, data)
  const files = { [path]: raw }
  if (path === PROJECT_METRICS_PATH && snapshot.files[PROJECT_SNAPSHOT_PATH]) {
    files[PROJECT_SNAPSHOT_PATH] = snapshot.files[PROJECT_SNAPSHOT_PATH]
  }
  return Object.keys(files).every((key) => project.files?.[key] === files[key])
    ? project
    : commit(project, files)
}
