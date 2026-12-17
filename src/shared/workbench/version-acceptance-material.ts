import { z } from 'zod'
import { AcceptanceWorkflowStateSchema } from './version-workflow'
import {
  AcceptanceIssueMarksSchema,
  AcceptanceMaterialLinkSchema,
  Artifact,
  CandidateReferenceSchema,
  HumanDecision,
  Identity,
  Id,
  LegacyAcceptanceDirectiveSchema,
  LegacyAcceptanceRoundSchema,
  MaterialRevision,
  materialObject,
  MetricReadingEvidenceSchema,
  PlanReferenceSchema,
  safeMaterialUrl,
  VersionTaskSnapshotSchema
} from './version-material-common'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

/**
 * Meeting minutes stored on the acceptance material (optional schema3 section).
 * Same shape as the plan side minus the followup closure mark: acceptance has no
 * closure consumer, its followups flow verbatim into the next plan's 会议遗留
 * row. The model channel drafts the body only while `confirmed` is false;
 * confirmation is human-only, revocable in the UI, and freezes the whole section
 * while set. Followup ids are stable so human edits do not renumber the points
 * the next plan screen cites.
 */
export const AcceptanceMeetingMinutesSchema = materialObject({
  consensus: lazyZodSchema(() => z.array(z.string())),
  followups: lazyZodSchema(() => z.array(materialObject({ id: Id, text: z.string() }))),
  confirmed: lazyZodSchema(() => z.boolean()),
  confirmedAt: lazyZodSchema(() => z.iso.datetime({ offset: true }).optional()),
  sources: lazyZodSchema(() => z.string().optional()),
  updatedAt: lazyZodSchema(() => z.iso.datetime({ offset: true }).optional())
}).superRefine((minutes, context) => {
  const ids = new Set(minutes.followups.map((followup) => followup.id))
  if (ids.size !== minutes.followups.length) {
    context.addIssue({
      code: 'custom',
      message: 'Minutes followup ids must be unique',
      path: ['followups']
    })
  }
})

export type AcceptanceMeetingMinutes = z.infer<typeof AcceptanceMeetingMinutesSchema>

/**
 * The version's demo environment, written back by the model after deploying per
 * the project's own entry point. A web service carries the URL the board opens in
 * the built-in Orca browser; a desktop application has no URL, so it records the
 * launched state instead of faking a link. Absent means not deployed yet.
 */
export const AcceptanceDemoEnvironmentSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    materialObject({
      kind: z.literal('url'),
      // Human-facing system name for the board link text (「XX 系统」); the board
      // falls back to the raw URL when absent (2026-10-23 高保真反馈轮).
      label: z.string().trim().min(1).optional(),
      // Absolute http(s) only. `safeMaterialUrl` resolves against a base, so it
      // would also accept a protocol-relative `//host/path`, which the material
      // opener would then read as a worktree-relative path.
      url: z
        .string()
        .trim()
        .min(1)
        .refine(
          (value) => /^https?:\/\//i.test(value) && safeMaterialUrl(value),
          'Demo environment must be an absolute http(s) URL'
        )
    }),
    materialObject({ kind: z.literal('launched'), detail: z.string().trim().min(1) })
  ])
)

export type AcceptanceDemoEnvironment = z.infer<typeof AcceptanceDemoEnvironmentSchema>

/**
 * The version's booked acceptance meeting (#471): the model generates a full
 * preview, creates the meeting via welink-cli after human confirmation, and
 * writes the result back. Absent means not booked; rescheduling or cancelling
 * goes through the same preview-then-execute flow in the session. Model-written,
 * so it stays out of the human guard and CAS merge takes the remote value.
 */
