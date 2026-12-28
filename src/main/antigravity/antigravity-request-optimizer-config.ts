// In-memory live mirror of persisted Antigravity request optimizer settings.
// Hydrated from app settings on startup and updated atomically via IPC; explicit
// environment variables continue to take precedence when set.

import {
  AntigravityRequestOptimizerStateSchema,
  DEFAULT_ANTIGRAVITY_REQUEST_OPTIMIZER_STATE,
  type AntigravityRequestOptimizerState
} from '../../shared/workbench/antigravity-request-optimizer'

let configuredState: AntigravityRequestOptimizerState = {
  ...DEFAULT_ANTIGRAVITY_REQUEST_OPTIMIZER_STATE
}

export function normalizeAntigravityRequestOptimizerState(
  raw: unknown
): AntigravityRequestOptimizerState {
  const parsed = AntigravityRequestOptimizerStateSchema.safeParse(raw)
  return parsed.success ? { ...parsed.data } : { ...DEFAULT_ANTIGRAVITY_REQUEST_OPTIMIZER_STATE }
}

export function getConfiguredAntigravityRequestOptimizerState(): AntigravityRequestOptimizerState {
  return { ...configuredState }
}

export function setConfiguredAntigravityRequestOptimizerState(
  raw: unknown
): AntigravityRequestOptimizerState {
  configuredState = normalizeAntigravityRequestOptimizerState(raw)
  return { ...configuredState }
}

export function resetConfiguredAntigravityRequestOptimizerState(): void {
  configuredState = { ...DEFAULT_ANTIGRAVITY_REQUEST_OPTIMIZER_STATE }
}
