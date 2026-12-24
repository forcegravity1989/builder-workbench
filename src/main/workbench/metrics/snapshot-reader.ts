import { randomUUID } from 'node:crypto'
import { gitExecFileAsync } from '../../git/command-runner/git-exec-file'
import { readGitBlobAtOidPath } from '../../git/source-control/diffs/git-blob-read'
import { isoWeekStart, metricBucketWindow } from '../../../shared/workbench/metric-windows'
import type {
  MetricCatalogSnapshotSummary,
  MetricDefinition,
  MetricReading,
  MetricReadingEvidence,
  MetricRun,
  MetricSnapshotMeta,
  MetricWindow
} from '../../../shared/workbench/metrics'
import {
  DEFAULT_SNAPSHOT_STALE_AFTER_HOURS,
  METRICS_SNAPSHOT_DIR,
  MetricSnapshotFileSchema,
  isSnapshotStale,
  type MetricSnapshotDomainSummary,
  type MetricSnapshotEntry,
  type MetricSnapshotFile
} from '../../../shared/workbench/metrics-snapshot'
import { MetricReadingEvidenceSchema } from '../../../shared/workbench/version-material'
import type { MetricsExecOptions } from './metrics-execution-core'

export type LoadedRepoSnapshots = {
  files: MetricSnapshotFile[]
  byMetricName: Map<string, { file: MetricSnapshotFile; entry: MetricSnapshotEntry }>
  invalidFiles: string[]
}

export async function readRepoMetricSnapshots(input: {
  repoPath: string
  commit: string
  execOptions?: MetricsExecOptions
}): Promise<LoadedRepoSnapshots> {
  const { repoPath, commit, execOptions = {} } = input
  let names: string[] = []
  try {
    const { stdout } = await gitExecFileAsync(
      ['ls-tree', '--name-only', commit, `${METRICS_SNAPSHOT_DIR}/`],
      { ...execOptions, cwd: repoPath, timeout: execOptions.timeout ?? 30_000 }
    )
    names = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.endsWith('.json') && !line.endsWith('/manifest.json'))
  } catch {
    names = []
  }

  const files: MetricSnapshotFile[] = []
  const byMetricName = new Map<string, { file: MetricSnapshotFile; entry: MetricSnapshotEntry }>()
  const invalidFiles: string[] = []

  for (const relPath of names) {
    const blob = await readGitBlobAtOidPath(repoPath, commit, relPath, execOptions)
    if (blob.failed || !blob.exists || blob.isBinary) {
      invalidFiles.push(relPath)
      continue
    }
    let raw: unknown
    try {
      raw = JSON.parse(blob.content)
    } catch {
      invalidFiles.push(relPath)
      continue
    }
    const parsed = MetricSnapshotFileSchema.safeParse(raw)
    if (!parsed.success) {
      invalidFiles.push(relPath)
      continue
    }
    const file = parsed.data
    files.push(file)
    for (const entry of file.metrics) {
      if (!byMetricName.has(entry.name)) {
        byMetricName.set(entry.name, { file, entry })
      }
    }
  }

  return { files, byMetricName, invalidFiles }
}

export function summarizeRepoSnapshots(
  loaded: LoadedRepoSnapshots,
  definitions: readonly MetricDefinition[],
  nowMs = Date.now()
): MetricCatalogSnapshotSummary {
  const domains: MetricSnapshotDomainSummary[] = loaded.files.map((file) => {
    const staleAfterHours =
      file.freshnessPolicy?.staleAfterHours ?? DEFAULT_SNAPSHOT_STALE_AFTER_HOURS
    return {
      sourceDomain: file.sourceDomain,
      generatedAt: file.generatedAt,
      staleAfterHours,
      stale: isSnapshotStale(file.generatedAt, staleAfterHours, nowMs),
      metricNames: file.metrics.map((m) => m.name),
      ...(file.generator?.mode ? { generatorMode: file.generator.mode } : {})
    }
  })

  const missingMetrics = definitions
    .filter((def) => !loaded.byMetricName.has(def.name))
    .map((def) => def.name)

  return {
    available: loaded.files.length > 0,
    domains,
    missingMetrics,
    invalidFiles: [...loaded.invalidFiles]
  }
}

