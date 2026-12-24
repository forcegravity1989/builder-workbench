import { useId } from 'react'
import { AnnotationMarkers } from './annotations/annotation-markers'
import { annotationAttributes, type AnnotationRef } from './annotations/types'
import type { MetricDefinition, MetricReading } from '../../../shared/workbench/metrics'
import { targetVerdict, type TargetVerdict } from './overview-scoreboard-model'
import { zonePointState, type zoneChartRange } from './overview-zone-series'
import { computeTrendGeometry, summarizeTrend, visibleTickIndices } from './scoreboard-trend'

export type MeasureView = {
  valueText: string
  subText?: string | null
  unknown: boolean
  unknownHint?: string | null
  values: (number | null)[]
  pointSubs?: (string | null)[]
  pointDetails?: (string | null)[]
  latestNumber: number | null
}

function unknownHintOf(message: string): string | null {
  if (/尚无仓内快照|snapshot-missing/.test(message)) {
    return '仓内快照尚未生成，等待定时任务或后台同步'
  }
  if (/BW_SHARE_OPERATIONS_PASSWORD|运营看板|401|403|未授权|未配置口令/.test(message)) {
    return '待配置运营看板认证（BW_SHARE_OPERATIONS_PASSWORD）'
  }
  if (/内网|网络不通|无法连接|超时|离线/.test(message)) {
    return '数据源当前离线或不可达'
  }
  if (/没有.*样本|没有返回.*数据|暂无.*样本|暂无可用样本/.test(message)) {
    return '当前窗口暂无样本'
  }
  return null
}

export function measureView(
  def: MetricDefinition,
  readings: Record<string, MetricReading | null>,
  labels: string[],
  range: ReturnType<typeof zoneChartRange>,
  timezone: string,
  busy: boolean
): MeasureView {
  const state = zonePointState(readings[def.ref.definitionHash] ?? null, labels, range, timezone)
  if (state.kind === 'ready' && state.latest) {
    const { value, sub } = state.latest
    return {
      valueText: typeof value === 'number' ? `${value}${def.unit}` : value,
      subText: sub ?? null,
      unknown: false,
      unknownHint: null,
      values: state.values,
      pointSubs: state.pointSubs,
      pointDetails: state.pointDetails,
      latestNumber: typeof value === 'number' ? value : null
    }
  }
  const empty = labels.map(() => null)
  return {
    valueText: busy && state.kind !== 'ready' ? '读取中' : '未知',
    subText: null,
    unknown: true,
    unknownHint: state.kind === 'unknown' ? unknownHintOf(state.message) : null,
    values: state.kind === 'ready' ? state.values : empty,
    pointSubs: state.kind === 'ready' ? state.pointSubs : empty,
    pointDetails: state.kind === 'ready' ? state.pointDetails : empty,
    latestNumber: null
  }
}

export function verdictOf(def: MetricDefinition, target: string, view: MeasureView): TargetVerdict {
  return view.latestNumber === null ? null : targetVerdict(target, view.latestNumber, def.unit)
}

export function scoreboardVerdict(
  def: MetricDefinition,
  target: string,
  view: MeasureView
): 'met' | 'unmet' | 'unknown' {
  return verdictOf(def, target, view) ?? 'unknown'
}

export function shortWeekLabel(label: string): string {
  return label.replace(/^\d{4}-/, '')
}

function formatBarTooltip(
  label: string,
  value: number | null,
  unit: string,
  sub: string | null,
  detail: string | null
): string {
  const headline = `${label}：${value === null ? '无读数' : `${value}${unit}`}`
  const parts = [headline]
  if (sub) {
    parts.push(sub)
  }
  if (detail && detail !== sub) {
    parts.push(detail)
  }
  return parts.join('\n')
}

function tipAlignClass(index: number, total: number): string {
  if (total <= 2) {
    return 'wb-sb-bar-tip-right'
  }
  if (index <= 1) {
    return 'wb-sb-bar-tip-left'
  }
  if (index >= total - 2) {
    return 'wb-sb-bar-tip-right'
  }
  return 'wb-sb-bar-tip-center'
}

