import { isProjectMaterialRepo } from '../../../../shared/workbench/project-material'
import { useAppStore } from '@/store'
import { normalizeStoredWorkbenchVersionBinding } from '../../../../shared/workbench/version-binding'
import type { WorkbenchSkillTopic } from '../../../../shared/workbench/skill-assets'
import { getProjectReviewDirection } from '../project-review-direction-port'
import { installWorkbenchSkill } from '../workbench-skill-install'
import { nativeWorkspaceScopeKey, nativeWorkspaceScope } from './native-workspace'
import type { CycleScope } from './ports'

export type WorkbenchPromptScope = Omit<CycleScope, 'workflow'> & {
  workflow: WorkbenchSkillTopic
  worktreeId: string
  version?: string | null
}

export async function resolveWorkbenchPromptAssets(scope: WorkbenchPromptScope, request?: string) {
  const worktree = useAppStore
    .getState()
    .allWorktrees()
    .find((item) => {
      if (item.id !== scope.worktreeId) {
        return false
      }
      try {
        return (
          nativeWorkspaceScopeKey(nativeWorkspaceScope(item)) === nativeWorkspaceScopeKey(scope)
        )
      } catch {
        return false
      }
    })
  if (!worktree) {
    throw new Error('原生工作树不可用，无法准备流程 Skill')
  }
  const binding = normalizeStoredWorkbenchVersionBinding(worktree.workbenchVersionBinding)
  if (scope.workflow !== 'metrics-refresh') {
    const workflow = scope.workflow === 'week-planning' ? 'plan' : 'acceptance'
    if (
      !binding ||
      binding.workflow !== workflow ||
      (scope.version && binding.version !== scope.version)
    ) {
      throw new Error('请从版本侧栏打开对应版本的流程工作区。')
    }
  }
  const target = binding ? ` ${binding.version} 的版本` : ''
  const task =
    scope.workflow === 'metrics-refresh'
      ? '和我配置项目指标'
      : scope.workflow === 'week-planning'
        ? `和我制定${target}计划`
        : `和我开展${target}验收`
  const skillPath = await installWorkbenchSkill(scope, scope.worktreeId, scope.workflow)
  if (scope.workflow === 'metrics-refresh' && isProjectMaterialRepo({ id: scope.repoId })) {
    return {
      prompt: `完整读取并使用「${skillPath}」中的 Skill，和我配置多仓项目的项目级指标。这里是本机资料仓，正式基线为 main，项目业务仓以 .bw/repositories.json 或用户核对的信息为准。保留本机采集脚本，核对来源后生成 .bw/metrics.toml 和 .bw/metrics/snapshots/project.json（bw/metrics-snapshot/v1）。不执行他人提供的命令，不填写虚构读数，不在配置中放凭据或本机绝对路径。由用户回到项目总览提交到通用区，无需推送或提 PR。`
    }
  }
  const direction = await getProjectReviewDirection(scope).catch(() => null)
  const delivery =
    direction?.sourceRepository && direction.targetRepository && direction.targetBranch
      ? `如果本轮经用户授权提交，用当前固定工作树的分支。先核对项目本机 Git 各远端的实际地址，再推到 ${JSON.stringify(direction.publish)} 对应的 ${JSON.stringify(direction.sourceRepository)}，向 ${JSON.stringify(direction.targetRepository)} 的 ${JSON.stringify(direction.targetBranch)} 发起或沿用 PR/MR。即使分支同名也要按仓库核对两端。归档记录填写目标仓的评审地址与编号。若上述地址已变化，先请用户在本机 Monica 的仓库设置中核对本项目的「主仓」和「我的推送仓」，方向未核清时保留本地改动。`
      : !direction || direction.error
        ? '项目的提交方向暂不可用。提交前先请用户在本机 Monica 的仓库设置中核对本项目的「主仓」和「我的推送仓」，保留本地改动。'
        : ''
  const history =
    scope.workflow === 'week-planning' && direction?.targetTrackingRef
      ? `核验前版已归档验收来源时，本项目正式基线是主仓跟踪引用 ${JSON.stringify(direction.targetTrackingRef)}。若无法读取该引用，说明缺口并保留已有材料。`
      : ''
  return {
    prompt: [`完整读取并使用「${skillPath}」中的 Skill，${request ?? task}。`, delivery, history]
      .filter(Boolean)
      .join('\n\n')
  }
}

export async function buildCyclePrompt(
  scope: CycleScope,
  worktreeId: string,
  version?: string | null
) {
  return (
    await resolveWorkbenchPromptAssets({
      ...scope,
      worktreeId,
      version,
      workflow: scope.workflow === 'plan' ? 'week-planning' : 'version-acceptance'
    })
  ).prompt
}
