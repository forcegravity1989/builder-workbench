import { notifyWorkbenchError } from './error-feedback'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { toast } from 'sonner'
import { parseProjectToml } from '../../../shared/workbench/project-charter'
import {
  EDITABLE_CHARTER_FIELDS,
  editProjectToml
} from '../../../shared/workbench/project-charter-edit'
import type { ProjectCharter } from './project-charter'
import type { ManagedProject } from './ManagedProjectContext'
import type { EditTarget } from './project-material-edit'
import { prepareManagedEdit, saveManagedMaterial } from './save-managed-material'
import { shareManagedMaterial } from './share-managed-material'

export function useManagedCharter(
  project: ManagedProject | null,
  form: { baseline: ProjectCharter; value: ProjectCharter } | null,
  busy: boolean,
  setBusy: (value: boolean) => void,
  setError: (error: string | null) => void,
  onSaved: (value: ProjectCharter) => void
) {
  const confirm = useConfirmationDialog()
  const anchorId = project?.owner?.id
  const manifest = project?.current
  if (!project || !anchorId || !manifest || !form) {
    return null
  }
  const { data } = project
  return async (share: boolean) => {
    if (busy) {
      return
    }
    setBusy(true)
    setError(null)
    let savedLocally = false
    try {
      const target: EditTarget = { data, workflow: 'charter', title: '项目信息' }
      const edit = await prepareManagedEdit(anchorId, target, confirm)
      if (!edit || edit.content.kind !== 'charter') {
        return
      }
      const previous = edit.content.value
      if (
        EDITABLE_CHARTER_FIELDS.some(
          (field) => (previous[field] ?? '') !== (form.baseline[field] ?? '')
        )
      ) {
        if (
          !(await confirm({
            title: '本机项目信息已变化',
            description: '本机有另一份修改。要用当前填写的信息替换它吗？',
            confirmLabel: '替换本机信息',
            confirmVariant: 'destructive'
          }))
        ) {
          return
        }
      }
      const raw = edit.selectedRaw ?? null
      const { content } = editProjectToml(raw, raw, form.value)
      const saved = await saveManagedMaterial({
        raw: content,
        anchorId,
        target,
        action: 'archive',
        edit: { ...edit, content: { kind: 'charter', value: form.value } }
      })
      savedLocally = true
      const value = parseProjectToml(content)
      onSaved(value)
      project.refresh()
      if (share) {
        await shareManagedMaterial(anchorId, manifest, saved.snapshot.head, edit.path)
      } else {
        toast.success('项目信息已保存在本机')
      }
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause)
      notifyWorkbenchError(
        savedLocally ? '名片提交失败' : '名片保存失败',
        cause,
        savedLocally ? '本机修改已保留。' : '请核对当前输入后重试。'
      )
      setError(savedLocally ? `项目信息已保存在本机，提交失败。${reason}` : reason)
    } finally {
      setBusy(false)
    }
  }
}
