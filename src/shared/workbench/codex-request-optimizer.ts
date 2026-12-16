import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const CODEX_OPTIMIZER_MIN_BYTES = 50_001
export const CODEX_OPTIMIZER_MAX_BYTES = 128 * 1024 * 1024

export const CodexRequestOptimizerStateSchema = lazyZodSchema(() =>
  z.strictObject({
    enabled: z.boolean(),
    budgetBytes: z.number().int().min(CODEX_OPTIMIZER_MIN_BYTES).max(CODEX_OPTIMIZER_MAX_BYTES),
    isolatedVision: z.boolean()
  })
)
export const CodexRequestOptimizerPatchSchema = lazyZodSchema(() =>
  CodexRequestOptimizerStateSchema.partial().refine(
    (patch) => Object.values(patch).some((value) => value !== undefined),
    'Expected a Codex request optimization setting'
  )
)
export type CodexRequestOptimizerState = z.infer<typeof CodexRequestOptimizerStateSchema>
export type CodexRequestOptimizerPatch = Partial<CodexRequestOptimizerState>
export type CodexRequestOptimizerApi = {
  retries(): Promise<CodexOptimizerRetry[]>
  diagnostics(enabled?: boolean): Promise<CodexOptimizerDiagnostics>
  sharing(request: CodexOptimizerSharingRequest): Promise<CodexOptimizerSharingState>
  read(): Promise<CodexRequestOptimizerState>
  apply(patch: CodexRequestOptimizerPatch): Promise<CodexRequestOptimizerState>
}

const sharingKind = lazyZodSchema(() => z.enum(['quota', 'exit']))
const sharingId = lazyZodSchema(() => z.string().regex(/^[a-f0-9]{24}$/))
const sharingLabel = lazyZodSchema(() => z.string().trim().min(1).max(80))
export const CodexOptimizerSharingRequestSchema = lazyZodSchema(() =>
  z.union([
    z.strictObject({ action: z.literal('read') }),
    z.strictObject({ action: z.enum(['copy', 'forget']), id: sharingId }),
    z.strictObject({ action: z.literal('local'), kind: sharingKind }),
    z.strictObject({
      action: z.literal('issue'),
      kind: z.literal('quota'),
      label: sharingLabel,
      budget: z.number().min(1).max(1_000_000)
    }),
    z.strictObject({ action: z.literal('issue'), kind: z.literal('exit'), label: sharingLabel }),
    z.strictObject({ action: z.literal('use'), kind: sharingKind, id: sharingId }),
    z.strictObject({
      action: z.literal('use'),
      kind: sharingKind,
      label: sharingLabel,
      link: z.string().trim().min(1).max(2048)
    })
  ])
)
export type CodexOptimizerSharingRequest = z.infer<typeof CodexOptimizerSharingRequestSchema>
export const CodexOptimizerSharingStateSchema = lazyZodSchema(() =>
  z.object({
    active: z.object({ quota: sharingId.nullable(), exit: sharingId.nullable() }),
    credentials: z.array(
      z.object({
        id: sharingId,
        kind: sharingKind,
        direction: z.enum(['in', 'out']),
        label: z.string(),
        available: z.boolean().nullable(),
        budget: z.number().nonnegative().nullable(),
        used: z.number().nonnegative().nullable(),
        requests: z.number().int().nonnegative().nullable()
      })
    ),
    link: z.string().nullable()
  })
)
export type CodexOptimizerSharingState = z.infer<typeof CodexOptimizerSharingStateSchema>

const diagnosticCount = lazyZodSchema(() => z.number().int().nonnegative())
const codexId = lazyZodSchema(() => z.string().regex(/^[a-f0-9-]{36}$/))
export const CodexOptimizerRetriesSchema = lazyZodSchema(() =>
  z.object({
    active: z
      .array(z.object({ threadId: codexId, turn: codexId.nullable(), elapsedMs: diagnosticCount }))
      .max(1_000)
  })
)
export type CodexOptimizerRetry = { sessionId: string; turn: string; elapsedMs: number }
export const CodexOptimizerDiagnosticsSchema = lazyZodSchema(() =>
  z.object({
    enabled: z.boolean(),
    records: z
      .array(
        z.object({
          id: diagnosticCount,
          session: z
            .string()
            .regex(/^[a-f0-9]{16}$/)
            .nullable(),
          turn: codexId.nullable(),
          threadId: codexId.nullable().default(null),
          localNextHop: z.boolean(),
          kind: z.enum(['generation', 'compact', 'image']),
          time: diagnosticCount,
          rawBytes: diagnosticCount.nullable(),
          inputItems: diagnosticCount.nullable(),
          zstdBytes: diagnosticCount.nullable(),
          outboundBytes: diagnosticCount.nullable(),
          summaryCalls: diagnosticCount.nullable(),
          stopReason: z.string().max(80).nullable().optional(),
          lastWireBytes: diagnosticCount.nullable().optional(),
          summaryFailed: z.boolean().default(false),
          reused: z.boolean(),
          coveredItems: diagnosticCount.nullable(),
          status: diagnosticCount.nullable(),
          state: z.string().max(40),
          inputTokens: diagnosticCount.nullable()
        })
      )
      .max(1_000)
  })
)
type CodexOptimizerRelayDiagnostics = z.infer<typeof CodexOptimizerDiagnosticsSchema>
export type CodexOptimizerDiagnostic = CodexOptimizerRelayDiagnostics['records'][number]
export type CodexOptimizerThread = { title: string | null; workspace: string | null }
export type CodexOptimizerDiagnostics = CodexOptimizerRelayDiagnostics & {
  threads: Partial<Record<string, CodexOptimizerThread>>
}
