import type { BotAgent } from '../bot-types'
import {
  getNativeChatAgentProfile,
  readsSkillSource
} from '../native-chat/input/commands/native-chat-agent-profiles'
import type { LocalSkill } from '../workbench/local-skills'

/** Use the same home-directory rules as the agent's native skill menu. */
export function botReadsLocalSkill(agent: BotAgent, skill: Pick<LocalSkill, 'source'>): boolean {
  const profile = getNativeChatAgentProfile(agent)
  if (!profile || skill.source === 'network') {
    return false
  }
  return readsSkillSource(
    profile,
    { owner: skill.source === 'agent-skills' ? null : skill.source, sourceKind: 'home' },
    { sourceKind: 'home' }
  )
}
