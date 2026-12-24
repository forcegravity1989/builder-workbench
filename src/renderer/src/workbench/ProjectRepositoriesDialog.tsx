import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import type { ProjectManifest } from '../../../shared/workbench/team-project'
import type { RepositoryUpdate } from './use-managed-project'
import { notifyWorkbenchError } from './error-feedback'

export function ProjectRepositoriesDialog({
  update,
  unavailable,
  owner,
  current,
  reload,
  close
}: {
  owner?: string
  current?: ProjectManifest
  reload: () => void
  update?: RepositoryUpdate
  unavailable: boolean
  close: () => void
}) {
  const [updating, setUpdating] = useState(false)
  const additions = update?.additions ?? []
  const content = (
    <>
      {owner && current && update && additions.length > 0 && (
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
      {!additions.length && (
        <p>
          {unavailable
            ? '暂时无法读取共享清单，请刷新项目后重试。'
            : update
              ? '当前仓库清单已同步。'
              : '正在读取共享清单…'}
        </p>
      )}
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
            提交后，持有项目地址的人可查看和更新项目资料。业务代码仍留在原仓库。
          </DialogDescription>
          {content}
        </div>
      </DialogContent>
    </Dialog>
  )
}
