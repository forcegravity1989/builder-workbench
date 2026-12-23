import type { ProjectManifest, PublishedProject } from '../../../shared/workbench/team-project'
import type { ProjectMaterialSnapshot } from '../../../shared/workbench/project-material'
import { PROJECT_TOML_REL, parseProjectToml } from '../../../shared/workbench/project-charter'
import type { ViewState } from './version-cycle/ReadonlyMaterialSections'
import {
  PlanningMaterialSchema,
  AcceptanceMaterialSchema
} from '../../../shared/workbench/version-material'
import {
  MILESTONES_PATH,
  MilestoneMaterialSchema
} from '../../../shared/workbench/project-milestones'
import { compareMaterialVersions } from '../../../shared/workbench/version-catalog'

export async function projectFileRevision(raw: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))
  return `sha256:${Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('')}`
}

export function localRecord(
  anchorId: string,
  manifest: ProjectManifest,
  snapshot: ProjectMaterialSnapshot | null
): PublishedProject {
  const id = `local:${anchorId}`
  return {
    id,
    associationKey: id,
    canWrite: true,
    validUntil: Infinity,
    revision: snapshot?.head ?? 'empty',
    name: manifest.name,
    files: { ...snapshot?.files, '.bw/repositories.json': JSON.stringify(manifest) }
  }
}

export function decode(project: PublishedProject) {
  if (!project.files || !project.revision) {
    throw new Error('项目登记尚未完成，请由创建人继续登记。')
  }
  const files = project.files
  const manifest: ProjectManifest = JSON.parse(files['.bw/repositories.json'])
  const milestones = files[MILESTONES_PATH]
    ? MilestoneMaterialSchema.parse(JSON.parse(files[MILESTONES_PATH])).milestones
    : []
  const plans = Object.keys(files)
    .filter((path) => /^\.bw\/planning\/[^/]+\/data\.json$/.test(path))
    .map((path) => {
      const plan = PlanningMaterialSchema.parse(JSON.parse(files[path]))
      if (plan.version !== path.split('/')[2]) {
        throw new Error('版本与计划不一致。')
      }
      return plan
    })
    .sort((a, b) => compareMaterialVersions(b.version, a.version))
  const charter = files[PROJECT_TOML_REL] ? parseProjectToml(files[PROJECT_TOML_REL]) : undefined
  return { charter, project, manifest, milestones, plans, files, revision: project.revision }
}
export type Loaded = ReturnType<typeof decode>

export async function acceptanceView(data: Loaded, version: string): Promise<ViewState> {
  const document = AcceptanceMaterialSchema.parse(
    JSON.parse(data.files[`.bw/planning/${version}/acceptance.json`])
  )
  const ref = document.planRef
  if (ref.kind !== 'committed' || document.version !== version) {
    throw new Error('缺少正式计划引用。')
  }
  const pinned = data.project.id.startsWith('local:')
    ? await window.api.teamCollaboration.projectMaterial({
        anchorId: data.project.id.slice(6),
        action: 'read',
        revision: ref.sourceCommit
      })
    : await window.api.teamCollaboration.project({
        action: 'read',
        id: data.project.id,
        revision: ref.sourceCommit
      })
  const raw = pinned?.files?.[`.bw/planning/${version}/data.json`]
  if (
    !raw ||
    !pinned ||
    ('associationKey' in pinned && pinned.associationKey !== data.project.associationKey)
  ) {
    throw new Error('无法读取验收时的计划。')
  }
  const revision = await projectFileRevision(raw)
  const plan = PlanningMaterialSchema.parse(JSON.parse(raw))
  if (revision !== ref.revision || plan.cycleId !== ref.cycleId || plan.version !== version) {
    throw new Error('验收与原计划不一致。')
  }
  return {
    kind: 'acceptance',
    document,
    plan,
    sourceCommit:
      data.project.fileRevisions?.[`.bw/planning/${version}/acceptance.json`]?.revision ??
      data.revision
  }
}
