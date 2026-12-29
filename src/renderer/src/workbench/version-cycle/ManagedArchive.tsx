import { shareManagedMaterial, shareTip } from '../share-managed-material'
import {
  AcceptanceMaterialSchema,
  PlanningMaterialSchema
} from '../../../../shared/workbench/version-material'
import { useLayoutEffect, useRef, useState, type Ref } from 'react'
import { Button } from '@/components/ui/button'
import { readIpcErrorMessage } from '@/runtime/errors/ipc-error'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type {
  AcceptanceMaterial,
  PlanningMaterial
} from '../../../../shared/workbench/version-material'
import { useManagedProject } from '../ManagedProjectContext'
import { prepareEdit, serializeEdit } from '../project-material-edit'
import { saveManagedMaterial } from '../save-managed-material'
import { notifyWorkbenchError } from '../error-feedback'

export function ManagedArchive({
  sectionRef,
  draftRevision,
  readBack,
  document,
  disabled,
  workflow
}: {
  sectionRef: Ref<HTMLElement>
  draftRevision: string | null | undefined
  readBack(): Promise<void> | undefined
  document?: PlanningMaterial | AcceptanceMaterial
  disabled: boolean
  workflow: 'plan' | 'acceptance'
}) {
  const project = useManagedProject()
  const [receipt, setReceipt] = useState<{
    id: string
    workflow: typeof workflow
    version: string
    path: string
    raw: string
    draftRevision: string
  }>()
  const [busy, setBusy] = useState(false)
  const board = {
    id: project?.id,
    anchorId: project?.owner?.id,
    head: project?.data.revision,
    document,
    draftRevision,
    disabled,
    workflow
  }
  const latest = useRef<typeof board | null>(null)
  useLayoutEffect(() => {
    latest.current = board
    return () => {
      latest.current = null
    }
  })
  if (!project) {
    return null
  }
  const { id, owner, data, current, refresh } = project
  const published =
    receipt?.id === id &&
    receipt.workflow === workflow &&
    receipt.version === document?.version &&
    data.files[receipt.path] === receipt.raw &&
    !disabled &&
    receipt.draftRevision === draftRevision
  const label = workflow === 'plan' ? '计划' : '验收'
  async function submit() {
    if (!owner || !current || !document || !draftRevision || busy || disabled || published) {
      return
    }
    const target = { workflow, data, version: document.version, title: label }
    const sameBoard = () =>
      latest.current?.id === id &&
      latest.current.anchorId === owner.id &&
      latest.current.workflow === workflow &&
      latest.current.document?.version === document.version
    let archived = false
    setBusy(true)
    try {
      const edit = await prepareEdit(owner.id, target, document.version)
      const draft = edit.snapshot.draft
      const schema = workflow === 'plan' ? PlanningMaterialSchema : AcceptanceMaterialSchema
      const submitted = JSON.stringify(document)
      if (
        draft?.revision !== draftRevision ||
        JSON.stringify(schema.parse(JSON.parse(draft.raw))) !== submitted
      ) {
        throw new Error('工作稿仍在保存或已变更，请刷新后重新核对。')
      }
      if (edit.content.kind === 'acceptance' && 'planRef' in document) {
        if (document.planRef.revision !== edit.content.value.planRef.revision) {
          throw new Error('计划已更新，请从版本侧栏重新打开验收。')
        }
        edit.content.value = document
      }
      const raw = await serializeEdit(edit, id, true)
      // Recheck the visible draft after reading tasks across repositories.
      const visible = latest.current
      if (
        !sameBoard() ||
        visible?.head !== data.revision ||
        visible.disabled ||
        visible.draftRevision !== draftRevision ||
        JSON.stringify(visible.document) !== submitted
      ) {
        throw new Error('项目或工作稿已更新，请重新核对。')
      }
      const { snapshot } = await saveManagedMaterial({
        anchorId: owner.id,
        target,
        edit,
        raw,
        action: 'archive'
      })
      archived = true
      if (
        workflow === 'plan' &&
        localStorage.getItem(`bw.project.draft.${data.project.associationKey}`) === document.version
      ) {
        localStorage.removeItem(`bw.project.draft.${data.project.associationKey}`)
      }
      await shareManagedMaterial(owner.id, current, snapshot.head, edit.path)
      if (sameBoard() && snapshot.draft?.raw === raw) {
        setReceipt({
          id,
          workflow,
          version: document.version,
          path: edit.path,
          raw,
          draftRevision: snapshot.draft.revision
        })
      }
    } catch (error) {
      const reason = readIpcErrorMessage(error) ?? '请核对工作稿后重试。'
      notifyWorkbenchError(
        `${label}提交未完成`,
        error,
        archived ? `本机修改已保留，通用区提交未确认。${reason}` : reason
      )
    } finally {
      try {
        if (archived && sameBoard()) {
          refresh()
          await readBack()
        }
      } catch (error) {
        notifyWorkbenchError('工作稿读取失败', error, '请更新资料后再次核对。')
      }
      setBusy(false)
    }
  }
  return (
    <section id="archive" ref={sectionRef} className="g3-archive" aria-label="提交">
      <div className="flex items-center justify-between gap-3">
        <h2 className="mr-auto">提交{label}</h2>
        {published && (
          <span role="status" className="text-xs text-muted-foreground">
            已提交到通用区
          </span>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="sm"
              disabled={
                disabled || busy || !owner || !current || !document || !draftRevision || published
              }
              onClick={() => void submit()}
            >
              {busy ? '提交中…' : '提交'}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{shareTip(workflow)}</TooltipContent>
        </Tooltip>
      </div>
    </section>
  )
}
