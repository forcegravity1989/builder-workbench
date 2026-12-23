import { useEffect, useState } from 'react'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { toast } from 'sonner'
import { EDITABLE_CHARTER_FIELDS } from '../../../shared/workbench/project-charter-edit'
import { EMPTY_CHARTER, type ProjectCharter } from './project-charter'
import type { ManagedProject } from './ManagedProjectContext'
import { openManagedProject } from './project-destination'
import type { Editing, EditTarget } from './project-material-edit'
import { prepareManagedEdit, saveManagedMaterial } from './save-managed-material'

type CharterDraft = {
  target: EditTarget
  edit: Editing
  baseline: ProjectCharter
  value: ProjectCharter
}
export function useManagedCharter(project: ManagedProject | null) {
  const confirm = useConfirmationDialog()
  const [draft, setDraft] = useState<CharterDraft>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [attempt, retry] = useState(0)
  const anchorId = project?.owner?.id
  const manifest = project?.current
  const [initial, setInitial] = useState(project?.data)
  useEffect(() => {
    if (!initial || !anchorId) {
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    const target: EditTarget = { data: initial, workflow: 'charter', title: '项目信息' }
    setError(undefined)
    void prepareManagedEdit(anchorId, initial.manifest, target, (options) =>
      confirm({ ...options, signal })
    )
      .then((edit) => {
        if (signal.aborted) {
          return
        }
        if (!edit) {
          openManagedProject(initial.project.id)
        } else if (edit.content.kind === 'charter') {
          const baseline = initial.charter ?? { ...EMPTY_CHARTER, name: initial.project.name }
          setDraft({ target, edit, baseline, value: edit.content.value })
        }
      })
      .catch((reason) => {
        if (!signal.aborted) {
          setError(reason instanceof Error ? reason.message : '无法读取名片工作稿。')
        }
      })
    return () => controller.abort()
  }, [initial, anchorId, attempt, confirm])
  if (!project || !anchorId || !manifest) {
    return null
  }
  const changes = draft
    ? EDITABLE_CHARTER_FIELDS.filter((field) =>
        !initial?.charter
          ? Boolean(draft.value[field]?.trim())
          : (draft.value[field] ?? '').trim() !== (draft.baseline[field] ?? '').trim()
      )
    : []
  const dirty = Boolean(draft && changes.length)
  const unsaved = Boolean(
    draft &&
    draft.edit.content.kind === 'charter' &&
    JSON.stringify(draft.value) !== JSON.stringify(draft.edit.content.value)
  )
  const localOnly = project.id.startsWith('local:')
  const persist = async (action: 'save' | 'session' | 'archive') => {
    if (!draft || busy) {
      return false
    }
    setBusy(true)
    setError(undefined)
    try {
      const edit = await saveManagedMaterial({
        anchorId,
        manifest,
        target: draft.target,
        action,
        edit: { ...draft.edit, content: { kind: 'charter', value: draft.value } }
      })
      setDraft({ ...draft, edit })
      if (action === 'archive') {
        toast.success(localOnly ? '项目信息已在本机归档' : '项目信息已归档，团队可以查看')
        project.refresh()
        openManagedProject(project.id)
      } else if (action === 'save') {
        toast.success('名片工作稿已保存在本机')
      }
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '项目信息未保存。')
      return false
    } finally {
      setBusy(false)
    }
  }
  return {
    form: draft,
    loading: !draft && !error,
    canEdit: Boolean(draft),
    busy,
    dirty,
    unsaved,
    error,
    changes,
    localOnly,
    pending: false,
    merged: false,
    status: null,
    edit: (field: (typeof EDITABLE_CHARTER_FIELDS)[number], value: string) =>
      setDraft((current) => current && { ...current, value: { ...current.value, [field]: value } }),
    discard: () => setDraft((current) => current && { ...current, value: current.baseline }),
    submit: () => persist('archive'),
    save: () => persist('save'),
    session: () => persist('session'),
    update: () => {
      setDraft(undefined)
      setInitial(project.data)
      retry((n) => n + 1)
    }
  }
}
