import { MessageSquarePlus } from 'lucide-react'
import { useMemo, useState, type MouseEvent, type Ref } from 'react'
import { AnnotationPanel } from './annotations/AnnotationPanel'
import { AnnotationPopover } from './annotations/AnnotationPopover'
import {
  boardAnnotationsSendPrompt,
  formatBoardAnnotationsAsMarkdown
} from './annotations/annotation-markdown'
import { annotationRefFromElement } from './annotations/types'
import { useBoardAnnotations } from './annotations/use-board-annotations'
import { BoardActionButton } from './board-ui'
import { notifyWorkbenchError } from './error-feedback'
import { MetricProblemsPanel } from './metric-problems-panel'
import { MetricCollectionFailureCard } from './metrics/MetricCollectionFailureCard'
import type { MetricCollectionFailure } from './metrics/metric-failure-guidance'
import { OverviewRefresh } from './overview-controls'
import { useOverviewViewState } from './overview-view-state'
import type {
  MetricCatalog,
  MetricDefinition,
  MetricReading
} from '../../../shared/workbench/metrics'
import type { PlanningMaterial } from '../../../shared/workbench/version-planning-material'
import { buildScoreboardScenes, type ScoreboardScene } from './overview-scoreboard-model'
import { zoneBucketLabels, zoneChartRange } from './overview-zone-series'
import {
  Measure,
  measureView,
  metricNote,
  scoreboardVerdict,
  shortWeekLabel
} from './scoreboard-measure'
import { ScorecardTable, type ScorecardMatrixRow } from './scoreboard-table'
import { scorecardCellTone } from './scoreboard-trend'
import type { NativeWorkspaceScope } from './version-cycle/native-workspace'
import { sendScoreboardNotes } from './send-scoreboard-notes'

/** 记分牌走势固定为周窗口。 */
export const SCOREBOARD_GRANULARITY = 'week' as const

/** 多特性时默认展示全景计分表页签，便于一屏对比所有特性的结果与引领趋势。 */
export const SCOREBOARD_ALL_TAB = '__scorecard__' as const

/** Stable empty default so the array literal isn't re-created on every render. */
const EMPTY_FAILURES: readonly MetricCollectionFailure[] = []

