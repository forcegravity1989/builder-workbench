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
  const additions = update?.additions.length ?? 0
  return {
    additions,
    open: additions && update ? () => setSelected(update.id) : undefined,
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
  const { additions } = update
  const content = (
    <>
      {additions.length > 0 && (
        <div className="rounded-lg border p-3 text-sm space-y-2">
          <strong>新增 {additions.length} 个代码仓</strong>
          {additions.map((item) => (
            <p className="break-all text-muted-foreground" key={item}>
              {item}
            </p>
          ))}
          <p>确认后成员可在原项目中看到这些仓库，已有版本保持不变。</p>
          <Button
            size="sm"
            disabled={updating}
            onClick={() => {
              setUpdating(true)
              void window.api.teamCollaboration
                .project({
                  action: 'update',
                  id: update.id,
                  anchorId: owner,
                  manifest: current,
                  base: update.revision
                })
                .then(
                  () => {
                    toast.success('仓库清单已提交到通用区')
                    reload()
                    close()
                  },
                  (cause) => notifyWorkbenchError('更新失败', cause, '请刷新后再试。')
                )
                .finally(() => setUpdating(false))
            }}
          >
            {updating ? '正在更新…' : '提交到通用区'}
          </Button>
        </div>
      )}
      {!additions.length && <p>当前仓库清单已同步。</p>}
    </>
  )
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          close()
        }
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <div className="grid min-w-0 gap-4 max-h-[75vh] overflow-y-auto scrollbar-sleek">
          <DialogTitle>更新仓库清单</DialogTitle>
          <DialogDescription>
            提交后，团队成员可查看和更新项目资料。业务代码仍留在原仓库。
          </DialogDescription>
          {content}
        </div>
      </DialogContent>
    </Dialog>
  )
}
