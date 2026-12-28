import { describe, expect, it } from 'vitest'
import { addCalendarDays } from '../../../shared/workbench/metric-windows'
import type { MetricDefinition, MetricReading } from '../../../shared/workbench/metrics'
import {
  isoWeekLabel,
  zoneBucketLabels,
  zoneChartRange,
  zonePointState,
  ZONE_DAY_BUCKETS,
  ZONE_WEEK_BUCKETS
} from './overview-zone-series'
import { metricFailureGuidance } from './metrics/metric-failure-guidance'
import { MetricCollectionFailureCard } from './metrics/MetricCollectionFailureCard'
import { measureView } from './scoreboard-measure'
import {
  computeTrendGeometry,
  formatCompactCellValue,
  inferTrendPolarity,
  scorecardCellTone,
  summarizeTrend,
  visibleTickIndices,
  weekNumberHeader
} from './scoreboard-trend'

const NOW = '2026-09-24T10:00:00.000Z' // Thursday of 2026-W39
const TZ = 'UTC'

function windowReading(
  points: { day: string; value: number | string; sub?: string; detail?: string }[],
  granularity: 'day' | 'week' = 'week'
): MetricReading {
  return {
    status: 'ready',
    readings: points.map((point) => ({
      ref: { name: 'm', definitionHash: 'h', configurationCommit: 'a'.repeat(40) },
      value: point.value,
      unit: '',
      ...(point.sub ? { sub: point.sub } : {}),
      ...(point.detail ? { detail: point.detail } : {}),
      collectedAt: `${point.day}T12:00:00.000Z`,
      source: 'repo@a',
      collectorRevision: 'rev',
      observation: {
        kind: 'window',
        start: `${point.day}T00:00:00.000Z`,
        end: `${addCalendarDays(point.day, granularity === 'week' ? 7 : 1)}T00:00:00.000Z`,
        granularity,
        timezone: TZ
      }
    })),
    run: {
      runId: 'r',
      startedAt: NOW,
      finishedAt: NOW,
      collectorRevision: 'rev',
      dataTarget: { repository: 'repo', commit: 'b'.repeat(40), hostId: 'local' }
    }
  }
}

describe('zoneChartRange', () => {
  // 环 4 ratchet 对冲（#516）：同一纯函数的周/日两条用例合并为一条，断言原样保留。
  it('周粒度返回周一到周一的完整周边界；日粒度返回含今日的十四个日桶，左闭右开', () => {
    const week = zoneChartRange('week', TZ, NOW)
    expect(week.granularity).toBe('week')
    // 2026-09-24 is Thursday; its Monday is 2026-09-21 (2026-W39).
    // 13 weekly buckets span 2026-06-29 (W27) through 2026-09-28 (exclusive).
    expect(week.since).toBe('2026-06-29')
    expect(week.until).toBe('2026-09-28')
    expect(new Date(`${week.since}T00:00:00Z`).getUTCDay()).toBe(1)
    expect(new Date(`${week.until}T00:00:00Z`).getUTCDay()).toBe(1)
    expect(zoneBucketLabels(week)).toHaveLength(ZONE_WEEK_BUCKETS)
    expect(ZONE_WEEK_BUCKETS).toBe(13)
    const day = zoneChartRange('day', TZ, NOW)
    expect(day.since).toBe('2026-09-11')
    expect(day.until).toBe('2026-09-25')
    expect(zoneBucketLabels(day)).toHaveLength(ZONE_DAY_BUCKETS)
    expect(zoneBucketLabels(day).at(-1)).toBe('09-24')
  })
})

describe('isoWeekLabel', () => {
  it('周四所在年份决定 ISO 年', () => {
    expect(isoWeekLabel('2025-12-29')).toBe('2026-W01')
    expect(isoWeekLabel('2026-08-31')).toBe('2026-W36')
  })
})

