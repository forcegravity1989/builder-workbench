import { toast } from 'sonner'
import type { ConfirmationDialogContextValue } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import type { ProjectManifest } from '../../../shared/workbench/team-project'
import { openProjectMaterialSession } from './project-material-session'
import { prepareEdit, serializeEdit, type Editing, type EditTarget } from './project-material-edit'

export async function prepareManagedEdit(
  anchorId: string,
  manifest: ProjectManifest,
  target: EditTarget,
  confirm: ConfirmationDialogContextValue,
  version?: string
) {
  const edit = await prepareEdit(anchorId, target, version, confirm)
  if (!edit) {
    return null
  }
  const { snapshot, content } = edit
  const selected = edit.replaceDraft ? target.data.files[edit.path] : snapshot.draft?.raw
  const resetAcceptance =
    content.kind === 'acceptance' &&
    selected &&
    JSON.parse(selected).planRef?.revision !== content.value.planRef.revision
  if (
    resetAcceptance &&
    !(await confirm({
      title: '计划已变更，重新准备验收工作稿？',
      description: '将按当前归档计划替换本机工作稿。原验收归档会保留。',
      confirmLabel: '重新准备',
      confirmVariant: 'destructive'
    }))
  ) {
    return null
  }
  if (
    edit.replaceDraft ||
    resetAcceptance ||
    (!snapshot.draft && (content.kind === 'plan' || content.kind === 'acceptance'))
  ) {
    return saveManagedMaterial({
      anchorId,
      manifest,
      target,
      edit,
      action: 'save',
      raw: resetAcceptance ? undefined : selected
    })
  }
  return edit
}

export async function saveManagedMaterial({
  anchorId,
  manifest,
  target,
  edit,
  action,
  raw
}: {
  anchorId: string
  manifest: ProjectManifest
  target: EditTarget
  edit: Editing
  action: 'save' | 'archive' | 'session'
  raw?: string
}): Promise<Editing> {
  const { data, workflow } = target
  const { version, snapshot } = edit
  const local = data.project.id.startsWith('local:')
  const archive = action === 'archive'
  const api = window.api.teamCollaboration
  const saved = await api.projectMaterial(
    {
      action: archive ? 'archive' : 'save',
      workflow,
      anchorId,
      version,
      raw: raw ?? (await serializeEdit(edit, data.project.id, archive)),
      expectedHead: snapshot.head,
      expectedRevision: snapshot.draft?.revision ?? null
    },
    local ? undefined : data.project.id,
    data.revision
  )
  if (!saved) {
    throw new Error('未读回刚才保存的资料。')
  }
  if (saved.warning) {
    toast.warning(saved.warning)
  }
  if (archive && !local) {
    try {
      await api.project({
        action: 'publish',
        id: data.project.id,
        base: data.revision,
        head: saved.head,
        path: edit.path,
        anchorId,
        manifest
      })
    } catch (error) {
      throw new Error(
        `本机已归档，团队还未更新。请核对后重试。${error instanceof Error ? error.message : ''}`
      )
    }
  }
  if (action === 'session') {
    await openProjectMaterialSession(anchorId, workflow, version, snapshot)
  }
  return { ...edit, snapshot: { ...snapshot, ...saved } }
}