export function OverviewScoreboard({
  managed = false,
  catalog,
  readings,
  problems,
  failures = EMPTY_FAILURES,
  busy,
  pendingReadings,
  onRefresh,
  anchor,
  identity,
  plan,
  version,
  setupBusy,
  onSetup,
  worktreeId,
  baseScope,
  guideHeaderRef,
  guideReady = false
}: {
  managed?: boolean
  catalog: MetricCatalog | null
  readings: Record<string, MetricReading | null>
  problems: string[]
  failures?: readonly MetricCollectionFailure[]
  busy: boolean
  pendingReadings: ReadonlySet<string> | null
  onRefresh(): void
  anchor?: string
  identity: string
  plan: PlanningMaterial | null
  version: string | null
  setupBusy: boolean
  onSetup(): void
  worktreeId: string | null
  baseScope: NativeWorkspaceScope | null
  guideHeaderRef?: Ref<HTMLElement>
  guideReady?: boolean
}) {
  const notes = useBoardAnnotations(`scoreboard:${identity}:${version ?? ''}`)
  const [noteNotice, setNoteNotice] = useState<string | null>(null)
  const scenes = useMemo(() => buildScoreboardScenes(catalog, plan), [catalog, plan])
  const [view, setView] = useOverviewViewState(identity)
  const hasScorecardOverview = scenes.length > 1
  const selectedFeature = view.feature
  const showScorecardOverview =
    hasScorecardOverview &&
    (!selectedFeature ||
      selectedFeature === SCOREBOARD_ALL_TAB ||
      !scenes.some((scene) => scene.name === selectedFeature))
  const active = showScorecardOverview
    ? null
    : (scenes.find((scene) => scene.name === selectedFeature) ?? scenes[0] ?? null)
  const timezone = catalog?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const range = zoneChartRange(SCOREBOARD_GRANULARITY, timezone, anchor)
  const labels = zoneBucketLabels(range)
  const lastLabel = labels.at(-1)
  const spanLabel =
    labels.length >= 2 && lastLabel
      ? `${labels[0]} → ${shortWeekLabel(lastLabel)} · 全部现算，读不到就是灰`
      : null
  const viewFor = (def: MetricDefinition) =>
    measureView(
      def,
      readings,
      labels,
      range,
      timezone,
      pendingReadings?.has(def.ref.definitionHash) ?? busy
    )
  const resolveTarget = (scene: ScoreboardScene, def: MetricDefinition): string | undefined =>
    scene.targets[def.name]?.trim() || def.target.trim() || undefined
  const views = (scene: ScoreboardScene) => ({
    lagging: scene.lagging ? viewFor(scene.lagging) : null,
    leading: scene.leading ? viewFor(scene.leading) : null
  })
  const tabVerdict = (scene: ScoreboardScene): 'met' | 'unmet' | 'unknown' | null => {
    const focus = scene.focus
    const def = [scene.lagging, scene.leading, ...scene.others].find(
      (item) => item?.name === focus?.metric
    )
    if (!focus || !def) {
      return null
    }
    const measured = viewFor(def)
    return scoreboardVerdict(def, focus.target, measured)
  }
  const focused = scenes.filter((scene) => scene.focus)
  const daily = scenes.filter((scene) => !scene.focus)
  const activeViews = active ? views(active) : null
  const scorecardRows: ScorecardMatrixRow[] = showScorecardOverview
    ? scenes.flatMap((scene) => {
        const allDefs = [scene.lagging, scene.leading, ...scene.others].filter(
          (item): item is MetricDefinition => Boolean(item)
        )
        const laggings = allDefs.filter((def) => def.role === 'lagging')
        const leadings = allDefs.filter((def) => def.role !== 'lagging')
        const usedLeadings = new Set<string>()
        const rows: ScorecardMatrixRow[] = []

        laggings.forEach((lag, lagIndex) => {
          const children = leadings.filter((lead) => {
            if (usedLeadings.has(lead.ref.definitionHash)) {
              return false
            }
            if (lead.leads === lag.name) {
              return true
            }
            return lagIndex === 0 && !lead.leads
          })
          children.forEach((child) => usedLeadings.add(child.ref.definitionHash))
          rows.push({
            sceneName: scene.name,
            def: lag,
            roleLabel: '滞后',
            isChild: false,
            hasChildren: children.length > 0,
            hasNextSibling: false,
            target: resolveTarget(scene, lag),
            view: viewFor(lag)
          })
          children.forEach((child, childIndex) => {
            rows.push({
              sceneName: scene.name,
              def: child,
              roleLabel: '引领',
              isChild: true,
              hasChildren: false,
              hasNextSibling: childIndex < children.length - 1,
              target: resolveTarget(scene, child),
              view: viewFor(child)
            })
          })
        })

        const orphanLeadings = leadings.filter((lead) => !usedLeadings.has(lead.ref.definitionHash))
        orphanLeadings.forEach((lead) => {
          rows.push({
            sceneName: scene.name,
            def: lead,
            roleLabel: '引领',
            isChild: false,
            hasChildren: false,
            hasNextSibling: false,
            target: resolveTarget(scene, lead),
            view: viewFor(lead)
          })
        })
        return rows
      })
    : []
  const redCount = scorecardRows.filter(
    (row) => scorecardCellTone(row.view.values.at(-1) ?? null, row.target, row.def.unit) === 'alert'
  ).length

  const onNotesClick = (event: MouseEvent) => {
    if (!notes.annotating) {
      return
    }
    const target = event.target as Element | null
    if (target?.closest('.g3-annot-marker')) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const element = target?.closest('[data-annotate-kind]')
    const ref = element ? annotationRefFromElement(element) : null
    if (element && ref) {
      notes.openPopover(ref, element.getBoundingClientRect())
    } else {
      notes.closePopover()
    }
  }
  const popover = notes.popover

  const tab = (scene: ScoreboardScene) => {
    const verdict = tabVerdict(scene)
    return (
      <button
        key={scene.name}
        type="button"
        className="tab wb-sb-tab"
        role="tab"
        aria-selected={scene.name === active?.name}
        onClick={() => setView({ feature: scene.name })}
      >
        {scene.focus && (
          <i className={`wb-sb-dot wb-sb-dot-${verdict ?? 'unknown'}`} aria-hidden="true" />
        )}
        {scene.name}
      </button>
    )
  }

  return (
    <section
      className={`card wb-ov-section${notes.annotating ? ' annotating' : ''}`}
      id="scoreboard"
      aria-label="记分牌"
    >
      <header
        className="wb-ov-section-head"
        ref={guideHeaderRef}
        data-workbench-scoreboard-guide={guideHeaderRef ? '' : undefined}
      >
        <h2 data-contextual-tour-target={guideReady ? 'workbench-scoreboard-title' : undefined}>
          记分牌
        </h2>
        {spanLabel && <span className="wb-sb-span">{spanLabel}</span>}
        {catalog?.draft && <span className="wb-sb-draft">草稿</span>}
        {!managed && (
          <div className="wb-ov-tools">
            {redCount > 0 && <span className="wb-sb-red-pill">本周 {redCount} 条见红</span>}
            <BoardActionButton
              className={`wb-sb-annot-entry${notes.annotating ? ' wb-sb-annot-on' : ''}`}
              aria-pressed={notes.annotating}
              onClick={notes.toggleMode}
            >
              <MessageSquarePlus size={14} aria-hidden="true" /> 批注
              {notes.annotations.length > 0 && (
                <span className="wb-sb-annot-count">{notes.annotations.length}</span>
              )}
            </BoardActionButton>
            <button
              type="button"
              className="wb-btn wb-btn-secondary wb-btn-sm"
              disabled={setupBusy}
              onClick={onSetup}
              data-contextual-tour-target={guideReady ? 'workbench-scoreboard-setup' : undefined}
            >
              <MessageSquarePlus size={14} aria-hidden="true" /> 配置指标
            </button>
            <OverviewRefresh
              label="刷新"
              busy={busy}
              onClick={onRefresh}
              tourTarget={guideReady ? 'workbench-scoreboard-refresh' : undefined}
            />
          </div>
        )}
      </header>
      <MetricCollectionFailureCard
        failures={failures}
        className="wb-metric-failure-card wb-sb-failure-card"
      />
      <MetricProblemsPanel
        className="wb-sb-annot-notice"
        summary={
          catalog?.problems.some((problem) => problem.code === 'history-required')
            ? '采集脚本需要更新 · 查看详情'
            : '部分指标读取或采集失败 · 查看详情'
        }
        problems={problems}
      />
      {noteNotice && (
        <p className="wb-sb-annot-notice" role="status">
          {noteNotice}
        </p>
      )}
      {scenes.length === 0 ? (
        catalog ? null : (
          <p className="wb-sb-empty wb-muted">
            {managed ? '暂无项目级指标读数' : '指标目录未就绪'}
          </p>
        )
      ) : (
        <>
          <nav className="wb-sb-tabs" role="tablist" aria-label="场景">
            {hasScorecardOverview && (
              <div className="wb-sb-cluster">
                <button
                  type="button"
                  className="tab wb-sb-tab"
                  role="tab"
                  aria-selected={showScorecardOverview}
                  onClick={() => setView({ feature: SCOREBOARD_ALL_TAB })}
                >
                  计分表
                </button>
              </div>
            )}
            {focused.length > 0 && <div className="wb-sb-cluster">{focused.map(tab)}</div>}
            {daily.length > 0 && <div className="wb-sb-cluster">{daily.map(tab)}</div>}
          </nav>
          {showScorecardOverview ? (
            <div className="wb-sb-body wb-sb-body-scorecard" onClickCapture={onNotesClick}>
              <ScorecardTable
                rows={scorecardRows}
                labels={labels}
                numbersFor={(goalId) => notes.numbersFor({ kinds: ['metrics'], goalId })}
                onOpenNotes={notes.openPanel}
                onSelectFeature={(name) => setView({ feature: name })}
              />
            </div>
          ) : (
            active &&
            activeViews && (
              <div className="wb-sb-body" onClickCapture={onNotesClick}>
                <div className="wb-sb-duo">
                  <Measure
                    measureRole="结果"
                    def={active.lagging}
                    target={active.lagging ? resolveTarget(active, active.lagging) : undefined}
                    view={activeViews.lagging}
                    labels={labels}
                    note={active.lagging ? metricNote(active.name, active.lagging.name) : null}
                    noteNumbers={
                      active.lagging
                        ? notes.numbersFor({
                            kinds: ['metrics'],
                            goalId: metricNote(active.name, active.lagging.name).goalId
                          })
                        : []
                    }
                    onOpenNotes={notes.openPanel}
                  />
                  <Measure
                    measureRole={active.leading?.role === 'lagging' ? '结果' : '引领'}
                    def={active.leading}
                    target={active.leading ? resolveTarget(active, active.leading) : undefined}
                    view={activeViews.leading}
                    labels={labels}
                    note={active.leading ? metricNote(active.name, active.leading.name) : null}
                    noteNumbers={
                      active.leading
                        ? notes.numbersFor({
                            kinds: ['metrics'],
                            goalId: metricNote(active.name, active.leading.name).goalId
                          })
                        : []
                    }
                    onOpenNotes={notes.openPanel}
                  />
                </div>
              </div>
            )
          )}
        </>
      )}
      {notes.panelOpen && (
        <AnnotationPanel
          annotations={notes.numbered}
          annotating={notes.annotating}
          worktreeId={worktreeId}
          assistant="指标配置"
          onClose={notes.closePanel}
          onUpdate={notes.update}
          onRemove={notes.remove}
          onBoardLevel={(rect) => notes.openPopover({ kind: 'board', label: '记分牌' }, rect)}
          onCopy={async () => {
            await window.api.ui.writeClipboardText(
              formatBoardAnnotationsAsMarkdown(notes.annotations)
            )
          }}
          onCopyError={(error) => notifyWorkbenchError('复制批注失败', error, '可重新复制。')}
          onSendDirect={async () => {
            const result = await sendScoreboardNotes(
              baseScope,
              boardAnnotationsSendPrompt(notes.annotations)
            )
            if (!result.ok) {
              setNoteNotice(result.message)
              return false
            }
            return true
          }}
          onSent={() => {
            const count = notes.annotations.length
            notes.clearAll()
            setNoteNotice(`批注已发送 · 已递交的 ${count} 条已从记分牌清空，可继续批注。`)
          }}
        />
      )}
      {popover && (
        <AnnotationPopover
          key={popover.id}
          target={popover}
          onSave={(text) => {
            notes.add(popover.ref, text)
            notes.closePopover()
          }}
          onCancel={notes.closePopover}
        />
      )}
    </section>
  )
}
