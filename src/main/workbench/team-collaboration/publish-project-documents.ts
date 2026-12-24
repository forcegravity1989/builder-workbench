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

// Only the selected file can be written. Its archived references must already
// exist on the service, where Git commit IDs differ from the local repository.
export async function publishProjectDocument(
  snapshot: ProjectMaterialSnapshot,
  project: PublishedProject,
  path: string,
  readLocal: (commit: string) => Promise<Source>,
  readRemote: (commit: string) => Promise<PublishedProject>,
  commit: (base: PublishedProject, files: Record<string, string>) => Promise<PublishedProject>
) {
  async function pin(ref: Ref, kind: 'data' | 'acceptance'): Promise<Ref> {
    const file = `.bw/planning/${ref.version}/${kind}.json`
    const raw = project.files?.[file]
    const sourceCommit = project.fileRevisions?.[file]?.revision ?? project.revision
    const missing = () =>
      new Error(
        kind === 'data'
          ? '请先提交与此次验收对应的版本计划，再提交验收。'
          : '请先提交计划引用的验收记录，再提交计划。'
      )
    if (!raw || !sourceCommit) {
      throw missing()
    }
    // A plan can itself cite a preceding acceptance. Compare the pinned chain,
    // not the latest copies of those earlier files, which may have changed.
    let local = ref
    let remote = raw
    let type = kind
    for (let depth = 0; depth < 100; depth++) {
      const key = `.bw/planning/${local.version}/${type}.json`
      const archive = await readLocal(local.sourceCommit)
      const data = archive.files[key]
      if (
        archive.head !== local.sourceCommit ||
        !data ||
        fingerprint(data) !== local.revision ||
        JSON.parse(data).cycleId !== local.cycleId
      ) {
        throw mismatch()
      }
      if (data === remote) {
        return { ...ref, sourceCommit, revision: fingerprint(raw) }
      }
      const before = JSON.parse(data)
      const after = JSON.parse(remote)
      const from = type === 'data' ? before.summary.progressSource : before.planRef
      const to = type === 'data' ? after.summary.progressSource : after.planRef
      if (!from || !to) {
        throw missing()
      }
      local = { ...from }
      from.sourceCommit = to.sourceCommit
      from.revision = to.revision
      if (!isDeepStrictEqual(before, after)) {
        throw missing()
      }
      type = type === 'data' ? 'acceptance' : 'data'
      const pinned = await readRemote(to.sourceCommit)
      const prior = pinned.files?.[`.bw/planning/${to.version}/${type}.json`]
      if (!prior || pinned.revision !== to.sourceCommit || fingerprint(prior) !== to.revision) {
        throw mismatch()
      }
      remote = prior
    }
    throw mismatch()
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
      const plan = PlanningMaterialSchema.parse(parsed)
      const ref = plan.summary.progressSource
      if (!ref) {
        return raw
      }
      const next = await pin(ref, 'acceptance')
      if (ref.sourceCommit === next.sourceCommit) {
        return raw
      }
      parsed.summary.progressSource = next
    } else {
      if (
        !Array.isArray(parsed.taskSnapshot) ||
        parsed.taskSnapshot.some((row: { kind: string }) => row.kind !== 'ready')
      ) {
        throw new Error('任务读数不完整，请核对所有业务仓后重新归档验收。')
      }
      const { planRef } = AcceptanceMaterialSchema.parse(parsed)
      if (planRef.kind !== 'committed') {
        throw mismatch()
      }
      const next = await pin(planRef, 'data')
      if (planRef.sourceCommit === next.sourceCommit) {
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
