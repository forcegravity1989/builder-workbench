export type LocalSkill = {
  /** Matches Orca discovery. The renderer can select an ID but never supplies a filesystem path. */
  id: string
  name: string
  description: string
  path: string
  source: 'network' | 'claude' | 'codex' | 'agent-skills'
  bundled: boolean
  warning?: string
  blocked?: string
  botBlocked?: string
}
