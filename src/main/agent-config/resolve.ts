import { join } from 'node:path'
import type {
  ClaudeRateLimitAccountsState,
  CodexRateLimitAccountsState
} from '../../shared/agent-accounts/managed-account-types'
import type { AgentConfigAgent, AgentConfigUnavailableCode } from '../../shared/agent-config'
import { defaultClaudeConfigDir } from '../claude/structured/launch/claude-config-dir-pin'
import {
  getOrcaUserDataPath,
  getSystemCodexHomePath
} from '../codex/configuration/homes/codex-home-paths'
import { resolveHostCodexManagedHomeVerdict } from '../codex-accounts/managed-homes/host-codex-managed-home-ownership'
import { getDshHome } from '../dsh/hook-settings'

/** Minimal read of the account snapshot; activeAccountId IS the host selection
 *  (null = system default), as produced by the native selection controllers. */
export type AgentConfigAccountsSnapshot = {
  claude: Pick<ClaudeRateLimitAccountsState, 'accounts' | 'activeAccountId'> | null
  codex: Pick<CodexRateLimitAccountsState, 'accounts' | 'activeAccountId'> | null
}

export type AgentConfigDirResolution =
  | { support: 'ok'; dir: string; managed: boolean }
  | { support: 'wsl-unsupported' }
  | { support: 'unavailable'; code: AgentConfigUnavailableCode; reason: string }

/**
 * Resolve the directory the tool actually reads, reusing the native path and
 * ownership helpers. A selected managed account that fails ownership checks is
 * unavailable — never fall back to the system directory, which would edit the
 * wrong lane. WSL-run accounts are out of scope for the first phase.
 */
export function resolveAgentConfigDir(
  agent: AgentConfigAgent,
  snapshot: AgentConfigAccountsSnapshot
): AgentConfigDirResolution {
  if (agent === 'claude') {
    return resolveClaudeDir(snapshot.claude)
  }
  if (agent === 'codex') {
    return resolveCodexDir(snapshot.codex)
  }
  return { support: 'ok', dir: getDshHome(), managed: false }
}

function resolveClaudeDir(state: AgentConfigAccountsSnapshot['claude']): AgentConfigDirResolution {
  const selected = state?.activeAccountId ?? null
  const summary = state?.accounts.find((account) => account.id === selected)
  if ((summary?.managedAuthRuntime ?? 'host') === 'wsl') {
    return { support: 'wsl-unsupported' }
  }
  // Why: host Claude always reads CLAUDE_CONFIG_DIR || ~/.claude (native
  // ClaudeRuntimePathResolver.getRuntimePaths). A selected managed account only
  // changes which credentials Orca syncs INTO that system dir, not the config
  // dir itself — so settings.json lives in the system lane regardless of selection.
  return { support: 'ok', dir: defaultClaudeConfigDir(process.env), managed: false }
}

function resolveCodexDir(state: AgentConfigAccountsSnapshot['codex']): AgentConfigDirResolution {
  const selected = state?.activeAccountId ?? null
  if (!selected) {
    return { support: 'ok', dir: getSystemCodexHomePath(), managed: false }
  }
  const summary = state?.accounts.find((account) => account.id === selected)
  if ((summary?.managedHomeRuntime ?? 'host') === 'wsl') {
    return { support: 'wsl-unsupported' }
  }
  const managedAccountsRoot = join(getOrcaUserDataPath(), 'codex-accounts')
  const verdict = resolveHostCodexManagedHomeVerdict({
    candidatePath: join(managedAccountsRoot, selected, 'home'),
    managedAccountsRoot,
    systemCodexHomePath: getSystemCodexHomePath(),
    expectedAccountId: selected
  })
  if (verdict.kind === 'owned') {
    return { support: 'ok', dir: verdict.homePath, managed: true }
  }
  if (verdict.kind === 'untrusted') {
    return { support: 'unavailable', code: 'codex-managed-untrusted', reason: verdict.reason }
  }
  // Indeterminate: the home may be valid but is unreadable right now. English
  // fallback only — the renderer localizes by code (main stays electron-free).
  return {
    support: 'unavailable',
    code: 'codex-managed-indeterminate',
    reason: 'Codex managed directory is temporarily unreadable (possibly locked); retry shortly.'
  }
}
