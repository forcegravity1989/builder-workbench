import { toast } from 'sonner'
import type { ProjectManifest } from '../../../shared/workbench/team-project'
import type { ProjectMaterialWorkflow } from '../../../shared/workbench/project-material'
import { localRegistration } from './team-project-sharing'
import { rememberProjectAddress } from './shared-project-versions'

export function shareTip(kind: ProjectMaterialWorkflow) {
  const subject = {
    charter: '当前项目名片',
    milestones: '当前里程碑',
    plan: '本版计划',
    acceptance: '本版验收（含任务快照和人工结论）'
  }[kind]
  return `将${subject}提交到通用区。首次提交包含项目名和仓库清单，不含本机路径、代码或其他资料。可访问该共享项目的人都能查看和修改，无需登记群。`
}

export async function shareManagedMaterial(
  anchorId: string,
  manifest: ProjectManifest,
  head: string,
  path: string
) {
  const original = localRegistration(anchorId)
  const { id, revision, files } = await window.api.teamCollaboration.project({
    action: 'publish',
    anchorId,
    manifest,
    head,
    path,
    id: original ?? undefined
  })
  if (!revision || !files?.[path]) {
    throw new Error('尚未读回提交结果，请核对后重试。')
  }
  if (!original) {
    rememberProjectAddress(id, anchorId)
  }
  toast.success('已提交到通用区')
  return true
}
