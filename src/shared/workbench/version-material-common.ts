import { z } from 'zod'
import { TaskSourceContextSchema } from '../work-items/task-source-context-schema'
import { normalizeExecutionHostId } from '../execution-host/execution-host'
import { validatePlanningVersion } from './version-document'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

type MaterialSchemaFields = Record<string, z.ZodTypeAny>

/** Material objects keep unknown fields at runtime while exposing known fields to TypeScript. */
export const materialObject = <T extends MaterialSchemaFields>(materialFields: T) =>
  z.object(materialFields).passthrough() as z.ZodObject<T>

export const Id = lazyZodSchema(() => z.string().trim().min(1))
export const MaterialVersion = lazyZodSchema(() =>
  z.string().superRefine((value, context) => {
    try {
      validatePlanningVersion(value)
    } catch {
      context.addIssue({ code: 'custom', message: 'Choose a valid version first' })
    }
  })
)
export const MaterialRevision = lazyZodSchema(() => z.string().regex(/^sha256:[a-f0-9]{64}$/))
export const SourceCommit = lazyZodSchema(() => z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/))

export const MetricReferenceSchema = materialObject({
  name: Id,
  definitionHash: Id,
  configurationCommit: SourceCommit
})

export const MetricReadingEvidenceSchema = materialObject({
  ref: MetricReferenceSchema,
  value: lazyZodSchema(() => z.union([z.number().finite(), z.string()])),
  unit: lazyZodSchema(() => z.string()),
  sub: lazyZodSchema(() => z.string().optional()),
  detail: lazyZodSchema(() => z.string().optional()),
  collectedAt: lazyZodSchema(() => z.iso.datetime({ offset: true })),
  source: Id,
  collectorRevision: Id,
  observation: lazyZodSchema(() =>
    z.discriminatedUnion('kind', [
      materialObject({ kind: z.literal('instant'), observedAt: z.iso.datetime({ offset: true }) }),
      materialObject({
        kind: z.literal('window'),
        start: z.iso.datetime({ offset: true }),
        end: z.iso.datetime({ offset: true }),
        granularity: z.enum(['day', 'week']),
        timezone: Id
      }).refine(
        (window) => Date.parse(window.end) > Date.parse(window.start),
        'Invalid time window'
      )
    ])
  )
})

export const VersionGoalSchema = materialObject({
  goalId: Id,
  title: lazyZodSchema(() => z.string()),
  deliverable: lazyZodSchema(() => z.string().optional()),
  acceptance: lazyZodSchema(() => z.string().optional()),
  deadline: lazyZodSchema(() => z.string().optional()),
  owner: lazyZodSchema(() => z.string().optional()),
  metricTargets: lazyZodSchema(() =>
    z.array(
      materialObject({
        ref: MetricReferenceSchema,
        target: z.string(),
        baseline: MetricReadingEvidenceSchema.optional()
      })
    )
  )
})

export const VersionTaskReferenceSchema = materialObject({
  provider: Id,
  repository: Id,
  number: lazyZodSchema(() => z.number().int().positive()),
  goalId: Id.optional()
})

// Require an explicit host before native normalization; absence is not the local host.
const TaskSnapshotSource = lazyZodSchema(() =>
  z
    .object({
      kind: z.literal('task-source'),
      provider: z.enum(['github', 'gitlab', 'codehub', 'linear', 'jira']),
      projectId: Id,
      hostId: Id.refine((value) => normalizeExecutionHostId(value) !== null)
    })
    .passthrough()
    .transform((value, context) => {
      const result = TaskSourceContextSchema.safeParse(value)
      if (result.success) {
        return { ...value, ...result.data }
      }
      for (const issue of result.error.issues) {
        context.addIssue({ ...issue })
      }
      return z.NEVER
    })
)

export const VersionTaskSnapshotSchema = lazyZodSchema(() =>
  z
    .discriminatedUnion('kind', [
      materialObject({
        kind: z.literal('ready'),
        reference: VersionTaskReferenceSchema,
        source: TaskSnapshotSource,
        iid: z.number().int().positive(),
        title: z.string(),
        state: Id,
        url: Id,
        labels: z.array(z.string()).optional(),
        assignee: z.string().optional(),
        readAt: z.iso.datetime({ offset: true })
      }),
      materialObject({
        kind: z.literal('unavailable'),
        reference: VersionTaskReferenceSchema,
        source: TaskSnapshotSource.optional(),
        readAt: z.iso.datetime({ offset: true }),
        error: Id
      })
    ])
    .superRefine((snapshot, context) => {
      if (snapshot.source && snapshot.source.provider !== snapshot.reference.provider) {
        context.addIssue({
          code: 'custom',
          message: 'Task source provider differs from reference',
          path: ['source']
        })
      }
      if (snapshot.kind === 'ready' && snapshot.iid !== snapshot.reference.number) {
        context.addIssue({
          code: 'custom',
          message: 'Task number differs from reference',
          path: ['iid']
        })
      }
    })
)

export const Identity = {
  schema_version: lazyZodSchema(() => z.literal(3)),
  version: MaterialVersion,
  cycleId: Id
}

/** Fixed acceptance material explicitly chosen as the source of planning progress. */
export const PlanningProgressSourceSchema = materialObject({
  version: MaterialVersion,
  cycleId: Id,
  sourceCommit: SourceCommit,
  revision: MaterialRevision
})
export type PlanningProgressSource = z.infer<typeof PlanningProgressSourceSchema>

export const PlanReferenceSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    materialObject({
      kind: z.literal('committed'),
      version: MaterialVersion,
      cycleId: Id,
      revision: MaterialRevision,
      sourceCommit: SourceCommit
    }),
    materialObject({
      kind: z.literal('draft'),
      version: MaterialVersion,
      cycleId: Id,
      revision: MaterialRevision,
      sourceWorktreeId: Id,
      sourceHostId: Id
    })
  ])
)

