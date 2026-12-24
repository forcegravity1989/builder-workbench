import { goalOrdinal } from '../version-labels'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { shareManagedMaterial, shareTip } from '../share-managed-material'
import {
  AcceptanceMaterialSchema,
  PlanningMaterialSchema
} from '../../../../shared/workbench/version-material'
import { useState, type Ref } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import type {
  AcceptanceMaterial,
  PlanningMaterial
} from '../../../../shared/workbench/version-material'
import { useManagedProject } from '../ManagedProjectContext'
import { prepareEdit, serializeEdit, type Editing } from '../project-material-edit'
import { saveManagedMaterial } from '../save-managed-material'
import { openManagedProject } from '../project-destination'
import { notifyWorkbenchError } from '../error-feedback'

export function ShareVersionMaterial({
  workflow,
  version,
  disabled
}: {
  workflow: 'plan' | 'acceptance'
  version: string
  disabled?: boolean
}) {
  const project = useManagedProject()
  const confirm = useConfirmationDialog()
  const [busy, setBusy] = useState(false)
  if (!project?.owner || !project.current) {
    return null
  }
  const { owner, current, data } = project
  const path = `.bw/planning/${version}/${workflow === 'plan' ? 'data' : 'acceptance'}.json`
  if (!data.files[path]) {
    return null
  }
  const label = workflow === 'plan' ? '共享计划' : '共享验收'
  async function share() {
    setBusy(true)
    try {
      await shareManagedMaterial(owner.id, current, data.revision, path, confirm)
    } catch (error) {
      notifyWorkbenchError(`${label}未完成`, error, '本机归档已保留。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy || disabled}
      title={shareTip(workflow)}
      onClick={() => void share()}
    >
      {label}
    </Button>
  )
}

export function ManagedArchive({
  sectionRef,
  document,
  disabled,
  workflow
}: {
  sectionRef: Ref<HTMLElement>
  document?: PlanningMaterial | AcceptanceMaterial
  disabled: boolean
  workflow: 'plan' | 'acceptance'
}) {
  const project = useManagedProject()
  const [preview, setPreview] = useState<{ edit: Editing; raw: string; revision: string }>()
  const [busy, setBusy] = useState(false)
  if (!project) {
    return null
  }
  const { id, owner, data, current } = project
  const label = workflow === 'plan' ? '计划' : '验收'
  async function archive() {
    if (!owner || !current || !document || busy) {
      return
    }
    const target = { workflow, data, version: document.version, title: label }
    setBusy(true)
    try {
      if (!preview) {
        const edit = await prepareEdit(owner.id, target, document.version)
        if (
          !edit.snapshot.draft ||
          JSON.stringify(
            (workflow === 'plan' ? PlanningMaterialSchema : AcceptanceMaterialSchema).parse(
              JSON.parse(edit.snapshot.draft.raw)
            )
          ) !== JSON.stringify(document)
        ) {
          throw new Error('工作稿仍在保存或已变更，请刷新后重新核对。')
        }
        if (edit.content.kind === 'acceptance' && 'planRef' in document) {
          if (document.planRef.revision !== edit.content.value.planRef.revision) {
            throw new Error('计划已经更新，请从版本总览重新打开验收。')
          }
          edit.content.value = document
        }
        const raw = await serializeEdit(edit, id, true)
        setPreview({ edit, raw, revision: data.revision })
        return
      }
      if (data.revision !== preview.revision) {
        throw new Error('项目已更新，请重新核对。')
      }
      await saveManagedMaterial({
        anchorId: owner.id,
        manifest: current,
        target,
        edit: preview.edit,
        raw: preview.raw,
        action: 'archive'
      })
      if (
        workflow === 'plan' &&
        localStorage.getItem(`bw.project.draft.${data.project.associationKey}`) === document.version
      ) {
        localStorage.removeItem(`bw.project.draft.${data.project.associationKey}`)
      }
      toast.success('已在本机归档')
      setPreview(undefined)
      openManagedProject(id, workflow, document.version)
    } catch (error) {
      notifyWorkbenchError(`无法归档${label}`, error, '请核对工作稿后重试。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section id="archive" ref={sectionRef} className="g3-archive" aria-label="归档">
      <div className="flex items-center justify-between gap-3">
        <h2 className="mr-auto">归档</h2>
        {document && (
          <ShareVersionMaterial workflow={workflow} version={document.version} disabled={busy} />
        )}
        <Button
          size="sm"
          disabled={disabled || busy || !owner || !document}
          onClick={() => void archive()}
        >
          预览归档
        </Button>
      </div>
      {preview && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) {
              setPreview(undefined)
            }
          }}
        >
          <DialogContent>
            <DialogTitle>
              {document?.version} · 归档{label}
            </DialogTitle>
            <DialogDescription>
              确认后写入本机归档，不会自动共享。
              {workflow === 'acceptance' ? '包含各仓的任务快照和人工结论。' : ''}
            </DialogDescription>
            <div className="max-h-[55vh] overflow-y-auto scrollbar-sleek space-y-2 text-sm">
              {preview.edit.content.kind === 'plan' &&
                preview.edit.content.value.goals.map((g, index) => (
                  <p key={g.goalId}>
                    {goalOrdinal(index)}　{g.title}
                  </p>
                ))}
              {preview.edit.content.kind === 'acceptance' && (
                <p>
                  共 {preview.edit.content.value.results.length} 个目标，
                  {JSON.parse(preview.raw).taskSnapshot?.length} 条任务
                </p>
              )}
              <details>
                <summary>核对完整内容</summary>
                <pre className="whitespace-pre-wrap break-all text-xs">{preview.raw}</pre>
              </details>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" disabled={busy} onClick={() => setPreview(undefined)}>
                继续编辑
              </Button>
              <Button disabled={busy || disabled} onClick={() => void archive()}>
                确认归档
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </section>
  )
}
