import { projectFileRevision } from '../shared-project-data'
import { useEffect, useState } from 'react'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { getRepoExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { projectMaterialRepoId } from '../../../../shared/workbench/project-material'
import {
  AcceptanceMaterialSchema,
  PlanningMaterialSchema
} from '../../../../shared/workbench/version-material'
import { openProjectOverviewSource } from '../project-page-state'
import { ReadonlyMaterialSections, type ViewState } from './ReadonlyMaterialSections'
import type { CycleWorkspace } from './cycle-workspace-context'

// A fixed material worktree is an Orca conversation workspace. Publish only
// from the project preview, never through single-repository PR controls.
export function ProjectMaterialDraftPane({ workspace }: { workspace: CycleWorkspace }) {
  const { workflow, context } = workspace
  const { scope, version, materialRefresh } = context
  const anchor = useAppStore((state) =>
    state.repos.find(
      (repo) =>
        repo.kind === 'folder' &&
        getRepoExecutionHostId(repo) === 'local' &&
        projectMaterialRepoId(repo.id) === scope?.repoId
    )
  )
  const [attempt, reload] = useState(0)
  const [view, setView] = useState<ViewState>({ kind: 'loading' })
  useEffect(() => {
    let active = true
    async function load(): Promise<ViewState> {
      if (!anchor || !version || scope?.hostId !== 'local' || scope.runtimeOwnerEnvironmentId) {
        return { kind: 'missing', message: '请从本机项目总览继续。' }
      }
      const result = await window.api.teamCollaboration.projectMaterial({
        anchorId: anchor.id,
        action: 'read',
        workflow,
        version
      })
      if (!result?.draft) {
        return { kind: 'missing', message: '工作稿尚未写入。' }
      }
      const raw = JSON.parse(result.draft.raw)
      if (workflow === 'plan') {
        const document = PlanningMaterialSchema.parse(raw)
        if (document.version !== version) {
          throw new Error('工作稿与版本不一致。')
        }
        return { kind: 'plan', document, sourceCommit: result.head, committedAt: '' }
      }
      const document = AcceptanceMaterialSchema.parse(raw)
      const planRaw = result.files[`.bw/planning/${version}/data.json`]
      const plan = PlanningMaterialSchema.parse(JSON.parse(planRaw))
      const ref = document.planRef
      if (
        document.version !== version ||
        ref.kind !== 'committed' ||
        plan.version !== version ||
        ref.version !== version ||
        ref.cycleId !== plan.cycleId ||
        document.cycleId !== plan.cycleId ||
        ref.revision !== (await projectFileRevision(planRaw))
      ) {
        return {
          kind: 'missing',
          message: '工作稿引用的计划与当前归档不同，请返回项目核对后继续验收。'
        }
      }
      for (const row of document.results) {
        delete row.decision
      }
      return { kind: 'acceptance', document, plan, sourceCommit: result.head }
    }
    void load().then(
      (value) => {
        if (active) {
          setView(value)
        }
      },
      (cause) => {
        if (active) {
          setView({ kind: 'error', summary: '工作稿暂不可读', detail: cause })
        }
      }
    )
    return () => {
      active = false
    }
  }, [
    anchor,
    scope?.hostId,
    scope?.runtimeOwnerEnvironmentId,
    version,
    workflow,
    attempt,
    materialRefresh
  ])
  return (
    <section className="vc-board-col" aria-label="项目工作稿">
      <div className="vc-board-content">
        <div className="flex flex-wrap items-center gap-2 p-3">
          <strong className="mr-auto text-sm">
            {version} · {workflow === 'plan' ? '计划' : '验收'}工作稿
          </strong>
          <Button size="sm" variant="outline" onClick={() => reload((n) => n + 1)}>
            刷新工作稿
          </Button>
          <Button
            size="sm"
            disabled={!anchor}
            onClick={() => {
              if (anchor) {
                openProjectOverviewSource(anchor)
              }
            }}
          >
            返回项目核对归档
          </Button>
        </div>
        <ReadonlyMaterialSections state={view} scope={null} sharedProject />
      </div>
    </section>
  )
}
