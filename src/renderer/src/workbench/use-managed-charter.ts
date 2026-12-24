import { notifyMaterialFailure } from './managed-material-feedback'
import { useState } from 'react'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { toast } from 'sonner'
import { parseProjectToml } from '../../../shared/workbench/project-charter'
import {
  EDITABLE_CHARTER_FIELDS,
  editProjectToml
} from '../../../shared/workbench/project-charter-edit'
import { EMPTY_CHARTER, type ProjectCharter } from './project-charter'
import type { ManagedProject } from './ManagedProjectContext'
import type { EditTarget } from './project-material-edit'
import { prepareManagedEdit, saveManagedMaterial } from './save-managed-material'
import { shareManagedMaterial } from './share-managed-material'

export function useManagedCharter(project: ManagedProject | null) {
  const confirm = useConfirmationDialog()
  const [draft, setDraft] = useState<{ baseline: ProjectCharter; value: ProjectCharter }>()
  const [optimistic, setOptimistic] = useState<{
    source: ManagedProject['data']
    value: ProjectCharter
  }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const anchorId = project?.owner?.id
  const manifest = project?.current
  if (!project || !anchorId || !manifest) {
    return null
  }
  const { data } = project
  const current =
    optimistic?.source === data
      ? optimistic.value
      : (data.charter ?? { ...EMPTY_CHARTER, name: data.project.name })
  const form = draft ?? { baseline: current, value: current }
  const dirty = EDITABLE_CHARTER_FIELDS.some(
    (field) => (form.value[field] ?? '').trim() !== (form.baseline[field] ?? '').trim()
  )
  const persist = async (share: boolean) => {
    if (busy) {
      return
    }
    setBusy(true)
    setError(undefined)
    let savedLocally = false
    try {
      const target: EditTarget = { data, workflow: 'charter', title: '项目信息' }
      const edit = await prepareManagedEdit(anchorId, manifest, target, confirm)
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
        manifest,
        target,
        action: 'archive',
        edit: { ...edit, content: { kind: 'charter', value: form.value } }
      })
      savedLocally = true
      const value = parseProjectToml(content)
      setOptimistic({ source: data, value })
      setDraft(undefined)
      project.refresh()
      if (share) {
        await shareManagedMaterial(anchorId, manifest, saved.snapshot.head, edit.path)
      } else {
        toast.success('项目信息已保存在本机')
      }
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause)
      notifyMaterialFailure(
        anchorId,
        savedLocally ? '名片提交失败' : '名片保存失败',
        cause,
        savedLocally ? '本机修改已保留。' : '请核对当前输入后重试。'
      )
      setError(savedLocally ? `项目信息已保存在本机，提交失败。${reason}` : reason)
    } finally {
      setBusy(false)
    }
  }
  return {
    form,
    loading: false,
    canEdit: true,
    busy,
    dirty,
    error,
    hasSaved: Boolean(data.charter || optimistic?.source === data),
    edit: (field: (typeof EDITABLE_CHARTER_FIELDS)[number], value: string) => {
      setError(undefined)
      setDraft((current) => {
        const previous = current ?? form
        const next = { ...previous.value, [field]: value }
        if (
          EDITABLE_CHARTER_FIELDS.every(
            (key) => (next[key] ?? '') === (previous.baseline[key] ?? '')
          )
        ) {
          return undefined
        }
        return { ...previous, value: next }
      })
    },
    discard: () => {
      setDraft(undefined)
      setError(undefined)
    },
    share: () => persist(true),
    save: () => persist(false)
  }
}
