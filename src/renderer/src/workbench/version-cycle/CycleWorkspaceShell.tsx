import { isProjectMaterialRepo } from '../../../../shared/workbench/project-material'
import { ManagedCycle } from './ManagedCycle'
import { ErrorDetails } from '../error-feedback'
import { useCycleWorkspace } from './cycle-workspace-context'
import { PlanningBoard } from '../version-planning/PlanningBoard'
import { AcceptancePage } from '../version-acceptance/AcceptancePage'
import { VersionReadonlyMaterialView } from './VersionReadonlyMaterialView'
import { CyclePrReviewView } from './CyclePrReviewView'
import { useCyclePrReview } from '../cycle-view-state'
import { usePackagePipelineWarmup } from '../version-acceptance/use-package-pipeline-warmup'

export function CycleWorkspaceShell() {
  const workspace = useCycleWorkspace()
  const scope = workspace?.context.scope
  const material = scope && isProjectMaterialRepo({ id: scope.repoId })
  usePackagePipelineWarmup(material ? undefined : workspace?.context)
  if (!workspace) {
    return null
  }
  const { context } = workspace
  if (material) {
    return (
      <ManagedCycle key={context.worktreeId} workspace={workspace}>
        {(managed) => <CycleBoard workspace={managed} />}
      </ManagedCycle>
    )
  }
  return <CycleBoard workspace={workspace} />
}
function CycleBoard({
  workspace
}: {
  workspace: NonNullable<ReturnType<typeof useCycleWorkspace>>
}) {
  const prReview = useCyclePrReview()
  const { workflow, context, prepareMetrics, busy, notice, start, configure, readonlyBrowse } =
    workspace
  const entry = { workflow, busy, notice, start, configure }
  if (prReview) {
    return (
      <section
        className="vc-board-col"
        aria-label={prReview.target.workflow === 'plan' ? '计划 PR 评审' : '验收 PR 评审'}
      >
        <div className="vc-board-content">
          <CyclePrReviewView
            key={`${prReview.provider}:${prReview.identity.host}/${prReview.identity.path}#${prReview.prNumber}`}
            session={prReview}
            renderBoard={({ diff, companionPlan, changedOnly }) =>
              diff.kind === 'plan' ? (
                <PlanningBoard
                  context={context}
                  prepareMetrics={prepareMetrics}
                  entry={entry}
                  reviewData={{ diff, changedOnly }}
                />
              ) : (
                <AcceptancePage
                  context={context}
                  entry={entry}
                  reviewData={{ diff, companionPlan, changedOnly }}
                />
              )
            }
          />
        </div>
      </section>
    )
  }
  return (
    <section
      className="vc-board-col"
      aria-busy={context.syncing}
      aria-label={workflow === 'plan' ? '计划材料' : '验收材料'}
    >
      {context.syncing && (
        <p role="status" className="vc-notice">
          {context.updateMaterials ? '正在更新资料…' : '正在同步主干，现有材料暂时只读…'}
        </p>
      )}
      <div className="vc-board-content" inert={context.syncing}>
        {!context.worktreeId ? (
          readonlyBrowse ? (
            /* 历史版本或固定验收快照只读回看，不准备工作树。 */
            <VersionReadonlyMaterialView
              workflow={workflow}
              version={readonlyBrowse.version}
              fixedAcceptance={readonlyBrowse.fixedAcceptance}
              source={readonlyBrowse.source}
            />
          ) : (
            <>
              {context.error ? (
                <ErrorDetails
                  className="vc-notice"
                  summary="项目工作区未就绪 · 查看详情"
                  detail={context.error}
                />
              ) : notice ? (
                <p role="status" className="vc-notice">
                  {notice}
                </p>
              ) : null}
              <p className="vc-notice">
                {context.error ? '检查主机连接和项目工作区后重新进入。' : '正在准备项目工作区…'}
              </p>
            </>
          )
        ) : workflow === 'plan' ? (
          <PlanningBoard context={context} prepareMetrics={prepareMetrics} entry={entry} />
        ) : (
          <AcceptancePage context={context} entry={entry} />
        )}
      </div>
    </section>
  )
}
