import { openManagedProject } from './project-destination'
import { notifyWorkbenchError } from './error-feedback'
import { useAppStore } from '@/store'
import type { ConfirmationDialogContextValue } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { nativeProjectManifest } from '../../../shared/workbench/team-project'
import {
  sharedProjectVersions,
  editableProjectId,
  rememberProjectAddress
} from './shared-project-versions'
import { readManagedCopy, virtualAddress } from './managed-project-copy'
import { decode, type Loaded } from './shared-project-data'
import { prepareManagedEdit } from './save-managed-material'
import { closeProjectPage } from './project-page-state'

export function openManagedStage(
  id: string,
  workflow: 'plan' | 'acceptance' | 'tasks',
  version: string | undefined,
  confirm: ConfirmationDialogContextValue
) {
  if (!version) {
    openManagedProject(id)
    return
  }
  if (workflow === 'tasks') {
    openManagedProject(id, 'tasks', version)
    return
  }
  void resumeManagedWorkflow(id, version, confirm, workflow).catch((cause) =>
    notifyWorkbenchError('无法打开工作区', cause, '请刷新项目后再试。')
  )
}

async function resumeManagedWorkflow(
  id: string,
  version: string,
  confirm: ConfirmationDialogContextValue,
  workflow: 'plan' | 'acceptance'
) {
  const localId = editableProjectId(id)
  const owner = localId.slice(6)
  const project = sharedProjectVersions(localId)
  const state = useAppStore.getState()
  const anchor = state.repos.find(
    (repo) => repo.id === owner && getRepoExecutionHostId(repo) === 'local'
  )
  const { projects, setups } = getProjectHostSetupProjectionFromState(state)
  const native = anchor && nativeProjectManifest(anchor, state.repos, projects, setups)
  const { record } = await readManagedCopy(owner, native ?? undefined, true)
  if (
    record.id !== localId ||
    (project &&
      (project.associationKey !== record.associationKey || project.revision !== record.revision))
  ) {
    throw new Error('本机项目资料已变化，请刷新后重试。')
  }
  const data = decode(record)
  const address = virtualAddress(owner)
  if (address) {
    rememberProjectAddress(address, owner)
  }
  if (!data.plans.some((plan) => plan.version === version)) {
    throw new Error('未找到该版本，请更新资料后重试。')
  }
  await openManagedWorkflow({ owner, data, version, workflow, confirm })
}

export async function openManagedWorkflow({
  owner,
  data,
  version,
  workflow,
  confirm,
  creating
}: {
  owner: string
  data: Loaded
  version: string
  workflow: 'plan' | 'acceptance'
  confirm: ConfirmationDialogContextValue
  creating?: boolean
}) {
  const target = { workflow, data, title: version, version: creating ? undefined : version }
  const edit = await prepareManagedEdit(owner, target, confirm, version)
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
}
