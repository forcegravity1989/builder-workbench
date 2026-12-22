import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const ANTIGRAVITY_AUTO_COMPACT_PRESET_220K = 220_000
export const ANTIGRAVITY_AUTO_COMPACT_PRESET_450K = 450_000
export const ANTIGRAVITY_AUTO_COMPACT_MIN_TOKENS = 50_000
export const ANTIGRAVITY_AUTO_COMPACT_MAX_TOKENS = 2_000_000

const autoCompactTokensSchema = lazyZodSchema(() =>
  z
    .number()
    .int()
    .refine(
      (value) =>
        value === 0 ||
        (value >= ANTIGRAVITY_AUTO_COMPACT_MIN_TOKENS &&
          value <= ANTIGRAVITY_AUTO_COMPACT_MAX_TOKENS),
      `Expected 0 or an integer between ${ANTIGRAVITY_AUTO_COMPACT_MIN_TOKENS} and ${ANTIGRAVITY_AUTO_COMPACT_MAX_TOKENS}`
    )
)

export const AntigravityRequestOptimizerStateSchema = lazyZodSchema(() =>
  z.strictObject({
    enabled: z.boolean(),
    autoCompactTokens: autoCompactTokensSchema
  })
)

export const AntigravityRequestOptimizerPatchSchema = lazyZodSchema(() =>
  AntigravityRequestOptimizerStateSchema.partial().refine(
    (patch) => Object.values(patch).some((value) => value !== undefined),
    'Expected an Antigravity request optimization setting'
  )
)

export type AntigravityRequestOptimizerState = z.infer<
  typeof AntigravityRequestOptimizerStateSchema
>
export type AntigravityRequestOptimizerPatch = Partial<AntigravityRequestOptimizerState>

export type AntigravityRequestOptimizerSettings = {
  antigravityRequestOptimizer?: AntigravityRequestOptimizerState
}

export const DEFAULT_ANTIGRAVITY_REQUEST_OPTIMIZER_STATE: AntigravityRequestOptimizerState = {
  enabled: true,
  autoCompactTokens: ANTIGRAVITY_AUTO_COMPACT_PRESET_450K
}

const nonNegativeInt = lazyZodSchema(() => z.number().int().nonnegative())
const nonNegativeNumber = lazyZodSchema(() => z.number().nonnegative())

export const AntigravityOptimizerRequestRecordSchema = lazyZodSchema(() =>
  z.strictObject({
    kind: z.literal('request'),
    id: nonNegativeInt,
    time: nonNegativeInt,
    sessionId: z.string().max(128),
    method: z.string().max(16),
    path: z.string().max(256),
    rawBytes: nonNegativeInt,
    wireBytes: nonNegativeInt,
    compressed: z.boolean(),
    cacheHit: z.boolean(),
    reusedBytes: nonNegativeInt,
    compressMs: nonNegativeNumber,
    durationMs: nonNegativeNumber,
    status: nonNegativeInt.nullable(),
    outcome: z.enum(['ok', 'error', 'aborted'])
  })
)

export const AntigravityOptimizerCompactRecordSchema = lazyZodSchema(() =>
  z.strictObject({
    kind: z.literal('auto-compact'),
    id: nonNegativeInt,
    time: nonNegativeInt,
    sessionId: z.string().max(128),
    reason: z.enum(['tokens', 'wire-budget']),
    phase: z.enum(['turn-end', 'before-send']),
    usedTokens: nonNegativeInt.nullable(),
    wireBytes: nonNegativeInt.nullable(),
    durationMs: nonNegativeNumber,
    outcome: z.enum(['compacted', 'failed'])
  })
)

export const AntigravityOptimizerDiagnosticRecordSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    AntigravityOptimizerRequestRecordSchema,
    AntigravityOptimizerCompactRecordSchema
  ])
)

export const AntigravityOptimizerDiagnosticsSummarySchema = lazyZodSchema(() =>
  z.strictObject({
    totalRequests: nonNegativeInt,
    totalRawBytes: nonNegativeInt,
    totalWireBytes: nonNegativeInt,
    savedBytes: nonNegativeInt,
    compressionRatio: nonNegativeNumber.nullable(),
    cacheHits: nonNegativeInt,
    cacheReusedBytes: nonNegativeInt,
    autoCompactCount: nonNegativeInt,
    autoCompactSucceededCount: nonNegativeInt
  })
)

export const AntigravityOptimizerDiagnosticsSchema = lazyZodSchema(() =>
  z.strictObject({
    relayEnabled: z.boolean(),
    envRelayOverride: z.boolean(),
    autoCompactTokens: nonNegativeInt,
    envAutoCompactOverride: z.boolean(),
    activeEndpoints: z.array(z.string().max(64)).max(64),
    summary: AntigravityOptimizerDiagnosticsSummarySchema,
    records: z.array(AntigravityOptimizerDiagnosticRecordSchema).max(500)
  })
)

export type AntigravityOptimizerRequestRecord = z.infer<
  typeof AntigravityOptimizerRequestRecordSchema
>
export type AntigravityOptimizerCompactRecord = z.infer<
  typeof AntigravityOptimizerCompactRecordSchema
>
export type AntigravityOptimizerDiagnosticRecord = z.infer<
  typeof AntigravityOptimizerDiagnosticRecordSchema
>
export type AntigravityOptimizerDiagnosticsSummary = z.infer<
  typeof AntigravityOptimizerDiagnosticsSummarySchema
>
export type AntigravityOptimizerDiagnostics = z.infer<typeof AntigravityOptimizerDiagnosticsSchema>

export type AntigravityRequestOptimizerApi = {
  read(): Promise<AntigravityRequestOptimizerState>
  apply(patch: AntigravityRequestOptimizerPatch): Promise<AntigravityRequestOptimizerState>
  diagnostics(): Promise<AntigravityOptimizerDiagnostics>
  clearDiagnostics(): Promise<AntigravityOptimizerDiagnostics>
}
