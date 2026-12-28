import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useState } from 'react'
import { toast } from 'sonner'
import type { ProjectManifest } from '../../../shared/workbench/team-project'
import { notifyWorkbenchError } from './error-feedback'
import { syncProjectMaterials } from './sync-project-materials'

export function useManagedMaterialUpdate(
  anchorId: string | undefined,
  id: string,
  current: ProjectManifest | undefined,
  refresh: () => void
) {
  const confirm = useConfirmationDialog()
  const [running, setSyncing] = useState(false)
  // reload() schedules an asynchronous local read. Keep editing suspended
  // until useManagedProject replaces the pre-update snapshot.
  const [awaitingRead, setAwaitingRead] = useState<ProjectManifest>()
  const syncing = running || (!!current && current === awaitingRead)
  const [materialRefresh, setMaterialRefresh] = useState(0)
  function refreshMaterials() {
    setAwaitingRead(current)
    refresh()
  }
  async function updateMaterials(beforeUpdate?: () => Promise<void>) {
    if (syncing) {
      return
    }
    if (!anchorId || !current) {
      refresh()
      return
    }
    setSyncing(true)
    let started = false
    try {
      await beforeUpdate?.()
      started = true
      const pulled = await syncProjectMaterials(anchorId, id, current, confirm)
      toast.success(pulled ? '项目资料已更新' : '已刷新本机资料')
    } catch (error) {
      notifyWorkbenchError('资料更新未完成', error, '请核对本机修改后再试。')
    } finally {
      setSyncing(false)
      if (started) {
        setMaterialRefresh((n) => n + 1)
        refreshMaterials()
      }
    }
  }
  return { syncing, materialRefresh, updateMaterials, refreshMaterials }
}
