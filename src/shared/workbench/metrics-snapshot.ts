import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const METRICS_SNAPSHOT_SCHEMA_VERSION = 'bw/metrics-snapshot/v1' as const
export const METRICS_SNAPSHOT_MANIFEST_SCHEMA_VERSION = 'bw/metrics-snapshot-manifest/v1' as const
export const METRICS_SNAPSHOT_DIR = '.bw/metrics/snapshots'
export const DEFAULT_SNAPSHOT_STALE_AFTER_HOURS = 36

const SnapshotValueSchema = lazyZodSchema(() =>
  z.union([z.number().finite(), z.string().trim().min(1)])
)

export const MetricSnapshotPointSchema = lazyZodSchema(() =>
  z.object({
    value: SnapshotValueSchema,
    week: z.string().min(1).optional(),
    day: z.string().min(1).optional(),
    sub: z.string().trim().min(1).optional(),
    detail: z.string().trim().min(1).optional(),
    coverage: z
      .object({
        start: z.iso.datetime({ offset: true }),
        end: z.iso.datetime({ offset: true })
      })
      .optional()
  })
)
export type MetricSnapshotPoint = z.infer<typeof MetricSnapshotPointSchema>

export const MetricSnapshotEntrySchema = lazyZodSchema(() =>
  z.object({
    name: z.string().trim().min(1),
    definitionHash: z.string().trim().min(1).optional(),
    unit: z.string().default(''),
    status: z.enum(['ready', 'unknown']).default('ready'),
    note: z.string().nullable().optional(),
    series: z.object({
      week: z.array(MetricSnapshotPointSchema).optional(),
      day: z.array(MetricSnapshotPointSchema).optional()
    })
  })
)
export type MetricSnapshotEntry = z.infer<typeof MetricSnapshotEntrySchema>

export const MetricSnapshotFileSchema = lazyZodSchema(() =>
  z.object({
    schema: z.literal(METRICS_SNAPSHOT_SCHEMA_VERSION),
    sourceDomain: z.string().trim().min(1),
    generatedAt: z.iso.datetime({ offset: true }),
    timezone: z.string().trim().min(1),
    generator: z
      .object({
        mode: z.string().trim().min(1),
        workflow: z.string().optional(),
        runUrl: z.string().optional(),
        scriptRevision: z.string().optional()
      })
      .optional(),
    dataTarget: z
      .object({
        repository: z.string().optional(),
        dataCommit: z.string().optional(),
        configurationCommit: z.string().optional()
      })
      .optional(),
    freshnessPolicy: z
      .object({
        staleAfterHours: z.number().positive()
      })
      .optional(),
    metrics: z.array(MetricSnapshotEntrySchema)
  })
)
export type MetricSnapshotFile = z.infer<typeof MetricSnapshotFileSchema>

export const MetricSnapshotManifestSchema = lazyZodSchema(() =>
  z.object({
    schema: z.literal(METRICS_SNAPSHOT_MANIFEST_SCHEMA_VERSION),
    updatedAt: z.iso.datetime({ offset: true }),
    domains: z.record(
      z.string(),
      z.object({
        file: z.string().min(1),
        generatedAt: z.iso.datetime({ offset: true }),
        sha256: z.string().min(1),
        metrics: z.array(z.string())
      })
    )
  })
)
export type MetricSnapshotManifest = z.infer<typeof MetricSnapshotManifestSchema>

export type MetricSnapshotMeta = {
  sourceDomain: string
  generatedAt: string
  staleAfterHours: number
  stale: boolean
  definitionChanged?: boolean
  generatorMode?: string
  runUrl?: string
}

export type MetricSnapshotDomainSummary = {
  sourceDomain: string
  generatedAt: string
  staleAfterHours: number
  stale: boolean
  metricNames: string[]
  generatorMode?: string
}

export type MetricCatalogSnapshotSummary = {
  /** Present when at least one valid snapshot file exists in .bw/metrics/snapshots/. */
  available: boolean
  domains: MetricSnapshotDomainSummary[]
  /** Metric names declared in .bw/metrics.toml that have no snapshot entry yet. */
  missingMetrics: string[]
  /** Snapshot files that could not be parsed as valid bw/metrics-snapshot/v1 JSON. */
  invalidFiles: string[]
}

export function snapshotAgeHours(generatedAt: string, nowMs = Date.now()): number | null {
  const ts = Date.parse(generatedAt)
  if (!Number.isFinite(ts)) {
    return null
  }
  return Math.max(0, (nowMs - ts) / 3_600_000)
}

export function isSnapshotStale(
  generatedAt: string,
  staleAfterHours = DEFAULT_SNAPSHOT_STALE_AFTER_HOURS,
  nowMs = Date.now()
): boolean {
  const age = snapshotAgeHours(generatedAt, nowMs)
  if (age === null) {
    return true
  }
  return age > staleAfterHours
}

export function formatSnapshotAge(generatedAt: string, nowMs = Date.now()): string {
  const ageHours = snapshotAgeHours(generatedAt, nowMs)
  if (ageHours === null) {
    return '时间未知'
  }
  if (ageHours < 1) {
    const mins = Math.max(1, Math.round(ageHours * 60))
    return mins <= 1 ? '刚刚' : `${mins} 分钟前`
  }
  if (ageHours < 48) {
    return `${Math.round(ageHours)} 小时前`
  }
  return `${Math.floor(ageHours / 24)} 天前`
}
