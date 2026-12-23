import { useAppStore } from '@/store'
import type { ConfirmationDialogContextValue } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import type { ProjectManifest } from '../../../shared/workbench/team-project'
import type { Loaded } from './shared-project-data'
import { prepareManagedEdit } from './save-managed-material'
import { closeProjectPage } from './project-page-state'

// A later read of the team wall must never silently advance an open draft's base.
const editBases = new Map<string, { associationKey: string; revision: string }>()

export function readManagedEditBase(worktreeId: string) {
  return editBases.get(worktreeId)
}

export async function openManagedWorkflow({
  owner,
  current,
  data,
  version,
  workflow,
  confirm,
  creating
}: {
  owner: string
  current: ProjectManifest
  data: Loaded
  version: string
  workflow: 'plan' | 'acceptance'
  confirm: ConfirmationDialogContextValue
  creating?: boolean
}) {
  if (current.repositories.length !== data.manifest.repositories.length) {
    throw new Error('请先在项目墙确认更新仓库清单。')
  }
  const target = { workflow, data, title: version, version: creating ? undefined : version }
  const edit = await prepareManagedEdit(owner, current, target, confirm, version)
  if (!edit) {
    return
  }
  const { snapshot } = edit
  const step = snapshot.prepared?.steps.find((item) => item.workflow === workflow)
  if (!step?.worktreeId) {
    throw new Error('尚未准备好工作区。')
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
  editBases.set(step.worktreeId, {
    associationKey: data.project.associationKey,
    revision: data.revision === 'empty' ? snapshot.head : data.revision
  })
}
