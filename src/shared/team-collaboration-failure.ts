// Team-directory IPC failures cross the Electron structured-clone boundary, which drops custom
// Error properties (category/detail). So the main handlers return a plain object instead of
// throwing: `errorCode` carries the machine category, `errorDetail` the raw CLI/stderr tail.
// CLI failures reuse the existing 8-value WelinkFailureCategory taxonomy (see
// welink-onebox-client.ts) — do not invent a parallel category set. Post-CLI validation failures
// (group/space mismatch) get their own code so each maps to the correct next step.
import type { TeamDirectory } from './team-directory'

/** Same 8 values as `WelinkFailureCategory`; kept structurally identical for older/newer clients. */
export type TeamCollaborationFailureCategory =
  | 'not-installed'
  | 'cli-incompatible'
  | 'auth'
  | 'config'
  | 'rate-limit'
  | 'network'
  | 'file'
  | 'unknown'

/** Internal (non-CLI) failures that still need an actionable, distinct message. */
export type TeamCollaborationFailureCode = TeamCollaborationFailureCategory | 'directory-mismatch'

/** English fallback (`error`); older clients without a code table show this verbatim. */
export const TEAM_COLLABORATION_FAILURE_COPY: Record<TeamCollaborationFailureCode, string> = {
  'not-installed':
    'welink-cli is not installed. Install it under Settings → Integrations, then retry.',
  'cli-incompatible':
    'BW is incompatible with the current welink-cli. Update BW and welink-cli; contact your admin if it persists.',
  auth: 'welink-cli is not signed in or the login expired. Run `welink-cli auth login`, then retry.',
  config:
    'The WeLink group space is invalid (missing or no permission). Check the selected group and space.',
  'rate-limit': 'The WeLink API is rate-limiting. Retry later.',
  network:
    'Cannot reach the WeLink intranet endpoint. Check your network and proxy bypass (NO_PROXY), then retry.',
  file: 'Failed to read the file. Retry.',
  unknown:
    'Failed with an unrecognized cause. Open details for the raw output, or send a diagnostic bundle.',
  'directory-mismatch':
    'The selected group/space does not match the saved team directory. Check the group and space IDs.'
}

/** Wire shape: `ok:false` keeps `error` (English) for older clients; `errorDetail` is verbatim. */
export type TeamCollaborationFailure = {
  readonly ok: false
  readonly error: string
  readonly errorCode?: string
  readonly errorDetail?: string
}

export function teamCollaborationFailure(
  code: TeamCollaborationFailureCode,
  options: { detail?: string; error?: string } = {}
): TeamCollaborationFailure {
  return {
    ok: false,
    error: options.error ?? TEAM_COLLABORATION_FAILURE_COPY[code],
    errorCode: code,
    ...(options.detail !== undefined ? { errorDetail: options.detail } : {})
  }
}

/** Uncoded failure (plain business error already carrying a user-facing message). */
export function uncodedTeamCollaborationFailure(
  error: string,
  detail?: string
): TeamCollaborationFailure {
  return { ok: false, error, ...(detail !== undefined ? { errorDetail: detail } : {}) }
}

export type TeamDirectoryReadIpcResult =
  | {
      readonly ok: true
      readonly directory: TeamDirectory
      readonly fileId: string | null
      readonly currentMemberId: string | null
    }
  | TeamCollaborationFailure

export type TeamDirectoryWriteIpcResult =
  | { readonly ok: true; readonly fileId: string }
  | TeamCollaborationFailure

export type TeamHostSyncIpcResult =
  | { readonly ok: true; readonly added: number; readonly updated: number; readonly failed: number }
  | TeamCollaborationFailure
