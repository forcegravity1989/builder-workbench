import { goalOrdinal } from '../version-labels'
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
  const [preview, setPreview] = useState<{ edit: Editing; raw: string; revision: string }>()
  const [receipt, setReceipt] = useState<{
    path: string
    raw: string
    draftRevision: string
    published: boolean
  }>()
  const [busy, setBusy] = useState(false)
  if (!project) {
    return null
  }
  const { id, owner, data, current, refresh } = project
  const currentReceipt =
    receipt &&
    data.files[receipt.path] === receipt.raw &&
    !disabled &&
    receipt.draftRevision === draftRevision
      ? receipt
      : null
  const label = workflow === 'plan' ? '计划' : '验收'
  async function archive(destination?: 'local' | 'team') {
    if (!owner || !current || !document || busy) {
      return
    }
    const target = { workflow, data, version: document.version, title: label }
    let archived = false
    let published = false
    let savedRevision: string | undefined
    setBusy(true)
    try {
      if (!destination) {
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
            throw new Error('计划已更新，请从版本侧栏重新打开验收。')
          }
          edit.content.value = document
        }
        const raw = await serializeEdit(edit, id, true)
        setPreview({ edit, raw, revision: data.revision })
        return
      }
      if (
        !preview ||
        data.revision !== preview.revision ||
        JSON.stringify(document) !== JSON.stringify(preview.edit.content.value)
      ) {
        throw new Error('项目已更新，请重新核对。')
      }
      const saved = await saveManagedMaterial({
        anchorId: owner.id,
        target,
        edit: preview.edit,
        raw: preview.raw,
        action: 'archive'
      })
      archived = true
      if (saved.snapshot.draft?.raw === preview.raw) {
        savedRevision = saved.snapshot.draft.revision
      }
      if (
        workflow === 'plan' &&
        localStorage.getItem(`bw.project.draft.${data.project.associationKey}`) === document.version
      ) {
        localStorage.removeItem(`bw.project.draft.${data.project.associationKey}`)
      }
      if (destination === 'team') {
        await shareManagedMaterial(owner.id, current, saved.snapshot.head, preview.edit.path)
        published = true
      } else {
        toast.success('已在本机归档')
      }
    } catch (error) {
      notifyWorkbenchError(
        archived ? `${label}提交未完成` : `无法归档${label}`,
        error,
        archived ? '本机归档已保留，可在此核对后重试。' : '请核对工作稿后重试。'
      )
    } finally {
      if (savedRevision && preview) {
        setReceipt({
          path: preview.edit.path,
          raw: preview.raw,
          draftRevision: savedRevision,
          published
        })
      }
      if (destination) {
        setPreview(undefined)
        refresh()
        try {
          await readBack()
        } catch (error) {
          notifyWorkbenchError('工作稿读取失败', error, '请更新资料后再次核对。')
        }
      }
      setBusy(false)
    }
  }
  return (
    <section id="archive" ref={sectionRef} className="g3-archive" aria-label="提交">
      <div className="flex items-center justify-between gap-3">
        <h2 className="mr-auto">提交{label}</h2>
        {currentReceipt && (
          <span role="status" className="text-xs text-muted-foreground">
            {currentReceipt.published ? '已提交到通用区' : '已在本机归档'}
          </span>
        )}
        <Button
          size="sm"
          disabled={disabled || busy || !owner || !document || currentReceipt?.published}
          onClick={() => void archive()}
        >
          预览提交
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
              {document?.version} · 提交{label}
            </DialogTitle>
            <DialogDescription>两种操作都会在本机归档。{shareTip(workflow)}</DialogDescription>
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
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" disabled={busy} onClick={() => setPreview(undefined)}>
                继续编辑
              </Button>
              <Button
                variant="outline"
                disabled={busy || disabled}
                onClick={() => void archive('local')}
              >
                仅本机归档
              </Button>
              <Button disabled={busy || disabled} onClick={() => void archive('team')}>
                {busy ? '处理中…' : '提交到通用区'}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </section>
  )
}