export function TrendChart({
  name,
  unit,
  labels,
  values,
  pointSubs,
  pointDetails,
  variant = 'detail',
  tone = 'default'
}: {
  name: string
  unit: string
  labels: string[]
  values: (number | null)[]
  pointSubs: (string | null)[]
  pointDetails: (string | null)[]
  variant?: 'detail' | 'compact'
  tone?: 'default' | 'met' | 'unmet' | 'unknown'
}) {
  const gradientId = useId().replace(/:/g, '')
  const compact = variant === 'compact'
  const svgWidth = compact ? 240 : 360
  const svgHeight = compact ? 42 : 92
  const padTop = compact ? 6 : 12
  const padBottom = compact ? 6 : 10
  const geometry = computeTrendGeometry(values, svgWidth, svgHeight, padTop, padBottom)
  const ticks = visibleTickIndices(labels.length)
  const hasAny = geometry.segments.length > 0
  const latestValidIndex = (() => {
    for (let i = values.length - 1; i >= 0; i--) {
      if (values[i] !== null) {
        return i
      }
    }
    return -1
  })()

  return (
    <div
      className={[
        'wb-sb-chart',
        compact ? 'wb-sb-chart-compact' : 'wb-sb-chart-detail',
        `wb-sb-chart-tone-${tone}`
      ].join(' ')}
      aria-label={`${name} 走势`}
    >
      <div className="wb-sb-chart-stage">
        <svg
          className="wb-sb-chart-svg"
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.18" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.01" />
            </linearGradient>
          </defs>
          {!compact && (
            <>
              <line className="wb-sb-chart-grid" x1={0} y1={padTop} x2={svgWidth} y2={padTop} />
              <line
                className="wb-sb-chart-grid"
                x1={0}
                y1={(padTop + geometry.baselineY) / 2}
                x2={svgWidth}
                y2={(padTop + geometry.baselineY) / 2}
              />
            </>
          )}
          <line
            className="wb-sb-chart-baseline"
            x1={0}
            y1={geometry.baselineY}
            x2={svgWidth}
            y2={geometry.baselineY}
          />
          {hasAny &&
            geometry.segments.map((segment, segIdx) => (
              <g key={segIdx}>
                {segment.areaPath && (
                  <path
                    className="wb-sb-chart-area"
                    d={segment.areaPath}
                    fill={`url(#${gradientId})`}
                  />
                )}
                {segment.points.length >= 2 && (
                  <path
                    className="wb-sb-chart-line"
                    d={segment.linePath}
                    fill="none"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
              </g>
            ))}
        </svg>

        <div className="wb-sb-chart-overlay">
          {values.map((value, index) => {
            const sub = pointSubs[index] ?? null
            const detail = pointDetails[index] ?? null
            const tipText = formatBarTooltip(labels[index], value, unit, sub, detail)
            const pt = geometry.points[index]
            const topPct = pt ? (pt.y / svgHeight) * 100 : (geometry.baselineY / svgHeight) * 100
            const isLatest = index === latestValidIndex
            return (
              <div
                key={labels[index]}
                tabIndex={0}
                className={[
                  'wb-sb-bar',
                  'wb-sb-point-col',
                  isLatest && 'wb-sb-bar-now',
                  value === null && 'wb-sb-bar-none'
                ]
                  .filter(Boolean)
                  .join(' ')}
                title={tipText}
              >
                <div className="wb-sb-point-guide" aria-hidden="true" />
                {value !== null ? (
                  <span
                    className={`wb-sb-point-dot${isLatest ? ' is-latest' : ''}`}
                    style={{ top: `${topPct}%` }}
                    aria-hidden="true"
                  />
                ) : (
                  <span
                    className="wb-sb-point-gap"
                    style={{ top: `${topPct}%` }}
                    aria-hidden="true"
                  />
                )}
                <div
                  className={`wb-sb-bar-tip ${tipAlignClass(index, values.length)}`}
                  role="tooltip"
                >
                  <div className="wb-sb-bar-tip-head">
                    <span>{labels[index]}</span>
                    <strong>{value === null ? '无读数' : `${value}${unit}`}</strong>
                  </div>
                  {sub && <div className="wb-sb-bar-tip-sub">{sub}</div>}
                  {detail && detail !== sub && <div className="wb-sb-bar-tip-detail">{detail}</div>}
                </div>
              </div>
            )
          })}
        </div>

        {!compact && hasAny && (
          <div className="wb-sb-chart-scale" aria-hidden="true">
            <span>
              {geometry.max}
              {unit}
            </span>
            <span>
              {geometry.min}
              {unit}
            </span>
          </div>
        )}
      </div>

      {!compact && (
        <div className="wb-sb-chart-axis" aria-hidden="true">
          {labels.map((label, index) => (
            <span
              key={label}
              className={[
                'wb-sb-chart-tick',
                index === labels.length - 1 && 'is-latest',
                !ticks.has(index) && 'is-hidden'
              ]
                .filter(Boolean)
                .join(' ')}
            >
              {ticks.has(index) ? shortWeekLabel(label) : ''}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

export function metricNote(scene: string, name: string): AnnotationRef {
  return { kind: 'metrics', goalId: `${scene}/${name}`, label: `${scene} · ${name}` }
}

export function Measure({
  measureRole,
  def,
  target,
  view,
  labels,
  note,
  noteNumbers,
  onOpenNotes
}: {
  measureRole: '结果' | '引领'
  def: MetricDefinition | null
  target: string | undefined
  view: MeasureView | null
  labels: string[]
  note: AnnotationRef | null
  noteNumbers: number[]
  onOpenNotes(): void
}) {
  if (!def || !view) {
    return (
      <div className="wb-sb-measure wb-sb-measure-empty">
        <div className="wb-sb-role">{measureRole}</div>
      </div>
    )
  }
  const verdict = target ? verdictOf(def, target, view) : null
  const tone = view.unknown ? 'unknown' : verdict
  const summary = summarizeTrend(view.values, labels, def.unit, def.def, target)

  return (
    <div className="wb-sb-measure wb-sb-measure-card" {...(note ? annotationAttributes(note) : {})}>
      <div className="wb-sb-measure-head">
        <div className="wb-sb-measure-title-group">
          <span
            className={`wb-sb-role-pill ${measureRole === '结果' ? 'is-lagging' : 'is-leading'}`}
          >
            {measureRole}
          </span>
          <div className="wb-sb-name" title={def.def}>
            {def.name}
            {note && (
              <AnnotationMarkers
                numbers={noteNumbers}
                label={note.label}
                onOpenPanel={onOpenNotes}
              />
            )}
          </div>
        </div>
        {summary.validCount > 0 && (
          <span className="wb-sb-coverage">
            {summary.validCount}/{summary.totalCount} 周有数
          </span>
        )}
      </div>

      <div className="wb-sb-figure">
        <div className={tone ? `wb-sb-num wb-sb-num-${tone}` : 'wb-sb-num'}>{view.valueText}</div>
        {target && <span className="wb-sb-finish">目标 {target}</span>}
        {!view.unknown && summary.wowText && (
          <span className={`wb-sb-delta wb-sb-delta-${summary.wowTone}`}>
            较上期 {summary.wowText}
          </span>
        )}
        {!view.unknown && summary.baselineText && (
          <span className="wb-sb-baseline">{summary.baselineText}</span>
        )}
      </div>

      {view.subText && <div className="wb-sb-sub">{view.subText}</div>}
      {view.unknown && view.unknownHint && (
        <div className="wb-sb-sub wb-sb-sub-unknown">{view.unknownHint}</div>
      )}

      <TrendChart
        name={def.name}
        unit={def.unit}
        labels={labels}
        values={view.values}
        pointSubs={view.pointSubs ?? []}
        pointDetails={view.pointDetails ?? []}
        variant="detail"
        tone={tone ?? 'default'}
      />
    </div>
  )
}
