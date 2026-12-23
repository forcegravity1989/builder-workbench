import { useAppStore } from '@/store'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import type { ProjectManifest } from '../../../shared/workbench/team-project'
import type { Loaded } from './shared-project-data'
import { prepareEdit } from './project-material-edit'
import { saveManagedMaterial } from './save-managed-material'
import { closeProjectPage } from './project-page-state'

export async function openManagedWorkflow({
  owner,
  current,
  data,
  version,
  workflow,
  creating
}: {
  owner: string
  current: ProjectManifest
  data: Loaded
  version: string
  workflow: 'plan' | 'acceptance'
  creating?: boolean
}) {
  if (current.repositories.length !== data.manifest.repositories.length) {
    throw new Error('请先在项目墙确认更新仓库清单。')
  }
  const target = { workflow, data, title: version, version: creating ? undefined : version }
  const edit = await prepareEdit(owner, target, version, 'draft')
  const { snapshot } = edit
  const step = snapshot.prepared?.steps.find((item) => item.workflow === workflow)
  if (!step?.worktreeId) {
    throw new Error('尚未准备好工作区。')
  }
  if (
    !snapshot.draft ||
    (edit.content.kind === 'acceptance' &&
      JSON.parse(snapshot.draft.raw).planRef?.revision !== edit.content.value.planRef.revision)
  ) {
    if (
      snapshot.draft &&
      edit.content.kind === 'acceptance' &&
      !window.confirm('计划已变更。要按当前归档计划重新准备验收工作稿吗？原验收记录会保留。')
    ) {
      return
    }
    await saveManagedMaterial({ anchorId: owner, manifest: current, target, edit, action: 'save' })
  }
  if (workflow === 'plan' && !data.plans.some((p) => p.version === version)) {
    localStorage.setItem(`bw.project.draft.${data.project.associationKey}`, version)
  }
  const state = useAppStore.getState()
  await state.fetchWorktrees(snapshot.repo.id, {
    executionHostId: 'local',
    requireAuthoritative: true
  })
  closeProjectPage()
  if (activateAndRevealWorktree(step.worktreeId, { executionHostId: 'local' }) === false) {
    throw new Error('工作区已就绪，请从版本侧栏打开。')
  }
}
