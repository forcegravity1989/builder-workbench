import { z } from 'zod'

export const CODEX_OPTIMIZER_MIN_BYTES = 50_001
export const CODEX_OPTIMIZER_MAX_BYTES = 128 * 1024 * 1024

export const CodexRequestOptimizerStateSchema = z.strictObject({
  enabled: z.boolean(),
  budgetBytes: z.number().int().min(CODEX_OPTIMIZER_MIN_BYTES).max(CODEX_OPTIMIZER_MAX_BYTES),
  isolatedVision: z.boolean()
})
export const CodexRequestOptimizerPatchSchema = CodexRequestOptimizerStateSchema.partial().refine(
  (patch) => Object.values(patch).some((value) => value !== undefined),
  'Expected a Codex request optimization setting'
)
export type CodexRequestOptimizerState = z.infer<typeof CodexRequestOptimizerStateSchema>
export type CodexRequestOptimizerPatch = Partial<CodexRequestOptimizerState>
export type CodexRequestOptimizerApi = {
  diagnostics(enabled?: boolean): Promise<CodexOptimizerDiagnostics>
  read(): Promise<CodexRequestOptimizerState>
  apply(patch: CodexRequestOptimizerPatch): Promise<CodexRequestOptimizerState>
}

const diagnosticCount = z.number().int().nonnegative()
export const CodexOptimizerDiagnosticsSchema = z.object({
  enabled: z.boolean(),
  records: z
    .array(
      z.object({
        id: diagnosticCount,
        session: z
          .string()
          .regex(/^[a-f0-9]{16}$/)
          .nullable(),
        turn: z
          .string()
          .regex(/^[a-f0-9-]{36}$/)
          .nullable(),
        threadId: z
          .string()
          .regex(/^[a-f0-9-]{36}$/)
          .nullable()
          .default(null),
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
type CodexOptimizerRelayDiagnostics = z.infer<typeof CodexOptimizerDiagnosticsSchema>
export type CodexOptimizerDiagnostic = CodexOptimizerRelayDiagnostics['records'][number]
export type CodexOptimizerThread = { title: string | null; workspace: string | null }
export type CodexOptimizerDiagnostics = CodexOptimizerRelayDiagnostics & {
  threads: Partial<Record<string, CodexOptimizerThread>>
}
