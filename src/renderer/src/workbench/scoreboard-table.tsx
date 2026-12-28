import { AnnotationMarkers } from './annotations/annotation-markers'
import { annotationAttributes, type AnnotationRef } from './annotations/types'
import type { MetricDefinition } from '../../../shared/workbench/metrics'
import { metricNote, type MeasureView } from './scoreboard-measure'
import { formatCompactCellValue, scorecardCellTone, weekNumberHeader } from './scoreboard-trend'

export type ScorecardMatrixRow = {
  sceneName: string
  def: MetricDefinition
  roleLabel: '滞后' | '引领'
  isChild: boolean
  hasChildren: boolean
  hasNextSibling: boolean
  target: string | undefined
  view: MeasureView
}

function tipHorizontalClass(colIndex: number, totalCols: number): string {
  if (colIndex <= 2) {
    return 'wb-sc-tip-left'
  }
  if (colIndex >= totalCols - 3) {
    return 'wb-sc-tip-right'
  }
  return 'wb-sc-tip-center'
}

function tipVerticalClass(rowIndex: number): string {
  return rowIndex < 2 ? 'wb-sc-tip-below' : 'wb-sc-tip-above'
}

export function ScorecardTable({
  rows,
  labels,
  numbersFor,
  onOpenNotes,
  onSelectFeature
}: {
  rows: ScorecardMatrixRow[]
  labels: string[]
  numbersFor(goalId: string): number[]
  onOpenNotes(): void
  onSelectFeature(name: string): void
}) {
  const colCount = labels.length
  const gridStyle = {
    gridTemplateColumns: `minmax(210px, 1.6fr) repeat(${colCount}, minmax(34px, 1fr)) minmax(66px, auto) minmax(66px, auto)`
  }

  return (
    <div className="wb-sc-matrix-wrap">
      <div className="wb-sc-matrix" role="table" aria-label="13 周记分牌矩阵">
        <div className="wb-sc-mhead" role="row" style={gridStyle}>
          <div className="wb-sc-mcell wb-sc-mcell-metric" role="columnheader">
            指标
          </div>
          {labels.map((label, index) => {
            const isCurrentWeek = index === colCount - 1
            return (
              <div
                key={label}
                className={`wb-sc-mcell wb-sc-mcell-week-head${isCurrentWeek ? ' is-current' : ''}`}
                role="columnheader"
                title={label}
              >
                {isCurrentWeek ? '本周' : weekNumberHeader(label)}
              </div>
            )
          })}
          <div className="wb-sc-mcell wb-sc-mcell-current" role="columnheader">
            当前
          </div>
          <div className="wb-sc-mcell wb-sc-mcell-target" role="columnheader">
            目标
          </div>
        </div>

        <div className="wb-sc-mbody" role="rowgroup">
          {rows.map((row, rowIndex) => {
            const note: AnnotationRef = metricNote(row.sceneName, row.def.name)
            const noteNumbers = numbersFor(`${row.sceneName}/${row.def.name}`)
            const vClass = tipVerticalClass(rowIndex)

            return (
              <div
                key={`${row.sceneName}:${row.def.ref.definitionHash}`}
                className={[
                  'wb-sc-mrow',
                  row.isChild ? 'is-child' : 'is-parent',
                  row.hasChildren && 'has-children',
                  row.hasNextSibling && 'has-next-sibling'
                ]
                  .filter(Boolean)
                  .join(' ')}
                role="row"
                style={gridStyle}
                {...annotationAttributes(note)}
              >
                <div className="wb-sc-mcell wb-sc-mcell-metric" role="cell">
                  {row.isChild && (
                    <span className="wb-sc-tree-branch" aria-hidden="true">
                      <span className="wb-sc-tree-vline" />
                      <span className="wb-sc-tree-elbow" />
                    </span>
                  )}
                  <span
                    className={`wb-sc-role-tag ${row.roleLabel === '滞后' ? 'is-lagging' : 'is-leading'}`}
                  >
                    {row.roleLabel}
                  </span>
                  <button
                    type="button"
                    className="wb-sc-metric-btn"
                    title={`${row.def.def ? `${row.def.def}\n` : ''}点击查看「${row.sceneName}」详细趋势`}
                    onClick={() => onSelectFeature(row.sceneName)}
                  >
                    <span className="wb-sc-metric-label">{row.def.name}</span>
                  </button>
                  <AnnotationMarkers
                    numbers={noteNumbers}
                    label={note.label}
                    onOpenPanel={onOpenNotes}
                  />
                </div>

                {labels.map((label, colIndex) => {
                  const isCurrentWeek = colIndex === colCount - 1
                  const value = row.view.values[colIndex] ?? null
                  const sub = row.view.pointSubs?.[colIndex] ?? null
                  const detail = row.view.pointDetails?.[colIndex] ?? null
                  const tone = scorecardCellTone(value, row.target, row.def.unit)
                  const hClass = tipHorizontalClass(colIndex, colCount)
                  const missingHint =
                    value === null && row.view.unknown && row.view.unknownHint
                      ? row.view.unknownHint
                      : null

                  return (
                    <div key={label} className="wb-sc-mcell wb-sc-mcell-week" role="cell">
                      <div
                        tabIndex={0}
                        className={[
                          'wb-sc-heat-pill',
                          `is-${tone}`,
                          isCurrentWeek && 'is-current-week'
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        aria-label={`${row.def.name} ${label}：${value === null ? '无读数' : `${value}${row.def.unit}`}`}
                      >
                        <span className="wb-sc-heat-val">
                          {value === null ? '—' : formatCompactCellValue(value)}
                        </span>

                        <div className={`wb-sc-cell-tip ${hClass} ${vClass}`} role="tooltip">
                          <div className="wb-sc-cell-tip-head">
                            <span>
                              {label}
                              {isCurrentWeek ? ' · 本周' : ''}
                            </span>
                            <strong>{value === null ? '无读数' : `${value}${row.def.unit}`}</strong>
                          </div>
                          {sub && <div className="wb-sc-cell-tip-sub">{sub}</div>}
                          {detail && detail !== sub && (
                            <div className="wb-sc-cell-tip-detail">{detail}</div>
                          )}
                          {missingHint && <div className="wb-sc-cell-tip-hint">{missingHint}</div>}
                          {!sub && !detail && !missingHint && value === null && (
                            <div className="wb-sc-cell-tip-hint">该周暂无样本或未采集</div>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}

                <div className="wb-sc-mcell wb-sc-mcell-current" role="cell">
                  <span
                    className={`wb-sc-current-val${row.view.unknown ? ' is-unknown' : ''}`}
                    title={row.view.subText ?? row.view.unknownHint ?? undefined}
                  >
                    {row.view.valueText}
                  </span>
                </div>

                <div className="wb-sc-mcell wb-sc-mcell-target" role="cell">
                  <span className="wb-sc-target-val">{row.target ?? '—'}</span>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
