import type { ConfirmationDialogContextValue } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import type { ProjectManifest } from '../../../shared/workbench/team-project'
import { localRegistration } from './team-project-sharing'

export async function syncProjectMaterials(
  anchorId: string,
  id: string,
  manifest?: ProjectManifest,
  confirm?: ConfirmationDialogContextValue
) {
  const projectId = id.startsWith('local:') ? localRegistration(anchorId) : id
  if (!projectId) {
    throw new Error('此项目还没有通用区地址。首次提交资料后即可更新。')
  }
  const api = window.api.teamCollaboration
  const input = { action: 'sync' as const, anchorId, projectId }
  let updated = await api.projectMaterial(input)
  if (updated?.conflicts) {
    const { revision, paths } = updated.conflicts
    const list = paths.join('、')
    if (
      !confirm ||
      !(await confirm({
        title: '有修改无法自动合并',
        description: `以下资料两边都改过：${list}。保留本机版本后，下次提交这些资料将替换通用区对应内容。取消后可开会话对照修改。`,
        confirmLabel: '保留本机版本',
        confirmVariant: 'destructive'
      }))
    ) {
      throw new Error(`更新已取消，本机修改已保留。待核对：${list}`)
    }
    updated = await api.projectMaterial({
      ...input,
      keepLocalAt: revision,
      expectedHead: updated.head
    })
  }
  if (!updated || updated.conflicts) {
    throw new Error(`未读回更新结果，请核对${manifest?.name ?? '项目地址'}后重试。`)
  }
}
