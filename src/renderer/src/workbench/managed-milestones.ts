import { useMemo, useRef } from 'react'
import { readIpcErrorMessage } from '@/runtime/errors/ipc-error'
import {
  useConfirmationDialog,
  type ConfirmationDialogContextValue
} from '@/components/dismiss/confirmation/confirmation-dialog-context'
import {
  emptyMilestones,
  MilestoneWorkingMaterialSchema,
  milestoneWorkingDraft,
  type MilestoneRead,
  type MilestoneMaterial
} from '../../../shared/workbench/project-milestones'
import { useManagedProject, type ManagedProject } from './ManagedProjectContext'
import type { Editing, EditTarget } from './project-material-edit'
import { prepareManagedEdit, saveManagedMaterial } from './save-managed-material'
import { shareManagedMaterial } from './share-managed-material'

function materialSource(
  project: Pick<ManagedProject, 'data' | 'current' | 'refresh' | 'owner'>,
  confirm: ConfirmationDialogContextValue
) {
  const { data, current: manifest, owner } = project
  const key = JSON.stringify(['managed-milestones', data.project.associationKey, owner?.id])
  const target: EditTarget = { data, workflow: 'milestones', title: '项目里程碑' }
  const review = { pr: null, remoteAvailable: null }
  const writable = !!owner && !!manifest
  let edit: Editing | undefined
  async function preview() {
    const snapshot =
      owner &&
      (await window.api.teamCollaboration.projectMaterial({
        anchorId: owner.id,
        action: 'peek',
        workflow: 'milestones'
      }))
    if (data.revision !== 'empty' && snapshot?.head !== data.revision) {
      throw new Error('里程碑资料已变化，请刷新总览。')
    }
    const formal = snapshot?.milestoneSchedule ?? {
      head: data.revision,
      revision: data.revision,
      material: emptyMilestones(),
      versions: [],
      problems: []
    }
    const read: MilestoneRead = { formal, project: null, review }
    if (!snapshot?.draft) {
      return { read }
    }
    const material = MilestoneWorkingMaterialSchema.parse(JSON.parse(snapshot.draft.raw))
    return {
      read,
      draft: milestoneWorkingDraft({ material, revision: snapshot.draft.revision }, formal)
    }
  }
  async function prepare(): Promise<MilestoneRead | null> {
    if (!owner || !manifest || !writable) {
      throw new Error('请先打开项目资料。')
    }
    const prepared = await prepareManagedEdit(owner.id, target, confirm)
    if (!prepared) {
      return null
    }
    const worktreeId = prepared.snapshot.projectWorktreeId
    const committed = prepared.snapshot.milestoneSchedule
    if (!worktreeId || !committed || prepared.content.kind !== 'milestones') {
      throw new Error('里程碑工作区暂不可用。')
    }
    edit = prepared
    return {
      review,
      formal: committed,
      project: {
        worktreeId,
        committed,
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
      target,
      action,
      edit: { ...edit, content: { kind: 'milestones', value: material } }
    })
    edit = saved
    return { revision: edit.snapshot.draft?.revision ?? null }
  }
  async function share(material: MilestoneMaterial, revision: string | null) {
    if (!owner || !manifest || !edit) {
      throw new Error('请先打开里程碑规划。')
    }
    await write('archive', material, revision)
    try {
      await shareManagedMaterial(owner.id, manifest, edit.snapshot.head, edit.path)
    } catch (cause) {
      const reason = readIpcErrorMessage(cause) ?? '请核对后重试。'
      throw new Error(`里程碑已保存在本机，通用区提交未确认。${reason}`, { cause })
    } finally {
      project.refresh()
    }
  }
  return { key, prepare, write, writable, preview, share, prepared: () => !!edit }
}

export type ManagedMilestones = ReturnType<typeof materialSource>

export function useManagedMilestones() {
  const confirm = useConfirmationDialog()
  const project = useManagedProject()
  const data = project?.data
  const current = project?.current
  const owner = project?.owner
  const refresh = useRef(project?.refresh)
  refresh.current = project?.refresh
  return useMemo(
    () =>
      data
        ? materialSource({ data, current, owner, refresh: () => refresh.current?.() }, confirm)
        : null,
    [data, current, owner, confirm]
  )
}
