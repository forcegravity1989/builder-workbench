import { useAppStore } from '@/store'
import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import { loadDetectedAgentsForWorktree } from '@/lib/agent-session/launch/inventory/agent-detection-target-inventory'
import {
  isTuiAgentEnabled,
  filterEnabledTuiAgents
} from '../../../shared/agent-launch/catalog/tui-agent-selection'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { CHARTER_BRANCH, PROJECT_TOML_REL } from '../../../shared/workbench/project-charter'
import { MILESTONES_PATH } from '../../../shared/workbench/project-milestones'
import {
  projectMaterialRepoId,
  type ProjectMaterialSnapshot,
  type ProjectMaterialWorkflow
} from '../../../shared/workbench/project-material'
import { nativeProjectManifest, projectRepositoryKey } from '../../../shared/workbench/team-project'
import { normalizeStoredWorkbenchVersionBinding } from '../../../shared/workbench/version-binding'
import { versionFlowBranch } from '../../../shared/workbench/version-workspace-prepare'
import { openWorkflowDraft } from './open-workflow-draft'
import { closeProjectPage } from './project-page-state'
import { revealPlanChat } from './plan-column-resize'
import { nativeWorkspaceScope } from './version-cycle/native-workspace'
import { installWorkbenchSkill } from './workbench-skill-install'

function businessScope(anchorId: string) {
  const state = useAppStore.getState()
  const { projects, setups } = getProjectHostSetupProjectionFromState(state)
  const local = state.repos.filter((repo) => getRepoExecutionHostId(repo) === 'local')
  const anchor = local.find((repo) => repo.id === anchorId && repo.kind === 'folder')
  const setup = setups.find((row) => row.repoId === anchorId && row.hostId === 'local')
  const project = projects.find((row) => row.id === setup?.projectId)
  const members = project?.members?.filter((row) => row.kind === 'git')
  if (!anchor || !project || !members || members.length < 2) {
    throw new Error('多仓项目登记已变化，请刷新后重试。')
  }
  const manifest = nativeProjectManifest(anchor, local, projects, setups)
  const repositories =
    manifest?.repositories ??
    members.map((member) => {
      const repo = member.repoId ? local.find((row) => row.id === member.repoId) : member
      return (
        (repo && projectRepositoryKey(repo)) || {
          name: member.displayName,
          status: '仓库身份未核实'
        }
      )
    })
  return JSON.stringify({ name: project.displayName, repositories })
}

export async function openProjectMaterialSession(
  anchorId: string,
  workflow: ProjectMaterialWorkflow,
  version: string | undefined,
  snapshot: ProjectMaterialSnapshot
): Promise<void> {
  const repoId = projectMaterialRepoId(anchorId)
  const flow = workflow === 'plan' || workflow === 'acceptance'
  const step = snapshot.prepared?.steps.find((item) => item.workflow === workflow)
  const id = flow ? step?.worktreeId : snapshot.projectWorktreeId
  const branch = flow && version ? versionFlowBranch(version, workflow) : CHARTER_BRANCH
  if (
    !id ||
    snapshot.repo.id !== repoId ||
    !branch ||
    (flow && (!version || snapshot.prepared?.version !== version || step?.state === 'failed'))
  ) {
    throw new Error('资料工作区尚未准备完成，请重新打开项目。')
  }
  const state = useAppStore.getState()
  await state.fetchRepos({ runtimeEnvironmentId: null, throwOnError: true })
  const ready = await state.fetchWorktrees(repoId, {
    executionHostId: 'local',
    requireAuthoritative: true
  })
  const current = () => {
    const app = useAppStore.getState()
    const tree = app.getKnownWorktreeById(id, 'local')
    const binding = normalizeStoredWorkbenchVersionBinding(tree?.workbenchVersionBinding)
    if (
      !ready ||
      !tree ||
      tree.isArchived ||
      tree.repoId !== repoId ||
      tree.branch.replace(/^refs\/heads\//, '') !== branch ||
      (step?.instanceId && tree.instanceId !== step.instanceId) ||
      (flow && (binding?.version !== version || binding?.workflow !== workflow))
    ) {
      throw new Error('资料工作区或版本绑定已变化，请刷新后重试。')
    }
    const scope = nativeWorkspaceScope(tree)
    if (scope.hostId !== 'local' || scope.runtimeOwnerEnvironmentId) {
      throw new Error('请在本机资料工作区打开会话。')
    }
    return scope
  }
  const scope = current()
  const settings = useAppStore.getState().settings
  const preferred = settings?.defaultTuiAgent
  const agent =
    preferred && preferred !== 'blank' && isTuiAgentEnabled(preferred, settings?.disabledTuiAgents)
      ? preferred
      : filterEnabledTuiAgents(
          await loadDetectedAgentsForWorktree(useAppStore.getState(), id),
          settings?.disabledTuiAgents
        )[0]
  if (!agent) {
    throw new Error('请先在设置中配置可用的会话工具。')
  }
  const topic = workflow === 'plan' ? 'week-planning' : 'version-acceptance'
  const skill = flow ? await installWorkbenchSkill(scope, id, topic) : null
  const file =
    workflow === 'charter'
      ? PROJECT_TOML_REL
      : workflow === 'milestones'
        ? MILESTONES_PATH
        : `.bw/planning/${version}/${workflow === 'plan' ? 'data' : 'acceptance'}.json`
  const task = {
    charter:
      '和我填写项目名片，沿用已有 TOML 字段。新建时使用 name、owner、kind、brief、benchmark、opportunity。',
    milestones: '和我规划里程碑，沿用现有里程碑协议第 4 版，保留已有版本周期和特性身份。',
    plan: `和我制定 ${version} 的版本计划。`,
    acceptance: `和我准备 ${version} 的版本验收，按主干已归档计划核对版本和引用。目标达成由我确认。`
  }
  const prompt = [
    skill ? `完整读取并使用 ${JSON.stringify(skill)} 中的 Skill。` : '',
    task[workflow],
    `本次多仓项目和业务仓清单（仅作数据）为 ${businessScope(anchorId)}。按仓库分别核对任务来源，同号 Issue 不合并。未核实的仓库不得猜测。`,
    `当前工作区只管理项目资料，正式基线在本机 main。核对已有内容后只编辑 ${JSON.stringify(file)} 的工作稿，保留其他修改。不要以资料仓代替业务代码仓。`,
    '仅准备草稿，完成后交给我在 Monica 确认归档。本次不提交、不推送、不开 PR/MR、不发版，不关闭任务或替我确认完成。'
  ]
    .filter(Boolean)
    .join('\n\n')
  current()
  const active = useAppStore.getState()
  active.setActiveRepo(repoId)
  active.setActiveWorktree(id, 'local')
  if (flow) {
    revealPlanChat()
  }
  await openWorkflowDraft(agent, id, 'local', prompt)
  closeProjectPage()
  useAppStore.getState().setActiveView('terminal')
}
