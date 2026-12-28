import { useManagedMetrics } from './managed-metrics'
import { useManagedMaterialUpdate } from './managed-material-feedback'
import { useManagedMilestones } from './managed-milestones'
import { flushManagedMilestones } from './managed-milestone-actions'
import { useManagedProject } from './ManagedProjectContext'
import { openManagedProject, useManagedDestination } from './project-destination'
import { ManagedOverviewActions, OverviewUpdateButton } from './managed-overview-actions'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import React, { useEffect, useMemo, useState, useRef } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import {
  getRepoExecutionHostId,
  parseExecutionHostId
} from '../../../shared/execution-host/execution-host'
import {
  worktreeHostMatchOptions,
  worktreeMatchesHost
} from '@/store/slices/worktrees/listing/worktree-host-ownership'
import { openAddProject, useProjectPage } from './project-page-state'
import { CharterPrNotice } from './charter-pr-notice'
import { useCharterPrStatus } from './use-charter-pr-status'
import { charterSourceKey, loadRepoCharter, useRepoCharterSnapshot } from './charter-snapshot'
import { invalidateWallRepo } from './wall-refresh'
import { ProjectSettingsRail } from './ProjectSettingsRail'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { findRepoForHost } from '@/store/repos/repo-host-identity'
import { updateTrunkCode, notifyTrunkUpdate } from './version-cycle/trunk-update-port'
import {
  nativeWorkspaceScope,
  nativeWorkspaceScopeKey,
  type NativeWorkspaceScope
} from './version-cycle/native-workspace'
import { useVersionMinutes } from './use-version-minutes'
import { OverviewScoreboard, SCOREBOARD_GRANULARITY } from './overview-scoreboard'
import { ProjectCard } from './overview-project-card'
import { useWorkbenchScreenGuide, WorkbenchOverviewHelp } from './WorkbenchScreenGuide'
import { useWorkbenchScreenUsage } from './workbench-screen-usage'
import { ErrorDetails, notifyWorkbenchError } from './error-feedback'
import { useOverviewMetricCollection } from './use-overview-metric-collection'
import { metricFailureToastText } from './metrics/metric-failure-guidance'
import { useOverviewHistory } from './use-overview-history'
import { useMetricsSetup } from './version-cycle/metrics-setup'
import { overviewWorkflowTrees } from './version-cycle/native-cycle-workspace'
import { currentProjectRepo, resolveProjectSource } from './project-source-resolution'
import { useVersionCatalogForRepo } from './use-version-catalog'
import { ProjectMilestones } from './project-milestones'
import {
  compareMaterialVersions,
  compareVersionDisplayOrder
} from '../../../shared/workbench/version-catalog'
import { RefreshCw } from 'lucide-react'
import './workbench-overview.css'

