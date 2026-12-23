import { useManagedProject } from './use-managed-project'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { openManagedWorkflow } from './open-managed-workflow'
import type { Repo } from '../../../shared/repository/repo-types'
import { getRepoRowIdentity } from '@/store/repos/repo-host-identity'
import { ErrorDetails } from './error-feedback'
import React, { useRef, useState } from 'react'
import { Plus, LoaderCircle } from 'lucide-react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { track } from '@/diagnostics/telemetry/telemetry'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { validatePlanningVersion } from '../../../shared/workbench/version-document'
import {
  prepareFailed,
  versionFlowBranch,
  type VersionWorkspacePrepareResult
} from '../../../shared/workbench/version-workspace-prepare'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import { nativeVersionWorkspacePort } from './version-workspace-port'
import { setBrowsedVersion } from './version-context-state'
import { WORKFLOW_TREE_LABELS } from './version-labels'
import type { VersionCatalogState } from './use-version-catalog'
import { closeProjectPage } from './project-page-state'

export type CreateVersionSelection = {
  projects: readonly Repo[]
  name: string
  setName: (name: string) => void
  onSelect: (key: string) => void
  onClose: () => void
}

/**
 * 只准备流程树，不启动会话、自动化或预建目标/任务树。
 * 部分成功保留并逐步回报；已有版本从版本行补齐，不重复创建。
 */

