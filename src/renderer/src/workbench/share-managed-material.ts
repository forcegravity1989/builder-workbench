import { toast } from 'sonner'
import type { ConfirmationDialogContextValue } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { projectPrefix, type ProjectManifest } from '../../../shared/workbench/team-project'
import type { ProjectMaterialWorkflow } from '../../../shared/workbench/project-material'
import { localRegistration } from './team-project-sharing'
import { rememberProjectAddress } from './shared-project-versions'

export function shareTip(kind: ProjectMaterialWorkflow) {
  const subject = {
    charter: '当前项目名片',
    milestones: '当前里程碑',
    plan: '最近一次本机归档的本版计划',
    acceptance: '最近一次本机归档的本版验收（含任务快照和人工结论）'
  }[kind]
  return `将${subject}共享到通用区。首次共享包含项目名和仓库清单，不含本机路径、代码或其他资料。持址 W3 用户可查看，无需登记群。`
}

// Only a deliberate share publishes the selected document. Group registration
// can advertise the same address but never selects documents to publish.
export async function shareManagedMaterial(
  anchorId: string,
  manifest: ProjectManifest,
  head: string,
  path: string,
  confirm: ConfirmationDialogContextValue
) {
  const api = window.api.teamCollaboration
  const original = localRegistration(anchorId)
  const local = await api.projectMaterial({ action: 'peek', anchorId })
  const raw = local?.files[path]
  if (!raw || local?.head !== head) {
    throw new Error('本机资料已变化，请刷新后重新共享。')
  }
  const input = { anchorId, manifest }
  const prepared = await api.project({
    ...input,
    id: original ?? crypto.randomUUID(),
    action: 'prepare'
  })
  const { id } = prepared
  if (!prepared.canWrite || (original && original !== id)) {
    throw new Error('请使用项目创建人的 W3 账号共享。')
  }
  if (
    path.endsWith('/acceptance.json') &&
    !prepared.files?.[path.replace(/acceptance\.json$/, 'data.json')]
  ) {
    throw new Error('请先共享本版计划，再共享验收。')
  }
  const existing = prepared.files?.[path]
  if (
    existing &&
    existing !== raw &&
    !(await confirm({
      title: '更新通用区的这份资料？',
      description: '通用区已有不同内容。确认后将以本机版本更新，原记录保留在历史中。',
      confirmLabel: '确认更新'
    }))
  ) {
    return false
  }
  const active = prepared.revision
    ? prepared
    : await api.project({ ...input, id, action: 'activate', base: prepared.revision })
  if (!active.revision) {
    throw new Error('项目地址尚未就绪，请重试。')
  }
  rememberProjectAddress(id, anchorId)
  const published = await api.project({
    ...input,
    id,
    action: 'publish',
    base: active.revision,
    head,
    path
  })
  if (!published.revision || !published.files?.[path]) {
    throw new Error('尚未读回共享资料，请核对后重试。')
  }
  try {
    await navigator.clipboard.writeText(projectPrefix + id)
    toast.success('已共享到通用区，项目地址已复制')
  } catch {
    toast.success('已共享到通用区，可从项目卡菜单复制地址')
  }
  return true
}