export const AcceptanceMeetingSchema = materialObject({
  title: lazyZodSchema(() => z.string().trim().min(1)),
  // Human-readable local time, e.g. 「10-31(周五) 14:00–15:00」.
  time: lazyZodSchema(() => z.string().trim().min(1)),
  // welink-cli meetingId (the numeric meeting primary key), never meetingNo.
  id: lazyZodSchema(() => z.string().trim().min(1).optional()),
  // 32-digit eMeeting-side key from the create/info response; the minutes
  // draft write (minutes-sync reference) addresses the meeting by this ID.
  enMeetingId: lazyZodSchema(() => z.string().trim().min(1).optional()),
  // Meeting page read back from `welink-cli meeting info` jumpUrls.
  link: lazyZodSchema(() => z.string().trim().min(1).optional()),
  // W3 IDs actually passed to `--meeting-user-list`; the board shows the count
  // and a short list so a human can check the invitees without reopening WeLink.
  attendees: lazyZodSchema(() => z.array(z.string().trim().min(1)).optional())
})

export type AcceptanceMeeting = z.infer<typeof AcceptanceMeetingSchema>

export const AcceptanceMaterialSchema = materialObject({
  ...Identity,
  planRef: PlanReferenceSchema,
  candidateRef: lazyZodSchema(() => CandidateReferenceSchema.optional()),
  preparedArtifacts: lazyZodSchema(() => z.array(Artifact)),
  // Version-level demo environment written back after deployment; absent means
  // not deployed. Replaces the retired per-goal deliveries.
  demoEnv: lazyZodSchema(() => AcceptanceDemoEnvironmentSchema.optional()),
  // Version-level booked acceptance meeting (#471); absent means not booked.
  meeting: lazyZodSchema(() => AcceptanceMeetingSchema.optional()),
  preparationReview: materialObject({
    source: Id,
    recordedAt: lazyZodSchema(() => z.iso.datetime({ offset: true })),
    materialRevision: MaterialRevision
  }).optional(),
  // Absent means not recorded, while [] records an empty task set.
  taskSnapshot: lazyZodSchema(() => z.array(VersionTaskSnapshotSchema).optional()),
  results: lazyZodSchema(() =>
    z.array(
      materialObject({
        goalId: Id,
        readings: z.array(MetricReadingEvidenceSchema),
        decision: HumanDecision.optional(),
        note: z.string(),
        nextStep: z.string(),
        issueNotes: z.record(z.string(), z.string()).optional(),
        issueMarks: z.record(z.string(), AcceptanceIssueMarksSchema).optional(),
        // Pre-v10 human input, read-only: no v10 surface writes these, the board
        // shows them in one labelled legacy block, and a file on disk is only
        // converted through the session migration path with human confirmation.
        deliveries: z.array(materialObject({ title: z.string(), location: z.string() })).optional(),
        materials: z.array(AcceptanceMaterialLinkSchema).optional(),
        progress: z.string().optional(),
        rounds: z.array(LegacyAcceptanceRoundSchema).optional(),
        meetingDirectives: z.array(LegacyAcceptanceDirectiveSchema).optional()
      })
    )
  ),
  // Meeting conclusions; the durable record the board annotations feed into.
  minutes: lazyZodSchema(() => AcceptanceMeetingMinutesSchema.optional()),
  // Optional progress recorded by the acceptance assistant.
  workflow: lazyZodSchema(() => AcceptanceWorkflowStateSchema.optional())
}).superRefine((document, context) => {
  if (document.planRef.version !== document.version) {
    context.addIssue({
      code: 'custom',
      message: 'Acceptance must reference the same version plan',
      path: ['planRef']
    })
  }
  for (const field of ['timeWindow', 'summary', 'goals', 'tasks']) {
    if (Object.hasOwn(document, field)) {
      context.addIssue({
        code: 'custom',
        message: `Acceptance material cannot carry planning field ${field}`,
        path: [field]
      })
    }
  }
  if (new Set(document.results.map((result) => result.goalId)).size !== document.results.length) {
    context.addIssue({
      code: 'custom',
      message: 'Goal result ids must be unique',
      path: ['results']
    })
  }
})

export type AcceptanceMaterial = z.infer<typeof AcceptanceMaterialSchema>