export function NewVersionDialog({
  catalog,
  projectKey,
  projectName,
  selectedProject,
  selection,
  onCreated,
  createManaged
}: {
  selectedProject: string
  selection: CreateVersionSelection
  catalog: VersionCatalogState | null
  projectKey: string
  projectName: string
  onCreated: (version: string) => void
  createManaged?: (version: string) => Promise<void>
}): React.JSX.Element {
  const { name, setName, onSelect, onClose, projects } = selection
  const nameInput = useRef<HTMLInputElement>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<VersionWorkspacePrepareResult | null>(null)

  function validate(input: string): string | null {
    const value = input.trim()
    if (!value) {
      return '请填写版本名，例如 v0.9。'
    }
    try {
      validatePlanningVersion(value)
    } catch {
      return '请填写有效版本名，例如 v0.9；不能包含路径或特殊文件名。'
    }
    if (!versionFlowBranch(value, 'plan') || !versionFlowBranch(value, 'acceptance')) {
      return '版本名不能组成合法的流程分支名，请换一个版本名。'
    }
    const existing = (catalog?.catalog?.entries ?? []).find(
      (entry) => entry.version.toLowerCase() === value.toLowerCase()
    )
    if (existing && !(report?.version === value && prepareFailed(report))) {
      return `该版本已存在：${existing.version}`
    }
    return null
  }

  async function runPrepare(version: string): Promise<void> {
    if (createManaged) {
      setBusy(true)
      try {
        await createManaged(version)
        onClose()
      } catch (error) {
        setFormError(error instanceof Error ? error.message : String(error))
      } finally {
        setBusy(false)
      }
      return
    }
    const scope = catalog?.scope
    if (!catalog || !scope) {
      setFormError('项目工作区尚未就绪，请稍后再试')
      return
    }
    setBusy(true)
    setFormError(null)
    try {
      const result = await nativeVersionWorkspacePort({
        hostId: scope.hostId,
        runtimeOwnerEnvironmentId: scope.runtimeOwnerEnvironmentId
      }).prepare({ repoId: scope.repoId, hostId: scope.hostId, version })
      setReport(result)
      const state = useAppStore.getState()
      // Opening needs this host's registered trees; other hosts update independently.
      const others = catalog.repoIds.filter((repoId) => repoId !== scope.repoId)
      for (const repoId of others) {
        void state
          .fetchWorktrees(repoId)
          .finally(catalog.reload)
          .catch(() => {})
      }
      await state.fetchWorktrees(scope.repoId, { executionHostId: scope.hostId })
      catalog.reload()
      const failed = prepareFailed(result)
      if (!failed) {
        // 结果层埋点（#687）：版本工作区完整创建成功才计数；版本名不上报。
        track('bw_version_created', {})
        const planStep = result.steps.find((step) => step.workflow === 'plan')
        setBrowsedVersion(projectKey, version)
        onCreated(version)
        closeProjectPage()
        onClose()
        if (
          planStep?.worktreeId &&
          activateAndRevealWorktree(planStep.worktreeId, { executionHostId: scope.hostId }) ===
            false
        ) {
          toast.error('工作区已就绪，但打开失败，请在原生项目工作区中核对。')
        } else {
          toast.success(`版本 ${version} 已创建。`)
        }
      }
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  function submit(event: React.FormEvent): void {
    event.preventDefault()
    if (busy) {
      return
    }
    const failure = validate(name)
    if (failure) {
      setFormError(failure)
      return
    }
    setReport(null)
    void runPrepare(name.trim())
  }

  const reportFailed = prepareFailed(report)

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          onClose()
        }
      }}
    >
      <DialogContent
        className="max-w-md"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          nameInput.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>新建版本</DialogTitle>
          <DialogDescription className="sr-only">{projectName ?? '当前项目'}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="grid gap-3 min-[381px]:grid-cols-2">
            <label className="flex min-w-0 flex-col gap-1.5 text-sm">
              <span className="font-medium">项目</span>
              <select
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                disabled={busy}
                value={selectedProject}
                onChange={(event) => onSelect(event.target.value)}
              >
                {projects.map((repo) => (
                  <option value={getRepoRowIdentity(repo)} key={getRepoRowIdentity(repo)}>
                    {repo.displayName}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-w-0 flex-col gap-1.5 text-sm">
              <span className="font-medium">版本名</span>
              <input
                ref={nameInput}
                autoComplete="off"
                placeholder="例如 v0.9"
                value={name}
                disabled={busy}
                onChange={(event) => {
                  setName(event.target.value)
                  setFormError(null)
                  setReport(null)
                }}
                className="h-9 rounded-md border border-input bg-transparent px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              />
            </label>
          </div>
          {!createManaged &&
            !catalog?.scope &&
            (catalog?.error ? (
              <div role="status" className="flex items-center justify-between gap-2">
                <ErrorDetails summary="无法读取项目工作区" detail={catalog.error} />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={catalog.loading}
                  onClick={catalog.reload}
                >
                  重试
                </Button>
              </div>
            ) : (
              <p role="status" className="text-sm text-muted-foreground">
                正在读取项目工作区…
              </p>
            ))}
          {formError ? (
            <ErrorDetails
              className="text-sm text-destructive"
              summary="版本工作区未就绪 · 查看详情"
              detail={formError}
            />
          ) : null}
          {report ? (
            <div className="flex flex-col gap-1 rounded-md border border-border/50 p-3 text-[12px]">
              <p className="font-medium">版本 {report.version} 创建结果</p>
              {report.steps.map((step) => (
                <p key={step.workflow}>
                  {WORKFLOW_TREE_LABELS[step.workflow]}：
                  {step.state === 'created'
                    ? '已创建'
                    : step.state === 'existing'
                      ? '已就绪'
                      : '创建失败'}
                </p>
              ))}
              {report.problems.map((problem) => (
                <ErrorDetails
                  key={`${problem.workflow}:${problem.code}`}
                  className="text-destructive"
                  summary={`${WORKFLOW_TREE_LABELS[problem.workflow]}未就绪 · 查看详情`}
                  detail={problem.message}
                />
              ))}
              {reportFailed ? (
                <p className="text-muted-foreground">已创建的工作区会保留，可以重试完成创建。</p>
              ) : null}
            </div>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={busy}>
              {reportFailed ? '保留结果并关闭' : '取消'}
            </Button>
            <Button type="submit" size="sm" disabled={busy || (!createManaged && !catalog?.scope)}>
              {busy ? (
                <>
                  <LoaderCircle className="size-3.5 animate-spin" />
                  创建中…
                </>
              ) : reportFailed ? (
                <>
                  <Plus className="size-3.5" />
                  重试
                </>
              ) : (
                <>
                  <Plus className="size-3.5" />
                  创建版本
                </>
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function ManagedNewVersionDialog({
  id,
  repo,
  selection
}: {
  id: string
  repo: Repo
  selection: CreateVersionSelection
}) {
  const { owner, current, data } = useManagedProject(id)
  const confirm = useConfirmationDialog()
  const key = getRepoRowIdentity(repo)
  return (
    <NewVersionDialog
      selectedProject={key}
      projectKey={key}
      projectName={repo.displayName}
      catalog={null}
      selection={selection}
      onCreated={() => {}}
      createManaged={async (version) => {
        if (!owner || !current || !data) {
          throw new Error('未能读取项目或没有编辑权限，请刷新后重试。')
        }
        await openManagedWorkflow({
          confirm,
          owner,
          current,
          data,
          version,
          workflow: 'plan',
          creating: true
        })
      }}
    />
  )
}
