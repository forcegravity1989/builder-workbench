import { openManagedProject } from './project-destination'
import { notifyWorkbenchError } from './error-feedback'
import { useAppStore } from '@/store'
import type { ConfirmationDialogContextValue } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { nativeProjectManifest, type ProjectManifest } from '../../../shared/workbench/team-project'
import { sharedProjectVersions, type SharedProjectVersions } from './shared-project-versions'
import { decode, localRecord, type Loaded } from './shared-project-data'
import { prepareManagedEdit } from './save-managed-material'
import { closeProjectPage } from './project-page-state'

// A later read of the team wall must never silently advance an open draft's base.
const editBases = new Map<string, { associationKey: string; revision: string }>()

export function readManagedEditBase(worktreeId: string) {
  return editBases.get(worktreeId)
}

// Route from the wall, sidebar and overview through the same creator checks.
export function openManagedStage(
  id: string,
  workflow: 'plan' | 'acceptance' | 'tasks',
  version: string | undefined,
  confirm: ConfirmationDialogContextValue
) {
  const project = sharedProjectVersions(id)
  if (!project?.anchorId || !version || workflow === 'tasks') {
    openManagedProject(id, workflow, version)
    return
  }
  void resumeManagedPlan(project, version, confirm, workflow).catch((cause) =>
    notifyWorkbenchError('无法打开工作区', cause, '请刷新项目后再试。')
  )
}

export async function resumeManagedPlan(
  project: SharedProjectVersions,
  version: string,
  confirm: ConfirmationDialogContextValue,
  workflow: 'plan' | 'acceptance' = 'plan'
) {
  const latest = sharedProjectVersions(project.id)
  if (
    !latest?.anchorId ||
    latest.anchorId !== project.anchorId ||
    latest.associationKey !== project.associationKey ||
    latest.revision !== project.revision
  ) {
    throw new Error('项目资料或登录状态已变化。')
  }
  const state = useAppStore.getState()
  const anchor = state.repos.find(
    (repo) => repo.id === latest.anchorId && getRepoExecutionHostId(repo) === 'local'
  )
  const { projects, setups } = getProjectHostSetupProjectionFromState(state)
  const current = anchor && nativeProjectManifest(anchor, state.repos, projects, setups)
  if (!current) {
    throw new Error('请核对项目仓库清单。')
  }
  const record = project.local
    ? localRecord(
        latest.anchorId,
        current,
        await window.api.teamCollaboration.projectMaterial({
          action: 'peek',
          anchorId: latest.anchorId
        })
      )
    : await window.api.teamCollaboration.project({ action: 'read', id: project.id })
  if (
    !record.canWrite ||
    record.id !== project.id ||
    record.associationKey !== project.associationKey ||
    record.revision !== project.revision
  ) {
    throw new Error('项目资料或登录状态已变化。')
  }
  const data = decode(record)
  if (
    !current ||
    !data.manifest.repositories.every((repo) => current.repositories.includes(repo))
  ) {
    throw new Error('请核对项目仓库清单。')
  }
  await openManagedWorkflow({
    owner: latest.anchorId,
    current,
    data,
    version,
    workflow,
    confirm,
    creating: !project.plans.some((plan) => plan.version === version)
  })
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
