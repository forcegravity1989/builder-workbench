// The linked-project skills a running bot chat should have, against the list its agent was given.

import { botTurnFingerprint as fingerprint } from './bot-turn-memory-update'
import type { BotSkillSelection } from './bot-skill-projects'

const COPY = {
  skills:
    '[Your linked skills as they are now, replacing any earlier list. Other agent skills are unchanged.]',
  noSkills:
    '[You have no linked skills now. Disregard earlier lists of linked skills. Other agent skills are unchanged.]'
}

/** A bot's linked projects now (null: none ever), those its session's launch scanned, and the
 *  section a session's agent should have for the given projects. */
export type BotTurnLinkedSkills = {
  projects: (botId: string) => BotSkillSelection | null
  launchScanned: (sessionId: string) => BotSkillSelection | null
  listed: (botId: string, projects: BotSkillSelection, sessionId: string) => Promise<string | null>
  disabledSkills?: (botId: string) => ReadonlySet<string> | undefined
  launchDisabledSkills?: (sessionId: string) => ReadonlySet<string> | undefined
}

export const NO_BOT_TURN_LINKED_SKILLS: BotTurnLinkedSkills = {
  projects: () => null,
  launchScanned: () => null,
  listed: async () => null
}

export type BotTurnSkills = {
  botId: string
  /** The linked-skills section this launch has, and the one the agent was given (fingerprint;
   *  null: unknown, so the next turn sends it). */
  skillsNow: string | null
  skills: string | null
  /** The linked projects `skillsNow` reflects; null: unknown. */
  skillProjects: string | null
}

export function linkedProjectsKey(
  selection: BotSkillSelection | null,
  disabledSkills?: ReadonlySet<string>
): string | null {
  if (!selection) {
    return null
  }
  const { skillProjects, localSkillIds, agent } = selection
  return JSON.stringify([
    [...(skillProjects ?? [])].sort(),
    [...(localSkillIds ?? [])].sort(),
    localSkillIds?.length ? agent : null,
    [...(disabledSkills ?? [])].sort()
  ])
}

/** The linked-skills replacement the agent still needs: what it was given against what it should
 *  have now. An empty list is a replacement too, so an unlinked project's skills stop applying. */
export function linkedSkillsUpdate(entry: BotTurnSkills): { text: string; skills: string } | null {
  const skills = fingerprint(entry.skillsNow)
  if (skills === entry.skills) {
    return null
  }
  return {
    text: entry.skillsNow ? `${COPY.skills}\n\n${entry.skillsNow}` : COPY.noSkills,
    skills
  }
}

/** The list for projects linked or unlinked since `entry` was set; null when none changed or a
 *  listing failed, which keeps the last good list and tries again next turn. */
export async function relinkedSkills(
  linkedSkills: BotTurnLinkedSkills,
  sessionId: string,
  entry: BotTurnSkills
): Promise<Pick<BotTurnSkills, 'skillProjects' | 'skillsNow'> | null> {
  const ids = linkedSkills.projects(entry.botId)
  const skillProjects = linkedProjectsKey(ids, linkedSkills.disabledSkills?.(entry.botId))
  if (skillProjects === entry.skillProjects) {
    return null
  }
  const skillsNow = await linkedSkills
    .listed(entry.botId, ids ?? {}, sessionId)
    .catch(() => undefined)
  return skillsNow === undefined ? null : { skillProjects, skillsNow }
}
