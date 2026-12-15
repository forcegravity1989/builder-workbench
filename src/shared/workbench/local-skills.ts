import type { AgentType } from '../agent-status/contracts/agent-status-types'
import type { SkillSourceKind } from '../skills/discovery/skills'

export type LocalSkill = {
  /** Matches Orca discovery. The renderer can select an ID but never supplies a filesystem path. */
  id: string
  name: string
  description: string
  path: string
  source: AgentType | 'network' | 'agent-skills'
  sourceKind: SkillSourceKind
  rootPath: string
  readers?: 'owner' | 'borrowers'
  bundled: boolean
}
