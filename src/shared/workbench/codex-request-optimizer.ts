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
  read(): Promise<CodexRequestOptimizerState>
  apply(patch: CodexRequestOptimizerPatch): Promise<CodexRequestOptimizerState>
}