export function OverviewPage(): React.JSX.Element {
  const repos = useAppStore((s) => s.repos)
  const projectPage = useProjectPage()
  const selectedRepo = useAppStore((state) => {
    if (projectPage?.kind === 'project-overview') {
      const options = projectPage.options
      return options ? findRepoForHost(state.repos, options.repoId, options) : null
    }
    const current = currentProjectRepo(state)
    return current && resolveProjectSource(state, current)
  })
  const managed = useManagedProject()
  const milestoneSource = useManagedMilestones()
  const { syncing, updateMaterials } = useManagedMaterialUpdate(
    managed?.owner?.id,
    managed?.id ?? '',
    managed?.current,
    () => managed?.refresh()
  )
  const destination = useManagedDestination()
  // Managed projects can have no local checkout. Never use an unrelated active
  // repository as their source for metrics, charter, history or write actions.
  const activeRepo = managed ? null : selectedRepo
  const editable = managed?.owner && managed.current
  const settingsRepo = managed ? (editable ? managed.owner : undefined) : activeRepo
  const [editCharter, setEditCharter] = useState(false)
  const [open, setOpen] = useState(false)
  const settingsOpen = managed ? Boolean(editable && destination?.view === 'settings') : open
  const setSettingsOpen = (next: boolean) => {
    if (managed) {
      if (!next) {
        setEditCharter(false)
      }
      openManagedProject(managed.id, next ? 'settings' : 'overview')
    } else {
      setOpen(next)
    }
  }
  const activeRepoId = activeRepo?.id ?? null
  const hostId = activeRepo ? getRepoExecutionHostId(activeRepo) : null
  const registeredWorktrees = useAppStore((s) =>
    activeRepoId ? selectWorktreesByRepo(s)[activeRepoId] : undefined
  )
  const repoWorktrees = useMemo(() => {
    if (!activeRepoId || !hostId) {
      return []
    }
    const options = worktreeHostMatchOptions({ repos }, activeRepoId, hostId)
    return registeredWorktrees?.filter((tree) => worktreeMatchesHost(tree, hostId, options)) ?? []
  }, [activeRepoId, hostId, registeredWorktrees, repos])
  const [settingsDirty, setSettingsDirty] = useState(false)
  const [settingsBusy, setSettingsBusy] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const discardSettings = useRef<(() => void) | null>(null)

  /** Metrics/history read from the project's main worktree: the configuration baseline tree. */
  const baseScope = useMemo<NativeWorkspaceScope | null>(() => {
    if (!activeRepoId || !repoWorktrees?.length) {
      return null
    }
    const home = repoWorktrees.find((item) => item.isMainWorktree) ?? repoWorktrees[0]
    try {
      return nativeWorkspaceScope(home)
    } catch {
      return null
    }
  }, [activeRepoId, repoWorktrees])
  const baseWorktree = useMemo(() => {
    if (!baseScope || !repoWorktrees?.length) {
      return null
    }
    return repoWorktrees.find((item) => item.isMainWorktree) ?? repoWorktrees[0] ?? null
  }, [baseScope, repoWorktrees])
  const baseWorktreeId = baseWorktree?.id ?? null
  const milestoneScope = useMemo(
    () => (baseScope && baseWorktreeId ? { ...baseScope, worktreeId: baseWorktreeId } : null),
    [baseScope, baseWorktreeId]
  )

  const charterKey =
    managed?.data.project.associationKey ?? (activeRepo ? charterSourceKey(activeRepo) : 'none')
  const charterRead = useRepoCharterSnapshot(activeRepo ?? undefined)
  const charter = managed?.data.charter ?? charterRead?.charter ?? null
  const latest = managed?.data.plans[0]
  const versionCatalog = useVersionCatalogForRepo(activeRepoId, hostId)
  const charterVersion = versionCatalog.planOrderPending
    ? null
    : (versionCatalog.catalog?.entries.toSorted(compareVersionDisplayOrder)[0]?.version ?? null)
  const identity = baseScope ? nativeWorkspaceScopeKey(baseScope) : (activeRepoId ?? charterKey)
  const fixedTrees = overviewWorkflowTrees(baseScope, versionCatalog.worktrees, charterVersion)
  // 「更新代码」后 history/metrics 快照由按钮 handler 各自的 force reload 就地刷新，
  // 不换键、不清空显示。
  const [updatingTrunk, setUpdatingTrunk] = useState(false)
  const dataIdentity = JSON.stringify([
    identity,
    activeRepo?.path,
    activeRepo?.connectionId,
    activeRepo?.worktreeBaseRef,
    activeRepo?.upstream,
    activeRepo?.gitRemoteIdentity,
    baseWorktree?.path
  ])
  const projectMetrics = useManagedMetrics(managed)
  const metricScope = projectMetrics.home?.baseScope ?? baseScope
  const metricTree = projectMetrics.home?.baseWorktreeId ?? baseWorktreeId
  const metrics = useOverviewMetricCollection({
    baseScope: metricScope,
    baseWorktreeId: metricTree,
    identity: managed ? JSON.stringify([managed.id, managed.data.revision]) : dataIdentity,
    granularity: SCOREBOARD_GRANULARITY
  })
  const { catalog, zoneReadings, busy, refreshing, refreshReadings, reloadCatalog, failures } =
    metrics
  // #838: a user-triggered refresh that ends with collection failures pops a
  // lightweight toast card (reason + next step); the scoreboard keeps the full card.
  const failureToast = refreshing || failures.length === 0 ? '' : metricFailureToastText(failures)
  const wasRefreshing = useRef(false)
  useEffect(() => {
    if (wasRefreshing.current && !refreshing && failureToast) {
      toast.error('指标采集失败', { description: failureToast })
    }
    wasRefreshing.current = refreshing
  }, [refreshing, failureToast])
  const historyState = useOverviewHistory({
    baseScope,
    baseWorktreeId,
    planWorktreeId: fixedTrees.plan,
    acceptanceWorktreeId: fixedTrees.acceptance,
    identity: dataIdentity
  })
  const { history, currentVersion } = historyState
  const versionProblem = [historyState.problem, fixedTrees.error].filter(Boolean).join('\n')

  // 主检出没有名片才查 PR 状态:待合入 / 已合入未更新 / 没查成(spec 规则 2)。
  const { charterStatus, refreshCharterStatus } = useCharterPrStatus(
    charterRead && !charterRead.error ? (activeRepo ?? undefined) : undefined,
    Boolean(charter),
    charterKey
  )

  // 「更新代码」点击处理；updatingTrunk 状态声明在 dataIdentity 之前。
  const updateTrunk = async () => {
    if (!activeRepo || updatingTrunk) {
      return
    }
    setUpdatingTrunk(true)
    try {
      const host = parseExecutionHostId(baseScope?.hostId ?? '')
      if (host?.kind === 'ssh') {
        // SSH 项目的主检出走原生远端快进链（与项目墙名片更新同一条）。
        await window.api.git.fastForward({
          worktreePath: activeRepo.path,
          ...(activeRepo.connectionId ? { connectionId: activeRepo.connectionId } : {})
        })
        toast.message('主检出已拉到最新')
      } else if (baseScope && baseWorktreeId) {
        const result = await updateTrunkCode(
          { repoId: baseScope.repoId, worktreeId: baseWorktreeId, hostId: baseScope.hostId },
          baseScope.runtimeOwnerEnvironmentId
        )
        notifyTrunkUpdate(result)
      }
    } catch (reason) {
      notifyWorkbenchError('代码未更新', reason, '可在项目会话中处理后重试。')
    } finally {
      setUpdatingTrunk(false)
      // 无论快进成败都重读：快照就地强制重读（旧值保持显示、错误系列保留上次数据
      // 回退），名片文件与 PR 状态一并刷新。
      historyState.reload()
      reloadCatalog()
      refreshCharterStatus()
      invalidateWallRepo(activeRepo)
      if (activeRepo.kind !== 'folder') {
        void loadRepoCharter(activeRepo, true)
      }
    }
  }

  const versions = useMemo(() => {
    const found = new Set<string>()
    for (const record of history?.records ?? []) {
      found.add(record.version)
    }
    for (const problem of history?.problems ?? []) {
      found.add(problem.version)
    }
    if (currentVersion) {
      found.add(currentVersion)
    }
    return [...found].sort((a, b) => compareMaterialVersions(b, a))
  }, [history, currentVersion])
  const version = currentVersion ?? versions[0] ?? null
  const minutes = useVersionMinutes(
    {
      baseScope,
      baseWorktreeId,
      planWorktreeId: historyState.planWorktreeId,
      acceptanceWorktreeId: historyState.acceptanceWorktreeId,
      history,
      currentVersion,
      version
    },
    historyState.retry
  )

  const metricsSetup = useMetricsSetup({ baseScope, worktreeId: baseWorktreeId })
  const scoreboardHeader = useRef<HTMLElement>(null)
  const [visibleScoreboard, setVisibleScoreboard] = useState<string | null>(null)
  const scoreboardAvailable = Boolean(milestoneScope && activeRepo?.kind !== 'folder')
  const scoreboardGuideReady = scoreboardAvailable && !busy && !refreshing && !settingsOpen

  useWorkbenchScreenGuide('workbench-overview', Boolean((activeRepo || managed) && !settingsOpen))
  useWorkbenchScreenGuide(
    'workbench-scoreboard',
    scoreboardAvailable && !settingsOpen && !refreshing,
    visibleScoreboard === dataIdentity && scoreboardGuideReady
  )
  // Why: counting waits only on the screen being the user's surface; guide readiness
  // mixes in transient data states that must not gate usage counting.
  useWorkbenchScreenUsage('workbench-overview', Boolean(activeRepo || managed))
  useWorkbenchScreenUsage('workbench-scoreboard', scoreboardAvailable && visibleScoreboard !== null)
  useEffect(() => {
    const header = scoreboardHeader.current
    if (!scoreboardAvailable || !header) {
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.at(-1)?.intersectionRatio === 1
        setVisibleScoreboard(visible ? dataIdentity : null)
        if (!visible) {
          useAppStore.getState().cancelContextualTour('workbench-scoreboard')
        }
      },
      { threshold: 1 }
    )
    observer.observe(header)
    return () => observer.disconnect()
  }, [dataIdentity, scoreboardAvailable])

  if (!activeRepo && !managed) {
    return (
      <TooltipProvider>
        <div className="wb-ov">
          <header className="page-head">
            <h1>总览</h1>
            <WorkbenchOverviewHelp milestones={false} />
          </header>
          <div className="content">
            <section className="card" style={{ padding: 24, textAlign: 'center' }}>
              <p style={{ margin: '0 0 12px', fontSize: 14 }}>
                {repos.length ? '尚未选择项目。' : '还没有添加项目。'}
              </p>
              <p style={{ margin: '0 0 16px', fontSize: 12.5, opacity: 0.65 }}>
                {repos.length
                  ? '从项目墙或侧栏选择项目后，可在这里查看项目总览。'
                  : '添加项目后，可在这里查看项目总览。'}
              </p>
              <button
                type="button"
                className="wb-btn wb-btn-primary"
                data-contextual-tour-target="workbench-overview-add"
                onClick={() => openAddProject()}
              >
                + 添加项目
              </button>
            </section>
          </div>
        </div>
      </TooltipProvider>
    )
  }
  const projectName =
    charter?.name?.trim() ||
    managed?.data.project.name ||
    activeRepo?.displayName ||
    activeRepo?.id ||
    ''

  return (
    <TooltipProvider>
      <div className="wb-overview-with-settings" inert={syncing} aria-busy={syncing || undefined}>
        <div className="wb-ov">
          <header className="page-head">
            <h1>总览</h1>
            <div className="flex items-center gap-2">
              {managed ? (
                <>
                  <ManagedOverviewActions project={managed} />
                  <OverviewUpdateButton
                    managed
                    busy={syncing}
                    disabled={settingsBusy || settingsDirty}
                    onUpdate={() => updateMaterials(() => flushManagedMilestones(milestoneSource))}
                  />
                </>
              ) : (
                <OverviewUpdateButton
                  busy={updatingTrunk}
                  disabled={!baseScope || !baseWorktreeId}
                  onUpdate={updateTrunk}
                />
              )}
              <WorkbenchOverviewHelp
                milestones={scoreboardAvailable || Boolean(editable)}
                scoreboard={scoreboardAvailable}
              />
            </div>
          </header>

          <div className="content">
            <ProjectCard
              onEdit={
                managed
                  ? managed.owner
                    ? () => {
                        setEditCharter(true)
                        managed.edit('charter')
                      }
                    : undefined
                  : settingsRepo && settingsRepo.kind !== 'folder'
                    ? () => setSettingsOpen(true)
                    : undefined
              }
              projectName={projectName}
              charter={charter}
              version={latest?.version ?? charterVersion}
              notice={
                !managed && !charter ? (
                  <CharterPrNotice
                    status={charterStatus}
                    variant="overview"
                    updating={updatingTrunk}
                    onUpdateMain={
                      baseScope && baseWorktreeId ? () => void updateTrunk() : undefined
                    }
                  />
                ) : undefined
              }
            />

            {!managed && versionProblem && (
              <ErrorDetails
                className="wb-muted"
                summary="版本材料读取失败，可更新代码后重试 · 查看详情"
                detail={versionProblem}
              />
            )}
            <ProjectMilestones
              source={milestoneSource}
              scope={milestoneScope}
              refreshToken={historyState.retry}
            />

            <OverviewScoreboard
              catalog={catalog}
              readings={zoneReadings}
              pendingReadings={metrics.pendingReadings}
              problems={metrics.problems}
              failures={failures}
              busy={busy}
              onRefresh={() => void refreshReadings()}
              anchor={metrics.anchor}
              identity={identity}
              plan={latest ?? minutes?.planDocument ?? null}
              version={latest?.version ?? version}
              managed={Boolean(managed)}
              setupBusy={
                managed ? !editable || projectMetrics.busy : metricsSetup.busy || !baseScope
              }
              onSetup={managed ? projectMetrics.setup : () => void metricsSetup.prepareMetrics()}
              onSubmit={
                editable && (catalog?.draft || catalog?.definitions.length)
                  ? projectMetrics.submit
                  : undefined
              }
              worktreeId={metricTree}
              baseScope={metricScope}
              guideHeaderRef={scoreboardAvailable ? scoreboardHeader : undefined}
              guideReady={scoreboardGuideReady}
            />
          </div>
          {refreshing && (
            <div className="wb-ov-refresh-block" role="status" aria-live="polite">
              <div className="wb-ov-refresh-card">
                <RefreshCw size={16} className="wb-ov-refresh-spin" />
                <span>正在重新采集指标读数…</span>
              </div>
            </div>
          )}
        </div>
        {settingsOpen && settingsRepo && (managed || settingsRepo.kind !== 'folder') && (
          <ProjectSettingsRail
            key={charterKey}
            repo={settingsRepo}
            displayName={projectName}
            startEditing={!managed || editCharter}
            onClose={() => {
              if (!settingsBusy) {
                if (settingsDirty) {
                  setConfirmClose(true)
                } else {
                  setSettingsOpen(false)
                }
              }
            }}
            onDirtyChange={setSettingsDirty}
            onBusyChange={setSettingsBusy}
            discardRef={discardSettings}
            onChanged={refreshCharterStatus}
          />
        )}
        <Dialog open={confirmClose} onOpenChange={setConfirmClose}>
          <DialogContent>
            <DialogTitle>还有未提交的修改</DialogTitle>
            <DialogDescription>关闭设置会丢弃这些修改。</DialogDescription>
            <Button variant="ghost" onClick={() => setConfirmClose(false)}>
              继续编辑
            </Button>
            <Button
              onClick={() => {
                discardSettings.current?.()
                setConfirmClose(false)
                setSettingsOpen(false)
              }}
            >
              丢弃并关闭
            </Button>
          </DialogContent>
        </Dialog>
      </div>
    </TooltipProvider>
  )
}
