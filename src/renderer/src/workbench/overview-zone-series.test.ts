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
    expect(week.since).toBe('2026-08-24')
    expect(week.until).toBe('2026-09-28')
    expect(new Date(`${week.since}T00:00:00Z`).getUTCDay()).toBe(1)
    expect(new Date(`${week.until}T00:00:00Z`).getUTCDay()).toBe(1)
    expect(zoneBucketLabels(week)).toHaveLength(ZONE_WEEK_BUCKETS)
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
    expect(interpreter.nextStep).toContain('python')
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
      expect(numeric.values).toEqual([null, 2, null, null, 5])
      expect(numeric.pointSubs).toEqual([null, '周合入 2 个', null, null, '周合入 5 个'])
      expect(numeric.pointDetails[4]).toBe('样本 5 · 来源 GitHub')
      expect(numeric.latest).toMatchObject({ value: 5, sub: '周合入 5 个' })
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
    expect(text.values).toEqual([null, null, null, null, null])
    expect(text.latest?.value).toBe('达标')
  })
})