export const CandidateReferenceSchema = materialObject({
  repository: Id,
  version: MaterialVersion,
  commit: SourceCommit
})

export const Artifact = materialObject({
  artifactId: Id,
  kind: lazyZodSchema(() => z.enum(['delivery', 'package', 'verification', 'showcase'])),
  location: Id,
  candidateRef: CandidateReferenceSchema,
  generatedAt: lazyZodSchema(() => z.iso.datetime({ offset: true })),
  command: lazyZodSchema(() => z.string().optional()),
  executionRoot: lazyZodSchema(() => z.string().optional()),
  checksum: lazyZodSchema(() => z.string().optional())
})

/** A cited human decision is evidence to verify, not permission for an agent to mark work Done. */
export const HumanDecision = materialObject({
  outcome: lazyZodSchema(() => z.enum(['met', 'not-met', 'pending'])),
  source: Id,
  recordedAt: lazyZodSchema(() => z.iso.datetime({ offset: true })),
  materialRevision: MaterialRevision,
  reason: lazyZodSchema(() => z.string())
})

/**
 * The Issue-level carry mark is a human field: it is the 延期遗留 the next plan
 * screen echoes. `risk` is retired on both cycle screens — no v10 surface writes
 * or renders it — but it stays optional so material recorded before the retirement
 * still parses and can be shown read-only. Nothing may set it again.
 */
export const AcceptanceIssueMarksSchema = materialObject({
  carry: lazyZodSchema(() => z.boolean().optional()),
  risk: lazyZodSchema(() => z.boolean().optional())
})

/** Shared http(s)-only guard for material links and the demo environment URL. */
export const safeMaterialUrl = (value: string): boolean => {
  try {
    return ['http:', 'https:'].includes(new URL(value, 'https://workbench.invalid').protocol)
  } catch {
    return false
  }
}

/*
 * ===== Legacy acceptance shapes (pre-v10, read-only) =====
 *
 * v10 retired per-goal deliveries and material links, the human progress field,
 * weekly rounds and meeting directives. Known fields keep their identity and
 * value checks while unknown fields pass through the read/write round trip.
 * Retired fields stay optional and read-only: no v10 surface writes them, the
 * board shows them in one labelled legacy block, and converting a file on disk
 * still goes through the session migration path with human confirmation.
 */

export const AcceptanceMaterialLinkSchema = materialObject({
  label: lazyZodSchema(() => z.string()),
  url: lazyZodSchema(() =>
    z.string().trim().min(1).refine(safeMaterialUrl, 'Material links must use http(s)')
  )
})

const LegacyRoundGoalSnapshotSchema = materialObject({
  goalId: Id,
  decision: lazyZodSchema(() => z.string()),
  progress: lazyZodSchema(() => z.string()),
  next: lazyZodSchema(() => z.string().optional())
})

const LegacyRoundSnapshotSchema = materialObject({
  goals: lazyZodSchema(() => z.array(LegacyRoundGoalSnapshotSchema)),
  issueMarks: lazyZodSchema(() => z.record(z.string(), AcceptanceIssueMarksSchema)),
  issueNotes: lazyZodSchema(() => z.record(z.string(), z.string()))
})

export const LegacyAcceptanceRoundSchema = materialObject({
  id: Id,
  week: Id,
  kind: lazyZodSchema(() => z.enum(['progress', 'final'])),
  closedAt: lazyZodSchema(() => z.iso.datetime({ offset: true }).optional()),
  sourceCommit: SourceCommit.optional(),
  sourceRevision: MaterialRevision.optional(),
  snapshot: LegacyRoundSnapshotSchema
}).superRefine((round, context) => {
  if (Boolean(round.sourceCommit) !== Boolean(round.sourceRevision)) {
    context.addIssue({
      code: 'custom',
      message: 'Round source commit and revision must be paired'
    })
  }
  if (round.sourceCommit && !round.closedAt) {
    context.addIssue({
      code: 'custom',
      message: 'Only a closed round can reference frozen material'
    })
  }
})

export const LegacyAcceptanceDirectiveSchema = materialObject({
  id: Id,
  text: lazyZodSchema(() => z.string()),
  tag: lazyZodSchema(() =>
    z.enum(['resolved-this-acceptance', 'next-week-plan', 'record-remaining'])
  ),
  goalId: Id.optional(),
  status: lazyZodSchema(() => z.enum(['pending', 'confirmed'])),
  source: lazyZodSchema(() => z.enum(['transcript-summary', 'manual'])),
  sourceRef: lazyZodSchema(() => z.string().optional()),
  confirmedAt: lazyZodSchema(() => z.iso.datetime({ offset: true }).optional())
})

export type VersionGoal = z.infer<typeof VersionGoalSchema>
export type MetricReference = z.infer<typeof MetricReferenceSchema>
export type MetricReadingEvidence = z.infer<typeof MetricReadingEvidenceSchema>
export type AcceptanceIssueMarks = z.infer<typeof AcceptanceIssueMarksSchema>
export type AcceptanceMaterialLink = z.infer<typeof AcceptanceMaterialLinkSchema>
export type LegacyAcceptanceRound = z.infer<typeof LegacyAcceptanceRoundSchema>
export type LegacyAcceptanceDirective = z.infer<typeof LegacyAcceptanceDirectiveSchema>
export type VersionTaskReference = z.infer<typeof VersionTaskReferenceSchema>
export type VersionTaskSnapshot = z.infer<typeof VersionTaskSnapshotSchema>
