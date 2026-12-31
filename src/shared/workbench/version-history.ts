import { z } from 'zod'
import { MetricScopeSchema } from './metrics'
import {
  PlanReferenceSchema,
  SourceCommit,
  MaterialVersion,
  MaterialRevision,
  type PlanningMaterial,
  type AcceptanceMaterial
} from './version-material'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const VersionHistoryListSchema = lazyZodSchema(() =>
  z.strictObject({
    scope: MetricScopeSchema,
    /** Omitted keeps overview/catalog reads on the trunk baseline. */
    source: z.enum(['trunk', 'cycle']).optional(),
    version: MaterialVersion.optional(),
    workflow: z.enum(['plan', 'acceptance']).optional(),
    /** Overview reads one current file per version rather than the commit history. */
    currentOnly: z.boolean().optional(),
    /** Retain each material revision, including multiple weeks with the same cycleId. */
    allRevisions: z.boolean().optional()
  })
)
export const VersionTreePlansSchema = lazyZodSchema(() =>
  z.strictObject({
    scope: MetricScopeSchema,
    version: MaterialVersion.optional(),
    adoptedCommit: SourceCommit.optional()
  })
)
export const VersionPlanEntryTimesSchema = lazyZodSchema(() =>
  z.strictObject({
    scope: MetricScopeSchema,
    baselineCommit: SourceCommit
  })
)
export const VersionHistoryReadPlanSchema = lazyZodSchema(() =>
  z.strictObject({
    scope: MetricScopeSchema,
    planRef: PlanReferenceSchema
  })
)
export const VersionHistoryReadSchema = lazyZodSchema(() =>
  z.strictObject({
    scope: MetricScopeSchema,
    source: z.enum(['trunk', 'cycle']).optional(),
    sourceCommit: SourceCommit,
    expectedRevision: MaterialRevision.optional(),
    version: MaterialVersion,
    cycleId: z.string().min(1),
    workflow: z.enum(['plan', 'acceptance'])
  })
)
export type VersionHistorySource = {
  version: string
  cycleId: string
  sourceCommit: string
  revision: string
  workflow: 'plan' | 'acceptance'
  committedAt: string
}
export type VersionHistoryProblem = Pick<
  VersionHistorySource,
  'version' | 'sourceCommit' | 'workflow' | 'committedAt'
> & { code: string; message: string }
export type VersionHistoryCatalog = {
  baselineCommit?: string
  /** Display ref of the trunk baseline the catalog was read at (branch or pinned short form). */
  baselineRef?: string
  records: VersionHistorySource[]
  /** Unreadable entries remain visible without hiding the valid records. */
  problems: VersionHistoryProblem[]
}
/**
 * A plan committed on the cycle branch itself (its HEAD tree), not on the
 * trunk baseline: the acceptance board reads the same branch its session
 * works in. No commit timestamp — tree entries carry none, and consumers
 * must not invent one.
 */
export type VersionTreePlan = Omit<VersionHistorySource, 'committedAt'>
export type VersionTreePlanCatalog = {
  alignment?: 'aligned' | 'unverified'
  /** The cycle branch HEAD the plans were listed from. */
  head: string
  plans: VersionTreePlan[]
  /** Format or identity problems stay visible next to the valid ones; a folder without data.json is skipped. */
  problems: { version: string; code: string; message: string }[]
}
export type VersionHistoryPlan = {
  document: PlanningMaterial
  revision: string
  planRef: z.infer<typeof PlanReferenceSchema>
  /** A committed plan is the data.json bytes on the trunk baseline, not a provider merge record. */
  source:
    | { kind: 'committed'; sourceCommit: string; baselineCommit: string; baselineRef: string }
    | { kind: 'draft'; sourceHostId: string; sourceWorktreeId: string }
}
export type VersionHistoryPort = {
  list(input: z.infer<typeof VersionHistoryListSchema>): Promise<VersionHistoryCatalog>
  listPlanEntryTimes(
    input: z.infer<typeof VersionPlanEntryTimesSchema>
  ): Promise<Record<string, number>>
  /** Lists plan folders on the cycle branch HEAD; one folder with data.json is one version. */
  listTreePlans(input: z.infer<typeof VersionTreePlansSchema>): Promise<VersionTreePlanCatalog>
  read(input: z.infer<typeof VersionHistoryReadSchema>): Promise<{
    document: PlanningMaterial | AcceptanceMaterial
    revision: string
    sourceCommit: string
  }>
  readPlan(input: z.infer<typeof VersionHistoryReadPlanSchema>): Promise<VersionHistoryPlan>
}
