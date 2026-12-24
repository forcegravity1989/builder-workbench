import { useMemo, useRef } from 'react'
import {
  useConfirmationDialog,
  type ConfirmationDialogContextValue
} from '@/components/dismiss/confirmation/confirmation-dialog-context'
import {
  compareMilestoneWindows,
  emptyMilestones,
  MilestoneMaterialSchema,
  MILESTONES_PATH,
  type MilestoneRead,
  type MilestoneSnapshot,
  type MilestoneMaterial
} from '../../../shared/workbench/project-milestones'
import { useManagedProject, type ManagedProject } from './ManagedProjectContext'
import type { Editing, EditTarget } from './project-material-edit'
import { prepareManagedEdit, saveManagedMaterial } from './save-managed-material'
import type { Loaded } from './shared-project-data'

function formalSchedule(data: Loaded): MilestoneSnapshot {
  const raw = data.files[MILESTONES_PATH]
  const material = raw ? MilestoneMaterialSchema.parse(JSON.parse(raw)) : emptyMilestones()
  const registeredVersions = data.plans.map(({ version, cycleId, timeWindow }) => ({
    version,
    cycleId,
    timeWindow,
    started: true
  }))
  const problems: string[] = []
  const versions = (material.versionPlans ?? registeredVersions)
    .flatMap((row) => {
      const plan = registeredVersions.find(
        (item) =>
          item.version.toLowerCase() === row.version.toLowerCase() || item.cycleId === row.cycleId
      )
      if (plan && (plan.version !== row.version || plan.cycleId !== row.cycleId)) {
        problems.push(`${row.version}：里程碑规划与版本计划身份不一致，请核对材料`)
        return []
      }
      return [{ ...row, started: !!plan }]
    })
    .sort(compareMilestoneWindows)
  return {
    head: data.revision,
    revision: data.revision,
    material,
    versions,
    registeredVersions: [...registeredVersions, ...versions.filter((row) => !row.started)],
    problems
  }
}

// Reading a team timeline never prepares a repository. The Builder opens the
// existing Orca project worktree only on the first explicit edit.
function materialSource(
  project: ManagedProject,
  key: string,
  confirm: ConfirmationDialogContextValue
) {
  const { data, current: manifest, owner } = project
  const target: EditTarget = { data, workflow: 'milestones', title: '项目里程碑' }
  const formal = formalSchedule(data)
  const read: MilestoneRead = { formal, project: null, review: { pr: null, remoteAvailable: null } }
  const writable =
    !!owner && !!manifest && manifest.repositories.length === data.manifest.repositories.length
  let edit: Editing | undefined
  async function prepare(): Promise<MilestoneRead | null> {
    if (!owner || !manifest || !writable) {
      throw new Error('请由项目创建人核对仓库清单后编辑。')
    }
    const prepared = await prepareManagedEdit(owner.id, manifest, target, confirm)
    if (!prepared) {
      return null
    }
    const worktreeId = prepared.snapshot.projectWorktreeId
    if (!worktreeId || prepared.content.kind !== 'milestones') {
      throw new Error('里程碑工作区暂不可用。')
    }
    edit = prepared
    return {
      ...read,
      project: {
        worktreeId,
        committed: formal,
        pendingReview: false,
        incorporated: false,
        reviewed: false,
        working: {
          revision: edit.snapshot.draft?.revision ?? null,
          material: prepared.content.value
        }
      }
    }
  }
  async function write(
    action: 'save' | 'archive',
    material: MilestoneMaterial,
    revision: string | null
  ) {
    if (!edit || !owner || !manifest || (edit.snapshot.draft?.revision ?? null) !== revision) {
      throw new Error('项目工作稿已变化，请重新读取。')
    }
    const saved = await saveManagedMaterial({
      anchorId: owner.id,
      manifest,
      target,
      action,
      edit: { ...edit, content: { kind: 'milestones', value: material } }
    })
    edit = saved
    return { revision: edit.snapshot.draft?.revision ?? null }
  }
  return { key, read, prepare, write, writable, local: project.id.startsWith('local:') }
}

export type ManagedMilestones = ReturnType<typeof materialSource>

export function useManagedMilestones() {
  const confirm = useConfirmationDialog()
  const project = useManagedProject()
  const key =
    project &&
    JSON.stringify([
      'managed-milestones',
      project.data.project.associationKey,
      project.data.revision,
      project.owner?.id,
      project.current?.repositories.length
    ])
  const source = useRef(project)
  source.current = project
  // A grant renewal for unchanged material must not discard the user's edits.
  return useMemo(
    () => (key && source.current ? materialSource(source.current, key, confirm) : null),
    [key, confirm]
  )
}
