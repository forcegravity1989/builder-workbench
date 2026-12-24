import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import type { ProjectManifest } from '../../../shared/workbench/team-project'
import { useRepositoryUpdate } from './use-managed-project'
import { notifyWorkbenchError } from './error-feedback'

export function useRepositoryUpdateDialog(
  owner: string | undefined,
  current: ProjectManifest | undefined,
  refresh: number,
  reload: () => void
) {
  const update = useRepositoryUpdate(owner, current, refresh)
  const [selected, setSelected] = useState<string>()
  const added = update?.additions.length ?? 0
  const removed = update?.removals.length ?? 0
  const changes = [added && `多 ${added} 个`, removed && `少 ${removed} 个`]
    .filter(Boolean)
    .join('、')
  return {
    hint: `本机比团队清单${changes}仓库，点击核对并更新仓库清单`,
    open: changes && update ? () => setSelected(update.id) : undefined,
    dialog: owner && current && update && selected === update.id && (
      <ProjectRepositoriesDialog
        owner={owner}
        current={current}
        update={update}
        reload={reload}
        close={() => setSelected(undefined)}
      />
    )
  }
}

function ProjectRepositoriesDialog({
  update,
  owner,
  current,
  reload,
  close
}: {
  owner: string
  current: ProjectManifest
  reload: () => void
  update: NonNullable<ReturnType<typeof useRepositoryUpdate>>
  close: () => void
}) {
  const [updating, setUpdating] = useState(false)
  const { additions, removals } = update
  const tooFew = current.repositories.length < 2
  const submit = async () => {
    setUpdating(true)
    try {
      await window.api.teamCollaboration.project({
        action: 'update',
        id: update.id,
        anchorId: owner,
        manifest: current,
        base: update.revision
      })
      toast.success('仓库清单已提交到通用区')
      reload()
      close()
    } catch (cause) {
      notifyWorkbenchError('更新失败', cause, '请刷新后再试。')
    } finally {
      setUpdating(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          close()
        }
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogTitle>更新仓库清单</DialogTitle>
        <DialogDescription>
          {tooFew
            ? '团队清单至少需要两个代码仓。本机资料仍可正常使用。'
            : `按本机项目更新团队清单，提交后共 ${current.repositories.length} 个仓库。`}
        </DialogDescription>
        <div className="grid min-w-0 gap-3 max-h-[45vh] overflow-y-auto scrollbar-sleek">
          {[
            { label: '新增', rows: additions },
            { label: '从团队清单移除', rows: removals }
          ].map(
            ({ label, rows }) =>
              rows.length > 0 && (
                <div key={label} className="rounded-lg border p-3 text-sm space-y-1">
                  <strong>
                    {label} {rows.length} 个仓库
                  </strong>
                  {rows.map((item) => (
                    <p key={item} className="break-all text-muted-foreground">
                      {item}
                    </p>
                  ))}
                </div>
              )
          )}
        </div>
        {!tooFew && removals.length > 0 && (
          <p className="text-sm text-muted-foreground">
            移除后，团队不再统计这些仓库的任务。历史记录、代码和工作区都会保留。请先提交引用这些仓库的计划和验收。
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="outline" disabled={updating} onClick={close}>
            取消
          </Button>
          <Button
            size="sm"
            disabled={updating || tooFew || !(additions.length || removals.length)}
            onClick={() => void submit()}
          >
            {updating ? '正在更新…' : '提交到通用区'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