describe('zonePointState', () => {
  const range = zoneChartRange('week', TZ, NOW)
  const labels = zoneBucketLabels(range)

  it('未读取与失败都保持 Unknown 信号，不补零，陈旧证据保留原时间', () => {
    expect(zonePointState(null, labels, range, TZ)).toEqual({ kind: 'unread' })

    const reading: MetricReading = {
      status: 'error',
      reason: { code: 'collector-failed', message: '脚本以 1 结束' },
      previous: windowReading([{ day: '2026-09-21', value: 7 }]) as Extract<
        MetricReading,
        { status: 'ready' }
      >
    }
    const state = zonePointState(reading, labels, range, TZ)
    expect(state.kind).toBe('unknown')
    if (state.kind !== 'unknown') {
      return
    }
    expect(state.message).toBeTruthy()
    expect(state.stale).toEqual({ value: 7, collectedAt: '2026-09-21T12:00:00.000Z' })
    // #838: a failure is a card with a human reason + next step, never spliced
    // command/exception output in the summary.
    const interpreter = metricFailureGuidance({
      code: 'collector-interpreter-missing',
      message: 'Python was not found; run without arguments to install from the Microsoft Store'
    })
    expect(interpreter.summary).not.toContain('Microsoft Store')
    expect(interpreter.nextStep).toContain('Python 3')
    expect(interpreter.nextStep).not.toContain('metrics.toml')
    expect(metricFailureGuidance({ code: 'collector-timeout', message: 'x' }).nextStep).toContain(
      '刷新'
    )
    expect(metricFailureGuidance({ code: 'unmapped', message: 'x' }).summary).toBeTruthy()
    // 未配置凭据返回的 unknown(no-data) 不构成 error 失败项，前端不渲染红色失败横幅，只展示中性未知提示。
    const unconfiguredReading: MetricReading = {
      status: 'unknown',
      reason: {
        code: 'no-data',
        message: '待配置运营看板认证（BW_SHARE_OPERATIONS_PASSWORD）'
      }
    }
    const def: MetricDefinition = {
      ref: {
        name: '多人协作周调用量',
        definitionHash: 'h-collab',
        configurationCommit: 'a'.repeat(40)
      },
      role: 'lagging',
      name: '多人协作周调用量',
      def: 'desc',
      target: '',
      unit: '次',
      feature: '多人协作优化',
      collect: { kind: 'script', run: ['python', 'collab-usage-metrics.py'], retro: true }
    }
    const unconfiguredView = measureView(
      def,
      { [def.ref.definitionHash]: unconfiguredReading },
      labels,
      range,
      TZ,
      false
    )
    expect(unconfiguredView.unknown).toBe(true)
    expect(unconfiguredView.valueText).toBe('未知')
    expect(unconfiguredView.unknownHint).toBe('待配置运营看板认证（BW_SHARE_OPERATIONS_PASSWORD）')
    expect(MetricCollectionFailureCard({ failures: [] })).toBeNull()
  })

  it('历史点按真实窗口落桶、缺失留空；字符串读数只作当前值文本', () => {
    const numeric = zonePointState(
      windowReading([
        { day: '2026-08-31', value: 2, sub: '周合入 2 个' },
        { day: '2026-09-21', value: 5, sub: '周合入 5 个', detail: '样本 5 · 来源 GitHub' }
      ]),
      labels,
      range,
      TZ
    )
    expect(numeric.kind).toBe('ready')
    if (numeric.kind === 'ready') {
      // 13 buckets: 2026-06-29 (index 0) ... 2026-08-31 (index 9) ... 2026-09-21 (index 12)
      expect(numeric.values).toHaveLength(13)
      expect(numeric.values[9]).toBe(2)
      expect(numeric.values[12]).toBe(5)
      expect(numeric.values.filter((v) => v !== null)).toEqual([2, 5])
      expect(numeric.pointSubs[9]).toBe('周合入 2 个')
      expect(numeric.pointSubs[12]).toBe('周合入 5 个')
      expect(numeric.pointDetails[12]).toBe('样本 5 · 来源 GitHub')
      expect(numeric.latest).toMatchObject({ value: 5, sub: '周合入 5 个' })

      // Trend summary & SVG geometry: baseline/WoW derived from real readings, gaps split segments.
      const lowerSummary = summarizeTrend(numeric.values, labels, 'h', '越短越好。PR 合入周期', '')
      expect(lowerSummary.polarity).toBe('lower')
      expect(lowerSummary.validCount).toBe(2)
      expect(lowerSummary.wowText).toBe('+3h')
      expect(lowerSummary.wowTone).toBe('warn')
      expect(lowerSummary.baselineText).toBe('起点 2h')

      const higherSummary = summarizeTrend(
        [null, 70, 85, 100],
        ['2026-W48', '2026-W49', '2026-W50', '2026-W51'],
        '%',
        '越高越好',
        '≥90%'
      )
      expect(higherSummary.polarity).toBe('higher')
      expect(higherSummary.wowText).toBe('+15%')
      expect(higherSummary.wowTone).toBe('good')
      expect(higherSummary.baselineText).toBe('起点 70%')

      expect(inferTrendPolarity('无明确方向描述')).toBe('neutral')
      expect(inferTrendPolarity('无描述', '≤8h')).toBe('lower')

      expect(scorecardCellTone(null, '≤ 24h', 'h')).toBe('missing')
      expect(scorecardCellTone(12.8, '', 'h')).toBe('neutral')
      // All 6 configured scorecard targets from .bw/metrics.toml
      expect(scorecardCellTone(12, '≤ 24h', 'h')).toBe('good')
      expect(scorecardCellTone(26, '≤ 24h', 'h')).toBe('warn')
      expect(scorecardCellTone(35, '≤ 24h', 'h')).toBe('alert')
      expect(scorecardCellTone(1.5, '≤ 2h', 'h')).toBe('good')
      expect(scorecardCellTone(2.3, '≤ 2h', 'h')).toBe('warn')
      expect(scorecardCellTone(3.5, '≤ 2h', 'h')).toBe('alert')
      expect(scorecardCellTone(120, '≥ 100', '次')).toBe('good')
      expect(scorecardCellTone(85, '≥ 100', '次')).toBe('warn')
      expect(scorecardCellTone(60, '≥ 100', '次')).toBe('alert')
      expect(scorecardCellTone(3, '≥ 3', '/11')).toBe('good')
      expect(scorecardCellTone(2.5, '≥ 3', '/11')).toBe('warn')
      expect(scorecardCellTone(2, '≥ 3', '/11')).toBe('alert')
      expect(scorecardCellTone(null, '≥ 3', '/11')).toBe('missing')
      expect(scorecardCellTone(4, '≤ 5天', '天')).toBe('good')
      expect(scorecardCellTone(6, '≤ 5天', '天')).toBe('warn')
      expect(scorecardCellTone(6.5, '≤ 5天', '天')).toBe('alert')
      expect(scorecardCellTone(100, '≥ 95%', '%')).toBe('good')
      expect(scorecardCellTone(91.7, '≥ 95%', '%')).toBe('warn')
      expect(scorecardCellTone(75, '≥ 95%', '%')).toBe('alert')
      expect(formatCompactCellValue(6)).toBe('6')
      expect(formatCompactCellValue(6.04)).toBe('6')
      expect(formatCompactCellValue(12.84)).toBe('12.8')
      expect(weekNumberHeader('2026-W39')).toBe('39')

      const geom = computeTrendGeometry([1, 3, null, 2, 4], 200, 80)
      expect(geom.segments).toHaveLength(2)
      expect(geom.segments[0].points).toHaveLength(2)
      expect(geom.segments[1].points).toHaveLength(2)
      expect(geom.points[2]).toBeNull()

      const ticks = visibleTickIndices(13)
      expect(ticks.has(0)).toBe(true)
      expect(ticks.has(12)).toBe(true)
      expect(ticks.size).toBeLessThanOrEqual(6)
    }

    const text = zonePointState(
      windowReading([{ day: '2026-09-21', value: '达标' }]),
      labels,
      range,
      TZ
    )
    if (text.kind !== 'ready') {
      throw new Error('expected ready')
    }
    expect(text.values).toEqual(Array.from({ length: 13 }, () => null))
    expect(text.latest?.value).toBe('达标')
  })
})
