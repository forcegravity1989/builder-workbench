import { z } from 'zod'

/** First-phase roster: agents whose own config files BW edits in place. */
export const AGENT_CONFIG_AGENTS = ['claude', 'codex', 'dsh'] as const
export type AgentConfigAgent = (typeof AGENT_CONFIG_AGENTS)[number]

export type AgentConfigFormat = 'json' | 'toml' | 'yaml'

export type AgentConfigFileSpec = {
  id: string
  format: AgentConfigFormat
}

/** Fixed allowlist: the renderer only ever sends agent + fileId; paths are
 *  resolved by the main process from the current account selection. */
export const AGENT_CONFIG_FILES: Record<AgentConfigAgent, readonly AgentConfigFileSpec[]> = {
  claude: [{ id: 'settings.json', format: 'json' }],
  codex: [
    { id: 'config.toml', format: 'toml' },
    { id: 'auth.json', format: 'json' }
  ],
  dsh: [
    { id: 'cordis.patch.yml', format: 'yaml' },
    { id: '.credentials.yaml', format: 'yaml' }
  ]
}

export function isAgentConfigAgent(value: string): value is AgentConfigAgent {
  return (AGENT_CONFIG_AGENTS as readonly string[]).includes(value)
}

export function agentConfigFileSpec(
  agent: AgentConfigAgent,
  fileId: string
): AgentConfigFileSpec | null {
  return AGENT_CONFIG_FILES[agent].find((file) => file.id === fileId) ?? null
}

/** Launch-env keys that shadow same-named values inside the config file.
 *  Used only for the precedence hint; derived from real settings, never guessed. */
export function agentConfigEnvConflictKeys(
  agent: AgentConfigAgent,
  fileId: string
): readonly string[] {
  if (agent === 'claude' && fileId === 'settings.json') {
    return ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY']
  }
  if (agent === 'codex') {
    return ['OPENAI_API_KEY']
  }
  if (agent === 'dsh' && fileId === '.credentials.yaml') {
    return ['DEEPSEEK_API_KEY']
  }
  return []
}

const AgentSchema = z.enum(AGENT_CONFIG_AGENTS)

function refineKnownFile(
  value: { agent: AgentConfigAgent; fileId: string },
  ctx: z.RefinementCtx
): void {
  if (!agentConfigFileSpec(value.agent, value.fileId)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fileId'], message: 'Unknown config file' })
  }
}

export const AgentConfigListParamsSchema = z.object({ agent: AgentSchema })

export const AgentConfigReadParamsSchema = z
  .object({ agent: AgentSchema, fileId: z.string().min(1) })
  .superRefine(refineKnownFile)

export const AgentConfigWriteParamsSchema = z
  .object({
    agent: AgentSchema,
    fileId: z.string().min(1),
    content: z.string(),
    /** Loaded baseline: null = create-only, string = compare-and-write. */
    baseContent: z.string().nullable()
  })
  .superRefine(refineKnownFile)

/** Why codes, not localized strings: the agent-config main modules stay
 *  electron-free (runtime-electron ratchet), so they cannot call translateMain.
 *  They return a stable code plus an English fallback; the renderer owns the
 *  localized copy. System/native diagnostics pass through as the fallback. */
export type AgentConfigUnavailableCode = 'codex-managed-untrusted' | 'codex-managed-indeterminate'

export type AgentConfigInvalidCode = 'invalid-json' | 'invalid-toml' | 'invalid-yaml'

export type AgentConfigFileEntry = {
  id: string
  format: AgentConfigFormat
  path: string
  /** null = indeterminate (locked/unreadable). A present-but-locked file must
   *  never fold into "missing" — no data is Unknown, not a definite value. */
  exists: boolean | null
}

export type AgentConfigListResult =
  | { support: 'ok'; dir: string; managed: boolean; files: AgentConfigFileEntry[] }
  | { support: 'wsl-unsupported' }
  | { support: 'unavailable'; code: AgentConfigUnavailableCode; reason: string }

export type AgentConfigReadResult =
  | {
      status: 'ok'
      path: string
      exists: boolean
      content: string | null
      /** True when the file carries Orca's managed DSH hook region (native detector). */
      managedRegion: boolean
    }
  | { status: 'error'; code: string; message: string }

export type AgentConfigWriteResult =
  | { status: 'saved'; path: string; content: string }
  | {
      status: 'invalid'
      code: AgentConfigInvalidCode
      message: string
      line?: number
      col?: number
    }
  | { status: 'conflict' }
  | { status: 'error'; code: string; message: string }
