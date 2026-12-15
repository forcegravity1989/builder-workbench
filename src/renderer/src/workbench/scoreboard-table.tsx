import { ChevronRight } from 'lucide-react'
import { AnnotationMarkers } from './annotations/annotation-markers'
import { annotationAttributes, type AnnotationRef } from './annotations/types'
import type { MetricDefinition } from '../../../shared/workbench/metrics'
import type { ScoreboardScene } from './overview-scoreboard-model'
import {
  metricNote,
  shortWeekLabel,
  TrendChart,
  verdictOf,
  type MeasureView
} from './scoreboard-measure'
import { summarizeTrend } from './scoreboard-trend'

export type ScorecardSceneRow = {
  scene: ScoreboardScene
  verdict: 'met' | 'unmet' | 'unknown' | null
  lagging: MeasureView | null
  leading: MeasureView | null
}

function ScorecardMetricRow({
  sceneName,
  measureRole,
  def,
  target,
  view,
  labels,
  noteNumbers,
  onOpenNotes
}: {
  sceneName: string
  measureRole: '结果' | '引领'
  def: MetricDefinition
  target: string | undefined
  view: MeasureView
  labels: string[]
  noteNumbers: number[]
  onOpenNotes(): void
}) {
  const verdict = target ? verdictOf(def, target, view) : null
  const tone = view.unknown ? 'unknown' : verdict
  const summary = summarizeTrend(view.values, labels, def.unit, def.def, target)
  const note: AnnotationRef = metricNote(sceneName, def.name)

  return (
    <div className="wb-sc-row" role="row" {...annotationAttributes(note)}>
      <div className="wb-sc-cell wb-sc-cell-metric" role="cell">
        <div className="wb-sc-metric-name" title={def.def}>
          <span>{def.name}</span>
          <AnnotationMarkers numbers={noteNumbers} label={note.label} onOpenPanel={onOpenNotes} />
        </div>
        {view.subText && <div className="wb-sc-metric-sub">{view.subText}</div>}
        {view.unknown && view.unknownHint && (
          <div className="wb-sc-metric-sub wb-sb-sub-unknown">{view.unknownHint}</div>
        )}
      </div>

      <div className="wb-sc-cell wb-sc-cell-role" role="cell">
        <span className={`wb-sb-role-pill ${measureRole === '结果' ? 'is-lagging' : 'is-leading'}`}>
          {measureRole}
        </span>
      </div>

      <div className="wb-sc-cell wb-sc-cell-value" role="cell">
        <span className={tone ? `wb-sc-num wb-sb-num-${tone}` : 'wb-sc-num'}>{view.valueText}</span>
        {target && <span className="wb-sc-target">{target}</span>}
      </div>

      <div className="wb-sc-cell wb-sc-cell-delta" role="cell">
        {!view.unknown && summary.wowText ? (
          <span className={`wb-sb-delta wb-sb-delta-${summary.wowTone}`}>{summary.wowText}</span>
        ) : (
          <span className="wb-sc-dash">—</span>
        )}
        {!view.unknown && summary.baselineText && (
          <span className="wb-sc-baseline">{summary.baselineText}</span>
        )}
      </div>

      <div className="wb-sc-cell wb-sc-cell-trend" role="cell">
        <TrendChart
          name={def.name}
          unit={def.unit}
          labels={labels}
          values={view.values}
          pointSubs={view.pointSubs ?? []}
          pointDetails={view.pointDetails ?? []}
          variant="compact"
          tone={tone ?? 'default'}
        />
      </div>
    </div>
  )
}

export function ScorecardTable({
  rows,
  labels,
  numbersFor,
  onOpenNotes,
  onSelectFeature
}: {
  rows: ScorecardSceneRow[]
  labels: string[]
  numbersFor(goalId: string): number[]
  onOpenNotes(): void
  onSelectFeature(name: string): void
}) {
  const lastLabel = labels.at(-1)
  const rangeLabel =
    labels.length >= 2 && lastLabel
      ? `${shortWeekLabel(labels[0])}–${shortWeekLabel(lastLabel)}`
      : labels[0]
        ? shortWeekLabel(labels[0])
        : ''

  return (
    <div className="wb-sc-table" role="table" aria-label="关键特性计分表">
      <div className="wb-sc-head" role="row">
        <div className="wb-sc-cell wb-sc-cell-metric" role="columnheader">
          特性 / 指标
        </div>
        <div className="wb-sc-cell wb-sc-cell-role" role="columnheader">
          角色
        </div>
        <div className="wb-sc-cell wb-sc-cell-value" role="columnheader">
          当前读数
        </div>
        <div className="wb-sc-cell wb-sc-cell-delta" role="columnheader">
          较上期 / 起点
        </div>
        <div className="wb-sc-cell wb-sc-cell-trend" role="columnheader">
          近 {labels.length} 周趋势{rangeLabel ? `（${rangeLabel}）` : ''}
        </div>
      </div>

      {rows.map(({ scene, verdict, lagging, leading }) => {
        const items: { role: '结果' | '引领'; def: MetricDefinition; view: MeasureView }[] = []
        if (scene.lagging && lagging) {
          items.push({ role: '结果', def: scene.lagging, view: lagging })
        }
        if (scene.leading && leading) {
          items.push({
            role: scene.leading.role === 'lagging' ? '结果' : '引领',
            def: scene.leading,
            view: leading
          })
        }
        return (
          <div key={scene.name} className="wb-sc-group" role="rowgroup">
            <div className="wb-sc-group-head">
              <button
                type="button"
                className="wb-sc-group-btn"
                onClick={() => onSelectFeature(scene.name)}
                title={`进入「${scene.name}」详细趋势视图`}
              >
                {scene.focus && (
                  <i className={`wb-sb-dot wb-sb-dot-${verdict ?? 'unknown'}`} aria-hidden="true" />
                )}
                <span className="wb-sc-group-name">{scene.name}</span>
                {scene.value && <span className="wb-sc-group-value">{scene.value}</span>}
                <span className="wb-sc-group-link">
                  详情 <ChevronRight size={12} aria-hidden="true" />
                </span>
              </button>
            </div>
            {items.map((item) => (
              <ScorecardMetricRow
                key={item.def.ref.definitionHash}
                sceneName={scene.name}
                measureRole={item.role}
                def={item.def}
                target={scene.targets[item.def.name]}
                view={item.view}
                labels={labels}
                noteNumbers={numbersFor(`${scene.name}/${item.def.name}`)}
                onOpenNotes={onOpenNotes}
              />
            ))}
          </div>
        )
      })}
    </div>
  )
}
