import { AnnotationMarkers } from './annotations/annotation-markers'
import { annotationAttributes, type AnnotationRef } from './annotations/types'
import type { MetricDefinition, MetricReading } from '../../../shared/workbench/metrics'
import { targetVerdict, type TargetVerdict } from './overview-scoreboard-model'
import { zonePointState, type zoneChartRange } from './overview-zone-series'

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
  if (/BW_SHARE_OPERATIONS_PASSWORD|运营看板|401|403|未授权|未配置口令/.test(message)) {
    return '待配置运营看板认证（BW_SHARE_OPERATIONS_PASSWORD）'
  }
  if (/内网|网络不通|无法连接|超时|离线/.test(message)) {
    return '数据源当前离线或不可达'
  }
  if (/没有.*样本|没有返回.*数据|暂无.*样本/.test(message)) {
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

function verdictOf(def: MetricDefinition, target: string, view: MeasureView): TargetVerdict {
  return view.latestNumber === null ? null : targetVerdict(target, view.latestNumber, def.unit)
}

export function scoreboardVerdict(
  def: MetricDefinition,
  target: string,
  view: MeasureView
): 'met' | 'unmet' | 'unknown' {
  return verdictOf(def, target, view) ?? 'unknown'
}

function shortLabel(label: string): string {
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

function Trend({
  name,
  unit,
  labels,
  values,
  pointSubs,
  pointDetails
}: {
  name: string
  unit: string
  labels: string[]
  values: (number | null)[]
  pointSubs: (string | null)[]
  pointDetails: (string | null)[]
}) {
  const max = Math.max(...values.map((value) => Math.abs(value ?? 0)), 0)
  return (
    <div className="wb-sb-trend" aria-label={`${name} 走势`}>
      {values.map((value, index) => {
        const sub = pointSubs[index] ?? null
        const detail = pointDetails[index] ?? null
        const tipText = formatBarTooltip(labels[index], value, unit, sub, detail)
        return (
          <div
            key={labels[index]}
            tabIndex={0}
            className={[
              'wb-sb-bar',
              index === values.length - 1 && 'wb-sb-bar-now',
              value === null && 'wb-sb-bar-none'
            ]
              .filter(Boolean)
              .join(' ')}
            title={tipText}
          >
            <div className="wb-sb-bar-tip" role="tooltip">
              <div className="wb-sb-bar-tip-head">
                <span>{labels[index]}</span>
                <strong>{value === null ? '无读数' : `${value}${unit}`}</strong>
              </div>
              {sub && <div className="wb-sb-bar-tip-sub">{sub}</div>}
              {detail && detail !== sub && <div className="wb-sb-bar-tip-detail">{detail}</div>}
            </div>
            <i
              style={{
                height: value === null || max === 0 ? 4 : Math.max(4, (Math.abs(value) / max) * 44)
              }}
            />
            <span>{shortLabel(labels[index])}</span>
          </div>
        )
      })}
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
  return (
    <div className="wb-sb-measure" {...(note ? annotationAttributes(note) : {})}>
      <div className="wb-sb-main">
        <div className="wb-sb-role">{measureRole}</div>
        <div className="wb-sb-name" title={def.def}>
          {def.name}
          {note && (
            <AnnotationMarkers numbers={noteNumbers} label={note.label} onOpenPanel={onOpenNotes} />
          )}
        </div>
        <div className="wb-sb-figure">
          <div className={tone ? `wb-sb-num wb-sb-num-${tone}` : 'wb-sb-num'}>{view.valueText}</div>
          {target && <span className="wb-sb-finish">{target}</span>}
        </div>
        {view.subText && <div className="wb-sb-sub">{view.subText}</div>}
        {view.unknown && view.unknownHint && (
          <div className="wb-sb-sub wb-sb-sub-unknown">{view.unknownHint}</div>
        )}
      </div>
      <Trend
        name={def.name}
        unit={def.unit}
        labels={labels}
        values={view.values}
        pointSubs={view.pointSubs ?? []}
        pointDetails={view.pointDetails ?? []}
      />
    </div>
  )
}
