import { describe, expect, it } from 'vitest'
import type { MetricDefinition, MetricRange } from '../../../shared/workbench/metrics'
import {
  MetricSnapshotFileSchema,
  formatSnapshotAge,
  isSnapshotStale,
  type MetricSnapshotFile
} from '../../../shared/workbench/metrics-snapshot'
import {
  decodeSnapshotMetricReading,
  summarizeRepoSnapshots,
  type LoadedRepoSnapshots
} from './snapshot-reader'
import { createMetricsService } from './collector-service'

const definition: MetricDefinition = {
  ref: {
    name: 'PR 合入周期（P50）',
    definitionHash: 'sha256:aaa',
    configurationCommit: 'a'.repeat(40)
  },
  role: 'lagging',
  name: 'PR 合入周期（P50）',
  def: '计划与验收 PR 合入中位耗时',
  target: '≤ 24h',
  unit: 'h',
  feature: 'Monica PR 交付效率',
  collect: { kind: 'script', run: ['python', '.bw/scripts/pr-delivery-metrics.py'], retro: true }
}

const window: MetricRange = {
  kind: 'range',
  since: '2026-12-07',
  until: '2026-12-28',
  granularity: 'week',
  timezone: 'Asia/Shanghai'
}

const dataTarget = { repository: 'org/repo', commit: 'b'.repeat(40), hostId: 'local' }

function makeLoaded(file: MetricSnapshotFile, invalidFiles: string[] = []): LoadedRepoSnapshots {
  const byMetricName = new Map(file.metrics.map((entry) => [entry.name, { file, entry }]))
  return { files: [file], byMetricName, invalidFiles }
}

describe('metrics snapshot schema and pure-read decoding', () => {
  it('decodes weekly snapshot points within window, flags staleness and definition drift', () => {
    const file = MetricSnapshotFileSchema.parse({
      schema: 'bw/metrics-snapshot/v1',
      sourceDomain: 'pr-delivery',
      generatedAt: '2026-12-21T06:00:00+08:00',
      timezone: 'Asia/Shanghai',
      generator: { mode: 'github-actions' },
      freshnessPolicy: { staleAfterHours: 36 },
      metrics: [
        {
          name: 'PR 合入周期（P50）',
          definitionHash: 'sha256:older',
          unit: 'h',
          status: 'ready',
          series: {
            week: [
              { week: '2026-W48', value: 16.2 },
              { week: '2026-W50', value: 14.5, sub: '周合入计划/验收 3 个' },
              {
                week: '2026-W52',
                value: 9.6,
                coverage: {
                  start: '2026-12-21T00:00:00+08:00',
                  end: '2026-12-21T06:00:00+08:00'
                }
              }
            ]
          }
        }
      ]
    })

    const reading = decodeSnapshotMetricReading({
      definition,
      window,
      loaded: makeLoaded(file),
      dataTarget,
      source: 'org/repo@commit',
      nowIso: '2026-12-23T12:00:00+08:00'
    })

    expect(reading.status).toBe('ready')
    if (reading.status !== 'ready') {
      throw new Error('expected ready')
    }
    // W48 is outside [2026-12-07, 2026-12-28) so only W50 and W52 are returned
    expect(reading.readings.map((r) => r.value)).toEqual([14.5, 9.6])
    expect(reading.snapshot).toMatchObject({
      sourceDomain: 'pr-delivery',
      stale: true,
      definitionChanged: true,
      generatorMode: 'github-actions'
    })
  })

  it('returns neutral snapshot-missing unknown instead of error when domain snapshot is absent', () => {
    const empty: LoadedRepoSnapshots = { files: [], byMetricName: new Map(), invalidFiles: [] }
    const reading = decodeSnapshotMetricReading({
      definition,
      window,
      loaded: empty,
      dataTarget,
      source: 'org/repo@commit'
    })
    expect(reading).toMatchObject({
      status: 'unknown',
      reason: { code: 'snapshot-missing' }
    })
    const summary = summarizeRepoSnapshots(empty, [definition])
    expect(summary).toEqual({
      available: false,
      domains: [],
      missingMetrics: ['PR 合入周期（P50）'],
      invalidFiles: []
    })
  })

  it('computes staleness and human-readable snapshot age accurately', () => {
    const nowMs = Date.parse('2026-12-23T12:00:00+08:00')
    expect(isSnapshotStale('2026-12-23T10:00:00+08:00', 36, nowMs)).toBe(false)
    expect(isSnapshotStale('2026-12-21T10:00:00+08:00', 36, nowMs)).toBe(true)
    expect(formatSnapshotAge('2026-12-23T11:59:30+08:00', nowMs)).toBe('刚刚')
    expect(formatSnapshotAge('2026-12-23T09:00:00+08:00', nowMs)).toBe('3 小时前')
    expect(formatSnapshotAge('2026-12-20T12:00:00+08:00', nowMs)).toBe('3 天前')
  })

  it('routes MetricsPort read and refresh through readSnapshot without calling prepare', async () => {
    let prepareCalled = false
    let forceReloadSeen = false
    const service = createMetricsService({
      catalog: async () => {
        throw new Error('unused')
      },
      prepare: async () => {
        prepareCalled = true
        throw new Error('should not execute local collector')
      },
      readSnapshot: async (_scope, _ref, _win, opts) => {
        forceReloadSeen = Boolean(opts?.forceReload)
        return {
          status: 'unknown',
          reason: { code: 'snapshot-missing', message: '尚无仓内快照' }
        }
      }
    })
    const req = {
      scope: { repoId: 'repo', worktreeId: 'tree', hostId: 'local' },
      ref: definition.ref,
      window
    }
    expect(await service.read(req)).toMatchObject({
      status: 'unknown',
      reason: { code: 'snapshot-missing' }
    })
    expect(forceReloadSeen).toBe(false)
    expect(await service.refresh(req)).toMatchObject({
      status: 'unknown',
      reason: { code: 'snapshot-missing' }
    })
    expect(forceReloadSeen).toBe(true)
    expect(prepareCalled).toBe(false)
  })
})