export function decodeSnapshotMetricReading(input: {
  definition: MetricDefinition
  window: MetricWindow
  loaded: LoadedRepoSnapshots
  dataTarget: MetricRun['dataTarget']
  source: string
  nowIso?: string
}): MetricReading {
  const { definition, window, loaded, dataTarget, source } = input
  const nowIso = input.nowIso ?? new Date().toISOString()
  const nowMs = Date.parse(nowIso)
  const matched = loaded.byMetricName.get(definition.name)

  if (!matched) {
    return {
      status: 'unknown',
      reason: {
        code: 'snapshot-missing',
        message: '该指标尚无仓内快照，等待后台或定时任务写入'
      }
    }
  }

  const { file, entry } = matched
  const staleAfterHours =
    file.freshnessPolicy?.staleAfterHours ?? DEFAULT_SNAPSHOT_STALE_AFTER_HOURS
  const stale = isSnapshotStale(file.generatedAt, staleAfterHours, nowMs)
  const definitionChanged = Boolean(
    entry.definitionHash && entry.definitionHash !== definition.ref.definitionHash
  )
  const snapshotMeta: MetricSnapshotMeta = {
    sourceDomain: file.sourceDomain,
    generatedAt: file.generatedAt,
    staleAfterHours,
    stale,
    ...(definitionChanged ? { definitionChanged: true } : {}),
    ...(file.generator?.mode ? { generatorMode: file.generator.mode } : {}),
    ...(file.generator?.runUrl ? { runUrl: file.generator.runUrl } : {})
  }

  const run: MetricRun = {
    runId: `snapshot:${file.sourceDomain}:${randomUUID()}`,
    startedAt: file.generatedAt,
    finishedAt: file.generatedAt,
    collectorRevision: file.generator?.scriptRevision ?? `snapshot:${file.sourceDomain}`,
    dataTarget
  }

  const rawPoints = window.granularity === 'week' ? entry.series.week : entry.series.day
  if (!rawPoints || rawPoints.length === 0) {
    return {
      status: 'unknown',
      reason: {
        code: 'no-data',
        message: entry.note ?? '当前窗口暂无可用样本'
      },
      run,
      snapshot: snapshotMeta
    }
  }

  const seen = new Set<string>()
  const readings: MetricReadingEvidence[] = []
  for (const point of rawPoints) {
    const key = window.granularity === 'week' ? point.week : point.day
    if (!key || seen.has(key)) {
      continue
    }
    seen.add(key)
    let day: string
    try {
      day = window.granularity === 'week' ? isoWeekStart(key) : key
    } catch {
      continue
    }
    if (day < window.since || day >= window.until) {
      continue
    }
    try {
      const evidence = MetricReadingEvidenceSchema.parse({
        ref: definition.ref,
        value: point.value,
        unit: definition.unit || entry.unit,
        collectedAt: file.generatedAt,
        collectorRevision: run.collectorRevision,
        source,
        ...(point.sub ? { sub: point.sub } : {}),
        ...(point.detail ? { detail: point.detail } : {}),
        observation: metricBucketWindow(day, window, file.generatedAt, point.coverage)
      })
      readings.push(evidence)
    } catch {
      // Skip malformed individual point without failing the entire scoreboard.
    }
  }

  readings.sort((a, b) => {
    const aStart = a.observation.kind === 'window' ? a.observation.start : ''
    const bStart = b.observation.kind === 'window' ? b.observation.start : ''
    return Date.parse(aStart) - Date.parse(bStart)
  })

  if (readings.length === 0) {
    return {
      status: 'unknown',
      reason: {
        code: 'no-data',
        message: entry.note ?? '当前窗口暂无可用样本'
      },
      run,
      snapshot: snapshotMeta
    }
  }

  return {
    status: 'ready',
    readings,
    run,
    snapshot: snapshotMeta
  }
}
